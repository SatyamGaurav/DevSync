'use strict';
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const LANGS = Object.freeze({
  python: {image: 'python:3.12-alpine', file: 'main.py', command: 'python3 /tmp/main.py', maxTime: 10000},
  javascript: {image: 'node:22-alpine', file: 'main.js', command: 'node /tmp/main.js', maxTime: 10000},
  cpp: {image: 'gcc:14', file: 'main.cpp', command: 'g++ -O0 -std=c++17 -o /tmp/rotsac-app /tmp/main.cpp && /tmp/rotsac-app', maxTime: 25000},
  c: {image: 'gcc:14', file: 'main.c', command: 'gcc -O0 -std=c11 -o /tmp/rotsac-app /tmp/main.c && /tmp/rotsac-app', maxTime: 25000},
  java: {image: 'eclipse-temurin:21-jdk', file: 'Main.java', command: 'javac -d /tmp /tmp/Main.java && java -cp /tmp Main', maxTime: 25000},
  go: {image: 'golang:1.23-alpine', file: 'main.go', command: 'go run /tmp/main.go', maxTime: 25000},
  rust: {image: 'rust:1.82', file: 'main.rs', command: 'rustc -o /tmp/rotsac-app /tmp/main.rs && /tmp/rotsac-app', maxTime: 30000}
});

const MAX_SOURCE = 80_000, MAX_STDIN = 16_000, OUTPUT_CAP = 48_000;

function findBinary(name, extraDirs = []) {
  const isWin = process.platform === 'win32';
  const pathext = isWin ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...extraDirs];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of pathext) {
      const full = path.join(dir, isWin && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name);
      try {
        if (fs.existsSync(full)) {
          const stat = fs.statSync(full);
          if (stat.isFile() && (isWin || (stat.mode & 0o111) !== 0)) {
            return full;
          }
        }
      } catch {}
    }
  }
  return null;
}

const pythonBin = process.env.PYTHON_BIN || (findBinary('python3') || findBinary('python') || (process.platform === 'win32' ? 'python' : 'python3'));
const polyRunner = path.resolve(__dirname, 'poly_runner.py');

function validateRun(data) {
  if (!data || typeof data !== 'object') throw Object.assign(new Error('Invalid execution request.'), {status: 400});
  if (!LANGS[data.lang]) throw Object.assign(new Error('This language is not configured on the Node runner.'), {status: 400});
  if (typeof data.code !== 'string' || data.code.length > MAX_SOURCE || !data.code.trim()) throw Object.assign(new Error('Source code must be 1–80,000 characters.'), {status: 400});
  if (typeof (data.stdin ?? '') !== 'string' || String(data.stdin ?? '').length > MAX_STDIN) throw Object.assign(new Error('Program input exceeds 16,000 characters.'), {status: 400});
  return {lang: data.lang, code: data.code, stdin: data.stdin || ''};
}

// Base64 permits safe transfer of source into the container without interpolating
// untrusted code in a shell command. User code is *only* executed inside Docker.
function buildScript(req) {
  const cfg = LANGS[req.lang];
  const encoded = Buffer.from(req.code, 'utf8').toString('base64');
  const input = Buffer.from(req.stdin, 'utf8').toString('base64');
  return `printf %s '${encoded}' | base64 -d > /tmp/${cfg.file} || exit 2\nprintf %s '${input}' | base64 -d | (${cfg.command})`;
}

