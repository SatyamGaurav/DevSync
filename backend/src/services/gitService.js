'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const {localNodes} = require('../models/localStore');

const WORKSPACES_ROOT = path.resolve(__dirname, '../../.rotsac-workspaces');
const MUTATING_SUBCOMMANDS = new Set([
  'checkout', 'switch', 'merge', 'pull', 'clone',
  'reset', 'revert', 'restore', 'stash', 'rebase', 'cherry-pick', 'rm', 'mv'
]);

const EXT_LANG = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', py: 'python',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', h: 'cpp', hpp: 'cpp', c: 'c',
  java: 'java', html: 'html', htm: 'html', css: 'css',
  go: 'go', rs: 'rust', md: 'markdown', json: 'json'
};

function detectLang(filename = '') {
  const ext = String(filename).split('.').pop().toLowerCase();
  return EXT_LANG[ext] || 'other';
}

function sanitizeProjectId(projectId) {
  const raw = String(projectId || 'default_project').trim();
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '_');
  if (!safe || safe === '.' || safe === '..') return 'default_project';
  return safe.slice(0, 120);
}

function getProjectWorkspaceDir(projectId) {
  fs.mkdirSync(WORKSPACES_ROOT, {recursive: true});
  const safeId = sanitizeProjectId(projectId);
  const resolved = path.resolve(WORKSPACES_ROOT, safeId);
  if (!resolved.startsWith(WORKSPACES_ROOT + path.sep) && resolved !== WORKSPACES_ROOT) {
    throw Object.assign(new Error('Invalid project workspace path.'), {status: 400});
  }
  fs.mkdirSync(resolved, {recursive: true});
  return resolved;
}

function resolveSafePath(workspaceDir, relPath) {
  const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(workspaceDir, normalized);
  if (resolved !== workspaceDir && !resolved.startsWith(workspaceDir + path.sep)) {
    throw Object.assign(new Error('Path escapes project workspace.'), {status: 400});
  }
  return resolved;
}

function buildNodePaths(nodes = []) {
  const byId = new Map();
  for (const n of nodes) {
    if (n && n.id) byId.set(n.id, n);
  }
  const pathMap = new Map();
  for (const n of nodes) {
    if (!n || n.trashed || !n.name) continue;
    const parts = [n.name];
    let curr = n;
    const seen = new Set([n.id]);
    let valid = true;
    while (curr.parentId && curr.parentId !== 'root') {
      const parent = byId.get(curr.parentId);
      if (!parent || parent.trashed || seen.has(parent.id)) {
        valid = false;
        break;
      }
      parts.unshift(parent.name);
      seen.add(parent.id);
      curr = parent;
    }
    if (valid) {
      pathMap.set(n.id, {relPath: parts.join('/'), node: n});
    }
  }
  return pathMap;
}

function removeStaleEntries(dir, expectedFiles, expectedDirs, workspaceDir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(workspaceDir, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      removeStaleEntries(full, expectedFiles, expectedDirs, workspaceDir);
      if (!expectedDirs.has(rel)) {
        try { fs.rmSync(full, {recursive: true, force: true}); } catch {}
      }
    } else if (!expectedFiles.has(rel)) {
      try { fs.rmSync(full, {force: true}); } catch {}
    }
  }
}

function syncNodesToWorkspace(projectId, nodes) {
  const workspaceDir = getProjectWorkspaceDir(projectId);
  if (!Array.isArray(nodes)) return workspaceDir;

  const pathMap = buildNodePaths(nodes);
  const expectedFiles = new Set();
  const expectedDirs = new Set();

  for (const {relPath, node} of pathMap.values()) {
    if (node.type === 'folder') {
      expectedDirs.add(relPath);
    } else if (node.type === 'file') {
      expectedFiles.add(relPath);
      const parts = relPath.split('/');
      for (let i = 1; i < parts.length; i++) {
        expectedDirs.add(parts.slice(0, i).join('/'));
      }
    }
  }

  removeStaleEntries(workspaceDir, expectedFiles, expectedDirs, workspaceDir);

  for (const dirRel of expectedDirs) {
    const abs = resolveSafePath(workspaceDir, dirRel);
    fs.mkdirSync(abs, {recursive: true});
  }

  for (const {relPath, node} of pathMap.values()) {
    if (node.type !== 'file') continue;
    const abs = resolveSafePath(workspaceDir, relPath);
    fs.mkdirSync(path.dirname(abs), {recursive: true});
    const content = typeof node.content === 'string' ? node.content : '';
    let existing = null;
    try { existing = fs.readFileSync(abs, 'utf8'); } catch {}
    if (existing !== content) {
      fs.writeFileSync(abs, content, 'utf8');
    }
  }

  return workspaceDir;
}

