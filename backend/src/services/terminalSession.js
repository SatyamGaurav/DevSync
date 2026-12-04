'use strict';
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {executeCode} = require('./runner');
const {
  WORKSPACES_ROOT,
  getProjectWorkspaceDir,
  resolveSafePath,
  syncNodesToWorkspace,
  readWorkspaceToNodes,
  buildGitEnv,
  buildGitArgs,
  maskToken,
  getGitStatus,
  maybeSyncAfterGitArgs
} = require('./gitService');
const {localNodes} = require('../models/localStore');

const OUTPUT_CAP = 96_000;
const SESSION_TIMEOUT_MS = 120_000;
const sessions = new Map();


function findBinary(name, extraDirs = []) {
  const isWin = process.platform === 'win32';
  const pathext = isWin ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...extraDirs];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of pathext) {
      const full = path.join(dir, isWin && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return null;
}

const pythonBin = process.env.PYTHON_BIN || (findBinary('python3') || findBinary('python') || (process.platform === 'win32' ? 'python' : 'python3'));


const NODE_PROMPT_SHIM = `'use strict';
const fs = require('node:fs');
if (typeof globalThis.prompt !== 'function') {
  globalThis.prompt = function prompt(message = '') {
    if (message !== undefined && message !== null && String(message).length > 0) {
      process.stdout.write(String(message));
    }
    const buf = Buffer.alloc(1);
    let out = '';
    while (true) {
      try {
        const n = fs.readSync(0, buf, 0, 1, null);
        if (n === 0) return out.length ? out.replace(/\\r$/, '') : null;
        const ch = buf.toString('utf8');
        if (ch === '\\n') return out.replace(/\\r$/, '');
        out += ch;
      } catch (err) {
        if (err && (err.code === 'EAGAIN' || err.code === 'EINTR')) continue;
        return out.length ? out.replace(/\\r$/, '') : null;
      }
    }
  };
}
if (typeof globalThis.input !== 'function') {
  globalThis.input = globalThis.prompt;
}
`;

function emit(session, event) {
  if (session.events.length < 500) {
    session.events.push(event);
  }
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of session.listeners) {
    if (!res.destroyed && !res.writableEnded) {
      try { res.write(payload); } catch {}
    }
  }
}

function closeListeners(session) {
  for (const res of session.listeners) {
    try {
      if (!res.destroyed && !res.writableEnded) res.end();
    } catch {}
  }
  session.listeners.clear();
}

function scheduleEvict(sessionId) {
  setTimeout(() => {
    const s = sessions.get(sessionId);
    if (!s) return;
    if (s.closed) {
      closeListeners(s);
      sessions.delete(sessionId);
    }
  }, 60_000).unref?.();
}

function killChildTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
      killer.on('error', () => {});
    } catch {}
  }
  try { child.kill('SIGKILL'); } catch {}
}

function createBaseSession({uid, projectId, kind}) {
  const id = randomUUID();
  const session = {
    id,
    uid,
    projectId,
    kind,
    child: null,
    listeners: new Set(),
    events: [],
    closed: false,
    bytes: 0,
    overLimit: false,
    timedOut: false,
    cleanup: () => {}
  };
  sessions.set(id, session);
  return session;
}

function attachStream(sessionId, uid, res) {
  const session = sessions.get(sessionId);
  if (!session) return {error: 'Session not found or expired.', status: 404};
  if (session.uid !== uid) return {error: 'Forbidden.', status: 403};

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(': connected\n\n');

  for (const ev of session.events) {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }
  }

  if (session.closed) {
    res.end();
    return {ok: true};
  }

  session.listeners.add(res);
  res.on('close', () => {
    session.listeners.delete(res);
  });

  return {ok: true};
}

function sendInput(sessionId, uid, data = '', eof = false) {
  const session = sessions.get(sessionId);
  if (!session) throw Object.assign(new Error('Execution session not found or already finished.'), {status: 404});
  if (session.uid !== uid) throw Object.assign(new Error('Forbidden.'), {status: 403});
  if (session.closed) throw Object.assign(new Error('Process has already exited.'), {status: 400});

  if (session.child?.stdin && !session.child.stdin.destroyed && session.child.stdin.writable) {
    session.inputBytes = (session.inputBytes || 0) + Buffer.byteLength(data);
    if (session.inputBytes > 16000) throw Object.assign(new Error('Interactive input exceeds 16,000 bytes.'), {status: 400});
    if (typeof data === 'string' && data.length > 0) {
      session.child.stdin.write(data);
    }
    if (eof) {
      session.child.stdin.end();
    }
  }
  else throw Object.assign(new Error('Program input is closed.'), {status: 400});
  return {ok: true};
}