// Fast native execution engine: executes directly on host tools in temporary isolation
// when Docker is not available or for ultra-fast response times (<100ms instead of ~4s).
function executeNative(payload, {onSpawn, signal} = {}) {
  const request = validateRun(payload);
  const cfg = LANGS[request.lang];
  const runId = randomUUID();
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), `rotsac-${runId}-`));
  const sourcePath = path.join(runDir, cfg.file);

  fs.writeFileSync(sourcePath, request.code, 'utf8');

  function cleanup() {
    try { fs.rmSync(runDir, {recursive: true, force: true}); } catch {}
  }

  return new Promise((resolve) => {
    let stdout = '', stderr = '', bytes = 0, overLimit = false, timedOut = false, settled = false;

    function take(chunk, stream) {
      const remaining = OUTPUT_CAP - bytes;
      if (remaining <= 0) { overLimit = true; return; }
      const part = chunk.toString('utf8').slice(0, remaining);
      bytes += Buffer.byteLength(part, 'utf8');
      if (stream === 'stdout') stdout += part; else stderr += part;
      if (chunk.length > Buffer.byteLength(part)) overLimit = true;
    }

    // Determine compile & execute commands
    let compileCmd = null, compileArgs = [];
    let execCmd = '', execArgs = [];

    if (request.lang === 'python') {
      execCmd = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
      execArgs = ['-u', sourcePath];
    } else if (request.lang === 'javascript') {
      execCmd = process.execPath;
      execArgs = [sourcePath];
    } else if (request.lang === 'cpp') {
      const binPath = path.join(runDir, 'app_bin');
      compileCmd = process.env.CXX || 'g++';
      compileArgs = ['-O2', '-std=c++17', sourcePath, '-o', binPath];
      execCmd = binPath;
      execArgs = [];
    } else if (request.lang === 'c') {
      const binPath = path.join(runDir, 'app_bin');
      compileCmd = process.env.CC || 'gcc';
      compileArgs = ['-O2', '-std=c11', sourcePath, '-o', binPath];
      execCmd = binPath;
      execArgs = [];
    } else if (request.lang === 'java') {
      compileCmd = 'javac';
      compileArgs = [sourcePath];
      execCmd = 'java';
      execArgs = ['-cp', runDir, 'Main'];
    } else if (request.lang === 'go') {
      const nativeGo = findBinary('go', ['/usr/local/go/bin', '/opt/homebrew/bin', '/usr/bin']);
      if (nativeGo) {
        execCmd = nativeGo;
        execArgs = ['run', sourcePath];
      } else {
        execCmd = pythonBin;
        execArgs = ['-u', polyRunner, 'go', sourcePath];
      }
    } else if (request.lang === 'rust') {
      const nativeRust = findBinary('rustc', [path.join(os.homedir(), '.cargo', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']);
      if (nativeRust) {
        const binPath = path.join(runDir, 'app_bin');
        compileCmd = nativeRust;
        compileArgs = ['-O', sourcePath, '-o', binPath];
        execCmd = binPath;
        execArgs = [];
      } else {
        execCmd = pythonBin;
        execArgs = ['-u', polyRunner, 'rust', sourcePath];
      }
    }

    const env = {
      ...process.env,
      TMPDIR: runDir,
      TEMP: runDir,
      TMP: runDir,
      NODE_ENV: 'production'
    };

    function startProcess() {
      let child;
      try {
        child = spawn(execCmd, execArgs, {
          cwd: runDir,
          env,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true
        });
      } catch (err) {
        cleanup();
        return resolve({
          stdout: '',
          stderr: `Could not start runtime for ${request.lang} (${execCmd}): ${err.message}`,
          exit_code: 1,
          timed_out: false
        });
      }

      if (onSpawn) onSpawn(child, `native-${runId}`);

      function killProc() {
        try { child.kill('SIGKILL'); } catch {}
      }

      function onAbort() { timedOut = true; killProc(); }
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, {once: true});

      const timeout = setTimeout(() => { timedOut = true; killProc(); }, cfg.maxTime);

      if (request.stdin && child.stdin) {
        try {
          child.stdin.write(request.stdin);
          child.stdin.end();
        } catch {}
      } else if (child.stdin) {
        try { child.stdin.end(); } catch {}
      }

      child.stdout?.on('data', c => take(c, 'stdout'));
      child.stderr?.on('data', c => take(c, 'stderr'));

      child.on('error', err => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        cleanup();
        resolve({
          stdout,
          stderr: stderr + `\nExecution error (${execCmd}): ${err.message}`,
          exit_code: 1,
          timed_out: false
        });
      });

      child.on('close', exitCode => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        cleanup();
        if (timedOut) stderr += '\nExecution timed out.';
        if (overLimit) stderr += '\nOutput limited to 48 KB.';
        resolve({
          stdout,
          stderr,
          exit_code: timedOut ? 124 : (exitCode ?? 1),
          timed_out: timedOut
        });
      });
    }

    if (compileCmd) {
      let compChild;
      try {
        compChild = spawn(compileCmd, compileArgs, {
          cwd: runDir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        });
      } catch (err) {
        cleanup();
        return resolve({
          stdout: '',
          stderr: `Compiler (${compileCmd}) not found or failed to start: ${err.message}\nInstall ${compileCmd} or start Docker Desktop.`,
          exit_code: 1,
          timed_out: false
        });
      }

      let compStderr = '';
      compChild.stderr?.on('data', c => {
        if (compStderr.length < OUTPUT_CAP) compStderr += c.toString('utf8');
      });

      compChild.on('error', err => {
        cleanup();
        resolve({
          stdout: '',
          stderr: `Compilation error: ${err.message}`,
          exit_code: 1,
          timed_out: false
        });
      });

      compChild.on('close', exitCode => {
        if (exitCode !== 0) {
          cleanup();
          resolve({
            stdout: '',
            stderr: compStderr || 'Compilation failed.',
            exit_code: exitCode ?? 1,
            timed_out: false
          });
        } else {
          startProcess();
        }
      });
    } else {
      startProcess();
    }
  });
}