function readWorkspaceToNodes(projectId, existingNodes = []) {
  const workspaceDir = getProjectWorkspaceDir(projectId);
  const existingByPath = new Map();
  const pathMap = buildNodePaths(existingNodes);
  for (const {relPath, node} of pathMap.values()) {
    existingByPath.set(relPath, node);
  }

  const nextNodes = [];
  // Keep trashed nodes so IDE trash history is preserved
  for (const n of existingNodes) {
    if (n && n.trashed) nextNodes.push(n);
  }

  const folderIdByPath = new Map();

  function walk(dir, parentId, relPrefix) {
    const entries = fs.readdirSync(dir, {withFileTypes: true})
      .filter(e => e.name !== '.git' && e.name !== 'node_modules')
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      const prev = existingByPath.get(rel);

      if (entry.isDirectory()) {
        const id = prev?.type === 'folder' ? prev.id : `node_${Math.random().toString(36).slice(2, 10)}`;
        folderIdByPath.set(rel, id);
        nextNodes.push({
          id,
          name: entry.name,
          parentId,
          type: 'folder',
          content: '',
          language: '',
          revision: prev?.revision || 0,
          trashed: false
        });
        walk(full, id, rel);
      } else if (entry.isFile()) {
        let content = '';
        try {
          const stat = fs.statSync(full);
          if (stat.size <= 150_000) {
            content = fs.readFileSync(full, 'utf8');
          } else {
            content = fs.readFileSync(full, 'utf8').slice(0, 150_000);
          }
        } catch {}
        const id = prev?.type === 'file' ? prev.id : `node_${Math.random().toString(36).slice(2, 10)}`;
        const changed = prev && prev.content !== content;
        nextNodes.push({
          id,
          name: entry.name,
          parentId,
          type: 'file',
          content,
          language: detectLang(entry.name),
          revision: prev ? (changed ? (prev.revision || 0) + 1 : (prev.revision || 0)) : 1,
          trashed: false
        });
      }
    }
  }

  walk(workspaceDir, 'root', '');
  return nextNodes;
}

function isRepoInitialized(projectId) {
  const dir = getProjectWorkspaceDir(projectId);
  return fs.existsSync(path.join(dir, '.git'));
}

function buildGitEnv(workspaceDir, {gitUser, githubToken, interactive = false} = {}) {
  const env = {
    ...process.env,
    GIT_CEILING_DIRECTORIES: WORKSPACES_ROOT,
    GIT_TERMINAL_PROMPT: interactive ? '1' : '0',
    LC_ALL: 'C'
  };
  if (githubToken) {
    env.ROTSAC_GH_TOKEN = String(githubToken);
  }
  if (gitUser?.name) {
    env.GIT_AUTHOR_NAME = env.GIT_AUTHOR_NAME || gitUser.name;
    env.GIT_COMMITTER_NAME = env.GIT_COMMITTER_NAME || gitUser.name;
  }
  if (gitUser?.email) {
    env.GIT_AUTHOR_EMAIL = env.GIT_AUTHOR_EMAIL || gitUser.email;
    env.GIT_COMMITTER_EMAIL = env.GIT_COMMITTER_EMAIL || gitUser.email;
  }
  return env;
}

function buildGitArgs(args, {githubToken} = {}) {
  const baseArgs = ['-c', 'core.autocrlf=false'];
  if (!githubToken) return [...baseArgs, ...args];
  const helper = '!f() { echo username=x-access-token; echo password=$ROTSAC_GH_TOKEN; }; f';
  return [...baseArgs, '-c', 'credential.helper=', '-c', `credential.helper=${helper}`, ...args];
}

function maskToken(text, token) {
  if (!token || !text) return text;
  return String(text).split(token).join('***');
}

function getGitVersion() {
  const res = spawnSync('git', ['--version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000
  });
  if (res.error || res.status !== 0) {
    return {installed: false, version: null, error: res.error?.message || res.stderr || 'git not found'};
  }
  return {installed: true, version: (res.stdout || '').trim()};
}