function stopSession(sessionId, uid) {
  const session = sessions.get(sessionId);
  if (!session) return {ok: true, alreadyClosed: true};
  if (session.uid !== uid) throw Object.assign(new Error('Forbidden.'), {status: 403});

  session.stoppedByUser = true;
  if (session.abort) session.abort();
  else if (session.child) killChildTree(session.child);
  return {ok: true};
}

function createCodeSession({uid, projectId, input}) {
  const session = createBaseSession({uid, projectId, kind: 'code'});
  const controller = new AbortController();
  session.abort = () => controller.abort();
  const finish = result => {
    if (result.compile_output) emit(session, {type: 'compile_error', text: result.compile_output});
    if (result.stderr) emit(session, {type: 'stderr', text: result.stderr});
    emit(session, {type: 'exit', exitCode: result.exit_code, timedOut: result.timed_out});
    session.closed = true;
    session.onFinish?.();
    closeListeners(session);
    scheduleEvict(session.id);
  };
  executeCode(input, {
    interactive: true,
    signal: controller.signal,
    onSpawn: child => { session.child = child; },
    onStdout: text => emit(session, {type: 'stdout', text})
  }).then(finish, error => finish({stderr: error.message, exit_code: 1}));
  return session;
}

function parseCommandLine(input) {
  const args = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && !inSingle) {
      // Preserve Windows backslash if not escaping quote/space/backslash
      const next = input[i + 1];
      if (next === '"' || next === "'" || next === '\\' || next === ' ') {
        escaped = true;
        hasToken = true;
        continue;
      }
      current += ch;
      hasToken = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      hasToken = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      hasToken = true;
      continue;
    }
    if (!inSingle && !inDouble && /\s/.test(ch)) {
      if (hasToken) {
        args.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (inSingle || inDouble) {
    throw new Error('Unterminated quote in command.');
  }
  if (hasToken) args.push(current);
  return args;
}

function createTerminalSession({
  uid,
  projectId,
  command,
  nodes,
  cwdRel = '',
  gitUser,
  githubToken,
  useLocalStore = true
}) {
  const session = createBaseSession({uid, projectId, kind: 'terminal'});
  const workspaceDir = Array.isArray(nodes)
    ? syncNodesToWorkspace(projectId, nodes)
    : getProjectWorkspaceDir(projectId);

  const safeCwdRel = String(cwdRel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const cwdDir = safeCwdRel ? resolveSafePath(workspaceDir, safeCwdRel) : workspaceDir;
  if (!fs.existsSync(cwdDir) || !fs.statSync(cwdDir).isDirectory()) {
    emit(session, {type: 'stderr', text: `Directory not found: ${safeCwdRel}\n`});
    emit(session, {type: 'exit', exitCode: 1});
    session.closed = true;
    scheduleEvict(session.id);
    return session;
  }

  let tokens;
  try {
    tokens = parseCommandLine(String(command || '').trim());
  } catch (err) {
    emit(session, {type: 'stderr', text: `${err.message}\n`});
    emit(session, {type: 'exit', exitCode: 1});
    session.closed = true;
    scheduleEvict(session.id);
    return session;
  }

  if (tokens.length === 0) {
    emit(session, {type: 'exit', exitCode: 0});
    session.closed = true;
    scheduleEvict(session.id);
    return session;
  }

  const cmd = tokens[0];
  const args = tokens.slice(1);
  const cmdLower = cmd.toLowerCase();

  function done(exitCode = 0) {
    if (session.closed) return;
    session.closed = true;
    clearTimeout(session.timer);
    emit(session, {type: 'exit', exitCode, timedOut: session.timedOut, stopped: Boolean(session.stoppedByUser)});
    closeListeners(session);
    scheduleEvict(session.id);
  }

  // Built-in synchronous workspace commands
  if (cmdLower === 'clear' || cmdLower === 'cls') {
    emit(session, {type: 'clear'});
    done(0);
    return session;
  }

  if (cmdLower === 'help') {
    emit(session, {
      type: 'info',
      text: [
        'RotSac Interactive Terminal Commands:',
        '  git init / status / add / commit -m "..." / branch / checkout / switch',
        '  git merge / log / diff / remote / push / pull / clone / --version',
        '  ls, dir, pwd, cd <dir>, cat <file>, mkdir <dir>, touch <file>, rm <file>',
        '  python <file>, node <file>, clear, help',
        '  While a program is running, type input here and press Enter to send stdin.\n'
      ].join('\n')
    });
    done(0);
    return session;
  }

  if (cmdLower === 'pwd') {
    emit(session, {type: 'stdout', text: `/${safeCwdRel ? safeCwdRel : ''}\n`});
    done(0);
    return session;
  }

  if (cmdLower === 'echo') {
    emit(session, {type: 'stdout', text: args.join(' ') + '\n'});
    done(0);
    return session;
  }

  if (cmdLower === 'cd') {
    const target = args[0] || '';
    let nextDir = workspaceDir;
    if (target && target !== '/' && target !== '~') {
      nextDir = path.resolve(cwdDir, target);
    }
    if (nextDir !== workspaceDir && !nextDir.startsWith(workspaceDir + path.sep)) {
      emit(session, {type: 'stderr', text: 'cd: cannot navigate outside project workspace.\n'});
      done(1);
      return session;
    }
    if (!fs.existsSync(nextDir) || !fs.statSync(nextDir).isDirectory()) {
      emit(session, {type: 'stderr', text: `cd: no such directory: ${target}\n`});
      done(1);
      return session;
    }
    const nextRel = path.relative(workspaceDir, nextDir).replace(/\\/g, '/');
    emit(session, {type: 'cwd', cwd: nextRel});
    done(0);
    return session;
  }

  if (cmdLower === 'ls' || cmdLower === 'dir') {
    const target = args.find(a => !a.startsWith('-'));
    let listDir = cwdDir;
    if (target) {
      try {
        listDir = path.resolve(cwdDir, target);
        if (listDir !== workspaceDir && !listDir.startsWith(workspaceDir + path.sep)) {
          throw new Error('Access denied');
        }
      } catch {
        emit(session, {type: 'stderr', text: `ls: cannot access '${target}'\n`});
        done(1);
        return session;
      }
    }
    if (!fs.existsSync(listDir)) {
      emit(session, {type: 'stderr', text: `ls: cannot access '${target || '.'}': No such file or directory\n`});
      done(1);
      return session;
    }
    const entries = fs.readdirSync(listDir, {withFileTypes: true})
      .filter(e => e.name !== '.git' || args.some(a => a.includes('a')))
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    const lines = entries.map(e => (e.isDirectory() ? `${e.name}/` : e.name));
    emit(session, {type: 'stdout', text: lines.join('  ') + (lines.length ? '\n' : '')});
    done(0);
    return session;
  }

  if (cmdLower === 'cat') {
    if (!args[0]) {
      emit(session, {type: 'stderr', text: 'Usage: cat <file>\n'});
      done(1);
      return session;
    }
    try {
      const target = path.resolve(cwdDir, args[0]);
      if (!target.startsWith(workspaceDir + path.sep)) throw new Error('Path escapes workspace');
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        emit(session, {type: 'stderr', text: `cat: ${args[0]}: No such file\n`});
        done(1);
        return session;
      }
      const content = fs.readFileSync(target, 'utf8').slice(0, OUTPUT_CAP);
      emit(session, {type: 'stdout', text: content + (content.endsWith('\n') ? '' : '\n')});
      done(0);
    } catch (err) {
      emit(session, {type: 'stderr', text: `cat: ${err.message}\n`});
      done(1);
    }
    return session;
  }

  if (cmdLower === 'mkdir' || cmdLower === 'touch' || cmdLower === 'rm') {
    try {
      const paths = args.filter(a => !a.startsWith('-'));
      if (paths.length === 0) {
        emit(session, {type: 'stderr', text: `Usage: ${cmdLower} <path>\n`});
        done(1);
        return session;
      }
      for (const p of paths) {
        const target = path.resolve(cwdDir, p);
        if (!target.startsWith(workspaceDir + path.sep)) {
          throw new Error(`Path escapes project workspace: ${p}`);
        }
        if (path.basename(target) === '.git' || target.includes(`${path.sep}.git${path.sep}`)) {
          throw new Error('Cannot directly modify .git internals with this command.');
        }
        if (cmdLower === 'mkdir') {
          fs.mkdirSync(target, {recursive: true});
        } else if (cmdLower === 'touch') {
          fs.mkdirSync(path.dirname(target), {recursive: true});
          if (!fs.existsSync(target)) fs.writeFileSync(target, '', 'utf8');
        } else if (cmdLower === 'rm') {
          fs.rmSync(target, {recursive: args.some(a => a.includes('r') || a.includes('f')), force: true});
        }
      }
      const syncedNodes = readWorkspaceToNodes(projectId, nodes || []);
      if (useLocalStore) localNodes.set(projectId, syncedNodes);
      emit(session, {type: 'nodes_sync', syncedNodes});
      done(0);
    } catch (err) {
      emit(session, {type: 'stderr', text: `${cmdLower}: ${err.message}\n`});
      done(1);
    }
    return session;
  }

  // Spawn real commands: git, python, python3, node, etc.
  const ALLOWED_BINARIES = new Set(['git', 'python', 'python3', 'node', 'gcc', 'g++', 'javac', 'java', 'go', 'rustc']);
  if (!ALLOWED_BINARIES.has(cmdLower)) {
    emit(session, {
      type: 'stderr',
      text: `Command "${cmd}" is not supported here. Type "help" for available git and runtime commands.\n`
    });
    done(127);
    return session;
  }

  let execBin = cmd;
  let execArgs = args;
  let env = {
    ...process.env,
    GIT_CEILING_DIRECTORIES: WORKSPACES_ROOT,
    PYTHONUNBUFFERED: '1'
  };

  if (cmdLower === 'git') {
    const sub = args.find(a => !a.startsWith('-'));
    if (sub === 'commit') {
      const hasMsg = args.some(a =>
        a === '-m' || a.startsWith('-m') || a === '-F' || a === '--file' ||
        a === '--no-edit' || a === '--amend' || a === '-C' || a === '--reuse-message' ||
        a === '-h' || a === '--help'
      );
      if (!hasMsg) {
        emit(session, {
          type: 'stderr',
          text: 'Please supply a commit message inline, e.g.: git commit -m "Your commit message"\n'
        });
        done(1);
        return session;
      }
    }
    const fallbackUser = {
      name: gitUser?.name || 'RotSac Developer',
      email: gitUser?.email || 'developer@rotsac.local'
    };
    env = buildGitEnv(workspaceDir, {gitUser: fallbackUser, githubToken, interactive: true});
    env.GIT_EDITOR = 'true';
    execArgs = buildGitArgs(args, {githubToken});
  } else if (cmdLower === 'python' || cmdLower === 'python3') {
    execBin = pythonBin;
    if (!args.includes('-u')) execArgs = ['-u', ...args];
  } else if (cmdLower === 'node') {
    execBin = process.execPath;
    const shimPath = path.join(os.tmpdir(), 'rotsac-node-prompt-shim.js');
    try {
      if (!fs.existsSync(shimPath)) fs.writeFileSync(shimPath, NODE_PROMPT_SHIM, 'utf8');
      execArgs = ['-r', shimPath, ...args];
    } catch {}
  }

  let child;
  try {
    child = spawn(execBin, execArgs, {
      cwd: cwdDir,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
  } catch (err) {
    emit(session, {type: 'stderr', text: `Failed to start ${cmd}: ${err.message}\n`});
    done(1);
    return session;
  }

  session.child = child;
  session.timer = setTimeout(() => {
    session.timedOut = true;
    killChildTree(child);
  }, SESSION_TIMEOUT_MS);

  function takeChunk(chunk, kind) {
    const remaining = OUTPUT_CAP - session.bytes;
    if (remaining <= 0) {
      if (!session.overLimit) {
        session.overLimit = true;
        emit(session, {type: 'stderr', text: '\nOutput limited to 96 KB.\n'});
        killChildTree(child);
      }
      return;
    }
    const raw = chunk.toString('utf8').slice(0, remaining);
    const masked = cmdLower === 'git' ? maskToken(raw, githubToken) : raw;
    session.bytes += Buffer.byteLength(masked, 'utf8');
    emit(session, {type: kind, text: masked});
  }

  child.stdout?.on('data', c => takeChunk(c, 'stdout'));
  child.stderr?.on('data', c => takeChunk(c, 'stderr'));

  child.on('error', err => {
    emit(session, {type: 'stderr', text: `${cmd}: ${err.message}\n`});
    done(1);
  });

  child.on('close', exitCode => {
    if (cmdLower === 'git') {
      try {
        const sub = args.find(a => !a.startsWith('-'));
        if (sub === 'init' && exitCode === 0) {
          const {spawnSync} = require('node:child_process');
          spawnSync('git', ['config', 'core.autocrlf', 'false'], {cwd: workspaceDir, windowsHide: true});
          if (gitUser) {
            if (gitUser.name) spawnSync('git', ['config', 'user.name', gitUser.name], {cwd: workspaceDir, windowsHide: true});
            if (gitUser.email) spawnSync('git', ['config', 'user.email', gitUser.email], {cwd: workspaceDir, windowsHide: true});
          }
        }
        const syncedNodes = maybeSyncAfterGitArgs(projectId, args, nodes || [], useLocalStore);
        const gitState = getGitStatus(projectId);
        emit(session, {type: 'git_sync', git: gitState, syncedNodes});
      } catch {}
    }
    if (session.timedOut) {
      emit(session, {type: 'stderr', text: '\nCommand timed out.\n'});
    }
    done(session.timedOut ? 124 : (exitCode ?? 1));
  });

  return session;
}

module.exports = {
  createCodeSession,
  createTerminalSession,
  attachStream,
  sendInput,
  stopSession,
  parseCommandLine
};