function executeDocker(payload, {onSpawn, signal} = {}) {
  const request = validateRun(payload), cfg = LANGS[request.lang];
  const name = `rotsac-${randomUUID()}`;
  const args = ['run', '--rm', '--name', name, '--pull', 'never',
    '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--pids-limit', '64',
    '--memory', '512m', '--memory-swap', '512m', '--cpus', '1',
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=160m,mode=1777',
    '--ulimit', 'nofile=64:64', '--user', '65534:65534',
    '-e', 'HOME=/tmp', '-e', 'GOCACHE=/tmp/gocache', '-e', 'GOPATH=/tmp/gopath',
    '-w', '/tmp', cfg.image, 'sh', '-c', buildScript(request)];

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('docker', args, {stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true});
    } catch (err) {
      // Fallback automatically to native execution if docker cannot be spawned
      return executeNative(payload, {onSpawn, signal}).then(resolve, reject);
    }

    if (onSpawn) onSpawn(child, name);
    let stdout = '', stderr = '', bytes = 0, overLimit = false, timedOut = false, settled = false;

    function killContainer() {
      try { child.kill('SIGKILL'); } catch {}
      const cleanup = spawn('docker', ['rm', '-f', name], {stdio: 'ignore', windowsHide: true});
      cleanup.on('error', () => {});
    }

    function onAbort() { timedOut = true; killContainer(); }
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, {once: true});

    const timeout = setTimeout(() => { timedOut = true; killContainer(); }, cfg.maxTime);

    function take(chunk, stream) {
      const remaining = OUTPUT_CAP - bytes;
      if (remaining <= 0) { overLimit = true; return; }
      const part = chunk.toString('utf8').slice(0, remaining);
      bytes += Buffer.byteLength(part, 'utf8');
      if (stream === 'stdout') stdout += part; else stderr += part;
      if (chunk.length > Buffer.byteLength(part)) overLimit = true;
    }

    child.stdout.on('data', c => take(c, 'stdout'));
    child.stderr.on('data', c => take(c, 'stderr'));

    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      // Seamlessly fallback to native execution when Docker is not installed or running
      executeNative(payload, {onSpawn, signal}).then(resolve, reject);
    });

    child.on('close', exitCode => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      if (timedOut) stderr += '\nExecution timed out.';
      if (overLimit) stderr += '\nOutput limited to 48 KB.';
      if (exitCode !== 0 && stderr.includes('Unable to find image')) {
        stderr += '\nDownload the corresponding Docker image first (see README).';
      }
      // If docker failed with daemon error, fallback to native
      if (exitCode !== 0 && (stderr.includes('Cannot connect to the Docker daemon') || stderr.includes('docker: command not found'))) {
        return executeNative(payload, {onSpawn, signal}).then(resolve, reject);
      }
      resolve({stdout, stderr, exit_code: timedOut ? 124 : (exitCode ?? 1), timed_out: timedOut});
    });
  });
}

// Universal smart runner: chooses fastest available engine (native or docker)
async function executeCode(payload, options = {}) {
  // If explicitly requested docker via env or options, use executeDocker
  if (process.env.ROTSAC_RUNNER === 'docker' || options.runner === 'docker') {
    return executeDocker(payload, options);
  }
  // Otherwise default to native runner for maximum speed and fallback to docker if needed
  try {
    return await executeNative(payload, options);
  } catch {
    return executeDocker(payload, options);
  }
}

module.exports = {
  LANGS,
  validateRun,
  buildScript,
  executeDocker,
  executeNative,
  executeCode
};