function execGitSync(projectId, args, {nodes, gitUser, githubToken, skipPreSync = false, timeout = 30000} = {}) {
  const workspaceDir = skipPreSync
    ? getProjectWorkspaceDir(projectId)
    : syncNodesToWorkspace(projectId, nodes);

  const finalArgs = buildGitArgs(args, {githubToken});
  const env = buildGitEnv(workspaceDir, {gitUser, githubToken});

  const res = spawnSync('git', finalArgs, {
    cwd: workspaceDir,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout,
    maxBuffer: 2 * 1024 * 1024
  });

  if (res.error) {
    throw Object.assign(new Error(`Failed to run git: ${res.error.message}`), {status: 500});
  }

  const stdout = maskToken(res.stdout || '', githubToken);
  const stderr = maskToken(res.stderr || '', githubToken);
  return {
    code: res.status ?? 1,
    stdout,
    stderr,
    workspaceDir
  };
}

function runGitAsync(projectId, args, {nodes, gitUser, githubToken, skipPreSync = false, timeout = 45000} = {}) {
  const workspaceDir = skipPreSync
    ? getProjectWorkspaceDir(projectId)
    : syncNodesToWorkspace(projectId, nodes);

  const finalArgs = buildGitArgs(args, {githubToken});
  const env = buildGitEnv(workspaceDir, {gitUser, githubToken});

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn('git', finalArgs, {
      cwd: workspaceDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      resolve({
        code: 124,
        stdout: maskToken(stdout, githubToken),
        stderr: maskToken(stderr + '\nGit operation timed out.', githubToken),
        workspaceDir
      });
    }, timeout);

    child.stdout?.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr?.on('data', d => { stderr += d.toString('utf8'); });

    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(Object.assign(new Error(`Failed to start git: ${err.message}`), {status: 500}));
    });

    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code: code ?? 1,
        stdout: maskToken(stdout, githubToken),
        stderr: maskToken(stderr, githubToken),
        workspaceDir
      });
    });
  });
}

function getGitStatus(projectId, nodes) {
  const versionInfo = getGitVersion();
  const workspaceDir = Array.isArray(nodes)
    ? syncNodesToWorkspace(projectId, nodes)
    : getProjectWorkspaceDir(projectId);

  if (!versionInfo.installed) {
    return {
      installed: false,
      initialized: false,
      gitVersion: null,
      error: versionInfo.error
    };
  }

  if (!isRepoInitialized(projectId)) {
    return {
      installed: true,
      initialized: false,
      gitVersion: versionInfo.version,
      branch: null,
      branches: [],
      remotes: [],
      remoteUrl: '',
      statusFiles: [],
      commits: [],
      ahead: 0,
      behind: 0,
      clean: true
    };
  }

  // Current branch
  const headRes = execGitSync(projectId, ['symbolic-ref', '--short', 'HEAD'], {skipPreSync: true});
  let branch = headRes.code === 0 ? headRes.stdout.trim() : '';
  if (!branch) {
    const revRes = execGitSync(projectId, ['rev-parse', '--short', 'HEAD'], {skipPreSync: true});
    branch = revRes.code === 0 ? `detached@${revRes.stdout.trim()}` : 'main';
  }

  // Branches
  const branchRes = execGitSync(projectId, ['branch', '--format=%(HEAD)|%(refname:short)|%(objectname:short)|%(upstream:short)'], {skipPreSync: true});
  const branches = branchRes.code === 0
    ? branchRes.stdout.split(/\r?\n/).filter(Boolean).map(line => {
      const [head, name, hash, upstream] = line.split('|');
      return {current: head === '*', name, hash: hash || '', upstream: upstream || ''};
    })
    : [];

  // Ahead/behind
  let ahead = 0;
  let behind = 0;
  const abRes = execGitSync(projectId, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], {skipPreSync: true});
  if (abRes.code === 0) {
    const parts = abRes.stdout.trim().split(/\s+/);
    if (parts.length === 2) {
      behind = Number(parts[0]) || 0;
      ahead = Number(parts[1]) || 0;
    }
  }

  // Status porcelain
  const statusRes = execGitSync(projectId, ['status', '--porcelain=v1', '-uall'], {skipPreSync: true});
  const statusFiles = statusRes.code === 0
    ? statusRes.stdout.split(/\r?\n/).filter(Boolean).map(line => {
      const x = line[0];
      const y = line[1];
      const filePath = line.slice(3).trim();
      const untracked = x === '?' && y === '?';
      const staged = !untracked && x !== ' ';
      const modified = untracked || y !== ' ';
      return {path: filePath, indexStatus: x, worktreeStatus: y, staged, modified, untracked};
    })
    : [];

  // Remotes
  const remoteRes = execGitSync(projectId, ['remote', '-v'], {skipPreSync: true});
  const remotesMap = new Map();
  if (remoteRes.code === 0) {
    for (const line of remoteRes.stdout.split(/\r?\n/).filter(Boolean)) {
      const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim());
      if (m) {
        const prev = remotesMap.get(m[1]) || {name: m[1], fetchUrl: '', pushUrl: ''};
        if (m[3] === 'fetch') prev.fetchUrl = m[2];
        if (m[3] === 'push') prev.pushUrl = m[2];
        remotesMap.set(m[1], prev);
      }
    }
  }
  const remotes = Array.from(remotesMap.values());
  const origin = remotes.find(r => r.name === 'origin') || remotes[0] || null;

  // Commits
  const logRes = execGitSync(projectId, [
    'log', '-n', '40',
    '--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%ar%x1f%D%x1f%s'
  ], {skipPreSync: true});
  const commits = logRes.code === 0
    ? logRes.stdout.split(/\r?\n/).filter(Boolean).map(line => {
      const [hash, shortHash, author, email, date, relativeDate, refs, message] = line.split('\x1f');
      return {hash, shortHash, author, email, date, relativeDate, refs: refs || '', message};
    })
    : [];

  // User config
  const nameCfg = execGitSync(projectId, ['config', 'user.name'], {skipPreSync: true});
  const emailCfg = execGitSync(projectId, ['config', 'user.email'], {skipPreSync: true});

  return {
    installed: true,
    initialized: true,
    gitVersion: versionInfo.version,
    workspaceDir,
    branch,
    branches,
    remotes,
    remoteUrl: origin?.pushUrl || origin?.fetchUrl || '',
    ahead,
    behind,
    statusFiles,
    commits,
    clean: statusFiles.length === 0,
    userName: nameCfg.code === 0 ? nameCfg.stdout.trim() : '',
    userEmail: emailCfg.code === 0 ? emailCfg.stdout.trim() : ''
  };
}

function validateBranchName(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.length > 100) {
    throw Object.assign(new Error('Branch name must be 1–100 characters.'), {status: 400});
  }
  const check = spawnSync('git', ['check-ref-format', '--branch', clean], {encoding: 'utf8', windowsHide: true});
  if (check.status !== 0) {
    throw Object.assign(new Error(`Invalid branch name "${clean}".`), {status: 400});
  }
  return clean;
}

function validateRemoteUrl(url) {
  const clean = String(url || '').trim();
  if (!clean) throw Object.assign(new Error('Remote URL is required.'), {status: 400});
  if (!/^(https:\/\/|http:\/\/|git@|ssh:\/\/)/.test(clean)) {
    throw Object.assign(new Error('Remote URL must start with https://, http://, ssh://, or git@.'), {status: 400});
  }
  return clean;
}

function initRepo(projectId, {defaultBranch = 'main', nodes, gitUser} = {}) {
  const branch = validateBranchName(defaultBranch || 'main');
  let res = execGitSync(projectId, ['init', '-b', branch], {nodes, gitUser});
  if (res.code !== 0) {
    res = execGitSync(projectId, ['init'], {nodes, gitUser});
    if (res.code === 0) {
      execGitSync(projectId, ['checkout', '-b', branch], {skipPreSync: true, gitUser});
    }
  }
  if (res.code !== 0) {
    throw Object.assign(new Error(res.stderr || 'Failed to initialize Git repository.'), {status: 400});
  }
  execGitSync(projectId, ['config', 'core.autocrlf', 'false'], {skipPreSync: true});
  if (gitUser?.name) {
    const existingName = execGitSync(projectId, ['config', 'user.name'], {skipPreSync: true});
    if (existingName.code !== 0 || !existingName.stdout.trim()) {
      execGitSync(projectId, ['config', 'user.name', gitUser.name], {skipPreSync: true});
    }
  }
  if (gitUser?.email) {
    const existingEmail = execGitSync(projectId, ['config', 'user.email'], {skipPreSync: true});
    if (existingEmail.code !== 0 || !existingEmail.stdout.trim()) {
      execGitSync(projectId, ['config', 'user.email', gitUser.email], {skipPreSync: true});
    }
  }
  return {
    output: (res.stdout + '\n' + res.stderr).trim(),
    git: getGitStatus(projectId)
  };
}

function stageFiles(projectId, {files = ['.'], nodes} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized. Run git init first.'), {status: 400});
  const list = Array.isArray(files) && files.length ? files.map(f => String(f)) : ['.'];
  const res = execGitSync(projectId, ['add', '--', ...list], {nodes});
  if (res.code !== 0) throw Object.assign(new Error(res.stderr || 'Failed to stage files.'), {status: 400});
  return {output: res.stdout.trim(), git: getGitStatus(projectId)};
}

function unstageFiles(projectId, {files = [], nodes} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const list = Array.isArray(files) && files.length ? files.map(f => String(f)) : ['.'];
  // Check if HEAD exists; on unborn branch use git rm --cached -r
  const hasHead = execGitSync(projectId, ['rev-parse', '--verify', 'HEAD'], {skipPreSync: true}).code === 0;
  const args = hasHead ? ['reset', 'HEAD', '--', ...list] : ['rm', '--cached', '-r', '--', ...list];
  const res = execGitSync(projectId, args, {nodes});
  if (res.code !== 0) throw Object.assign(new Error(res.stderr || 'Failed to unstage files.'), {status: 400});
  return {output: res.stdout.trim(), git: getGitStatus(projectId)};
}

function commitChanges(projectId, {message, stageAll = false, nodes, gitUser} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized. Run git init first.'), {status: 400});
  const msg = String(message || '').trim();
  if (!msg) throw Object.assign(new Error('Commit message is required.'), {status: 400});

  syncNodesToWorkspace(projectId, nodes);
  if (stageAll) {
    const addRes = execGitSync(projectId, ['add', '-A'], {skipPreSync: true});
    if (addRes.code !== 0) throw Object.assign(new Error(addRes.stderr || 'Failed to stage changes.'), {status: 400});
  }

  const fallbackUser = {
    name: gitUser?.name || 'RotSac Developer',
    email: gitUser?.email || 'developer@rotsac.local'
  };
  const res = execGitSync(projectId, ['commit', '-m', msg], {skipPreSync: true, gitUser: fallbackUser});
  if (res.code !== 0) {
    throw Object.assign(new Error((res.stderr || res.stdout || 'Commit failed.').trim()), {status: 400});
  }
  return {output: (res.stdout + '\n' + res.stderr).trim(), git: getGitStatus(projectId)};
}

function createBranch(projectId, {name, checkout = true, nodes} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const clean = validateBranchName(name);
  const args = checkout ? ['checkout', '-b', clean] : ['branch', clean];
  const res = execGitSync(projectId, args, {nodes});
  if (res.code !== 0) throw Object.assign(new Error((res.stderr || res.stdout || 'Failed to create branch.').trim()), {status: 400});
  return {output: (res.stdout + '\n' + res.stderr).trim(), git: getGitStatus(projectId)};
}

function checkoutBranch(projectId, {name, nodes} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const clean = validateBranchName(name);
  const res = execGitSync(projectId, ['checkout', clean], {nodes});
  if (res.code !== 0) throw Object.assign(new Error((res.stderr || res.stdout || 'Failed to checkout branch.').trim()), {status: 400});
  const syncedNodes = readWorkspaceToNodes(projectId, nodes || []);
  return {
    output: (res.stdout + '\n' + res.stderr).trim(),
    syncedNodes,
    git: getGitStatus(projectId)
  };
}

function mergeBranch(projectId, {sourceBranch, nodes, gitUser} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const clean = validateBranchName(sourceBranch);
  const fallbackUser = {
    name: gitUser?.name || 'RotSac Developer',
    email: gitUser?.email || 'developer@rotsac.local'
  };
  const res = execGitSync(projectId, ['merge', clean], {nodes, gitUser: fallbackUser});
  const syncedNodes = readWorkspaceToNodes(projectId, nodes || []);
  if (res.code !== 0) {
    throw Object.assign(new Error((res.stderr || res.stdout || 'Merge failed.').trim()), {
      status: 409,
      syncedNodes
    });
  }
  return {
    output: (res.stdout + '\n' + res.stderr).trim(),
    syncedNodes,
    git: getGitStatus(projectId)
  };
}

function deleteBranch(projectId, {name, force = false} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const clean = validateBranchName(name);
  const res = execGitSync(projectId, ['branch', force ? '-D' : '-d', clean], {skipPreSync: true});
  if (res.code !== 0) throw Object.assign(new Error((res.stderr || res.stdout || 'Failed to delete branch.').trim()), {status: 400});
  return {output: (res.stdout + '\n' + res.stderr).trim(), git: getGitStatus(projectId)};
}

function setRemote(projectId, {name = 'origin', url} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const remoteName = String(name || 'origin').trim();
  if (!/^[A-Za-z0-9._-]+$/.test(remoteName)) {
    throw Object.assign(new Error('Invalid remote name.'), {status: 400});
  }
  const cleanUrl = validateRemoteUrl(url);
  const existing = execGitSync(projectId, ['remote', 'get-url', remoteName], {skipPreSync: true});
  const args = existing.code === 0
    ? ['remote', 'set-url', remoteName, cleanUrl]
    : ['remote', 'add', remoteName, cleanUrl];
  const res = execGitSync(projectId, args, {skipPreSync: true});
  if (res.code !== 0) throw Object.assign(new Error(res.stderr || 'Failed to configure remote.'), {status: 400});
  return {output: `Remote "${remoteName}" set to ${cleanUrl}`, git: getGitStatus(projectId)};
}

async function pushRemote(projectId, {remote = 'origin', branch, setUpstream = true, githubToken, nodes} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const remoteName = String(remote || 'origin').trim();
  const status = getGitStatus(projectId, nodes);
  const targetBranch = branch ? validateBranchName(branch) : status.branch;
  if (!targetBranch || targetBranch.startsWith('detached@')) {
    throw Object.assign(new Error('Checkout a branch before pushing.'), {status: 400});
  }
  const args = ['push'];
  if (setUpstream) args.push('-u');
  args.push(remoteName, targetBranch);

  const res = await runGitAsync(projectId, args, {skipPreSync: true, githubToken});
  if (res.code !== 0) {
    throw Object.assign(new Error((res.stderr || res.stdout || 'Push failed.').trim()), {status: 400});
  }
  return {
    output: (res.stdout + '\n' + res.stderr).trim() || `Pushed ${targetBranch} to ${remoteName}.`,
    git: getGitStatus(projectId)
  };
}

async function pullRemote(projectId, {remote = 'origin', branch, githubToken, nodes, gitUser} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const remoteName = String(remote || 'origin').trim();
  const args = ['pull', remoteName];
  if (branch) args.push(validateBranchName(branch));

  const res = await runGitAsync(projectId, args, {nodes, githubToken, gitUser});
  const syncedNodes = readWorkspaceToNodes(projectId, nodes || []);
  if (res.code !== 0) {
    throw Object.assign(new Error((res.stderr || res.stdout || 'Pull failed.').trim()), {status: 400});
  }
  return {
    output: (res.stdout + '\n' + res.stderr).trim() || 'Already up to date.',
    syncedNodes,
    git: getGitStatus(projectId)
  };
}

function getDiff(projectId, {filePath, staged = false, nodes} = {}) {
  if (!isRepoInitialized(projectId)) throw Object.assign(new Error('Git repository not initialized.'), {status: 400});
  const args = ['diff'];
  if (staged) args.push('--cached');
  if (filePath) args.push('--', String(filePath));
  const res = execGitSync(projectId, args, {nodes});
  return {diff: res.stdout || ''};
}

function maybeSyncAfterGitArgs(projectId, gitArgs = [], existingNodes = [], useLocalStore = true) {
  const sub = gitArgs.find(a => !a.startsWith('-'));
  if (sub && MUTATING_SUBCOMMANDS.has(sub)) {
    const syncedNodes = readWorkspaceToNodes(projectId, existingNodes);
    if (useLocalStore) localNodes.set(projectId, syncedNodes);
    return syncedNodes;
  }
  return null;
}

module.exports = {
  WORKSPACES_ROOT,
  MUTATING_SUBCOMMANDS,
  sanitizeProjectId,
  getProjectWorkspaceDir,
  resolveSafePath,
  syncNodesToWorkspace,
  readWorkspaceToNodes,
  isRepoInitialized,
  buildGitEnv,
  buildGitArgs,
  maskToken,
  getGitVersion,
  getGitStatus,
  initRepo,
  stageFiles,
  unstageFiles,
  commitChanges,
  createBranch,
  checkoutBranch,
  mergeBranch,
  deleteBranch,
  setRemote,
  pushRemote,
  pullRemote,
  getDiff,
  maybeSyncAfterGitArgs
};
