'use strict';
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');

const LANGS = Object.freeze({
  python: {image: 'python:3.12-alpine', file: 'main.py', command: 'python3 -u /tmp/main.py', maxTime: 10000},
  javascript: {image: 'node:22-alpine', file: 'main.js', command: 'node /tmp/main.js', maxTime: 10000},
  typescript: {image: 'node:22-alpine', file: 'main.ts', command: 'node /tmp/main.ts', maxTime: 10000},
  cpp: {image: 'gcc:14', file: 'main.cpp', command: 'g++ -O0 -std=c++17 -o /tmp/rotsac-app /tmp/main.cpp && /tmp/rotsac-app', maxTime: 25000},
  c: {image: 'gcc:14', file: 'main.c', command: 'gcc -O0 -std=c11 -o /tmp/rotsac-app /tmp/main.c && /tmp/rotsac-app', maxTime: 25000},
  java: {image: 'eclipse-temurin:21-jdk', file: 'Main.java', command: 'javac -d /tmp /tmp/Main.java && java -cp /tmp Main', maxTime: 25000},
  go: {image: 'golang:1.23-alpine', file: 'main.go', command: 'go build -o /tmp/rotsac-app /tmp/main.go && /tmp/rotsac-app', maxTime: 25000},
  rust: {image: 'rust:1.82', file: 'main.rs', command: 'rustc -o /tmp/rotsac-app /tmp/main.rs && /tmp/rotsac-app', maxTime: 30000}
});

const MAX_SOURCE = 80_000, MAX_STDIN = 16_000, OUTPUT_CAP = 48_000;

function validateRun(data) {
  if (!data || typeof data !== 'object') throw Object.assign(new Error('Invalid execution request.'), {status: 400});
  if (!Object.hasOwn(LANGS, data.lang)) throw Object.assign(new Error('This language is not configured on the Node runner.'), {status: 400});
  if (typeof data.code !== 'string' || data.code.length > MAX_SOURCE || !data.code.trim()) throw Object.assign(new Error('Source code must be 1–80,000 characters.'), {status: 400});
  if (typeof (data.stdin ?? '') !== 'string' || String(data.stdin ?? '').length > MAX_STDIN) throw Object.assign(new Error('Program input exceeds 16,000 characters.'), {status: 400});
  const request = {lang: data.lang, code: data.code, stdin: data.stdin || ''};
  if (data.lang === 'java' && data.name) {
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*\.java$/.test(data.name)) throw Object.assign(new Error('Invalid Java source filename.'), {status: 400});
    request.name = data.name;
  }
  return request;
}

// Base64 permits safe transfer of source into the container without interpolating
// untrusted code in a shell command. User code is *only* executed inside Docker.
function buildScript(req, marker = '', interactive = false) {
  const cfg = LANGS[req.lang];
  const encoded = Buffer.from(req.code, 'utf8').toString('base64');
  const input = Buffer.from(req.stdin, 'utf8').toString('base64');
  const filename = req.name || cfg.file;
  const command = req.lang === 'java' ? `javac -d /tmp '/tmp/${filename}' && java -cp /tmp '${filename.slice(0, -5)}'` : cfg.command;
  const stages = command.split(' && ');
  const run = stages.pop();
  const commands = [`printf %s '${encoded}' | base64 -d > '/tmp/${filename}' || exit 2`];
  if (req.lang === 'go') {
    commands.push('if [ -d /opt/rotsac-go-cache ]; then mkdir -p "$GOCACHE" && cp -R /opt/rotsac-go-cache/. "$GOCACHE/" || exit 2; fi');
  }
  if (stages.length) commands.push(`${stages.join(' && ')} >&2 || exit $?`);
  commands.push(`printf %s '${marker}' >&2`, interactive ? `exec ${['c', 'cpp'].includes(req.lang) ? 'stdbuf -o0 ' : ''}${run}` : `printf %s '${input}' | base64 -d | ${run}`);
  return commands.join('\n');

}

function executeDocker(payload, {onSpawn, signal, onStdout, interactive = false} = {}) {
  const request = validateRun(payload), cfg = LANGS[request.lang];
  const name = `rotsac-${randomUUID()}`;
  const docker = process.env.ROTSAC_DOCKER_BIN || 'docker';
  const marker = randomUUID();
  const image = request.lang === 'go' ? process.env.ROTSAC_GO_IMAGE || cfg.image : cfg.image;
  const args = ['run', '--rm', '--name', name, '--pull', 'never',
    ...(interactive ? ['-i'] : []), '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--pids-limit', '64',
    '--memory', '512m', '--memory-swap', '512m', '--cpus', '1',
    '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=160m,mode=1777',
    '--ulimit', 'nofile=64:64', '--user', '65534:65534',
    '-e', 'HOME=/tmp', '-e', 'GOCACHE=/tmp/gocache', '-e', 'GOPATH=/tmp/gopath',
    '-w', '/tmp', image, 'sh', '-c', buildScript(request, marker, interactive)];

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(docker, args, {stdio: [interactive ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true});
    } catch (err) {
      return reject(err);
    }

    child.stdin?.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    if (onSpawn) onSpawn(child, name);
    let stdout = '', stderr = '', bytes = 0, overLimit = false, timedOut = false, settled = false;

    function killContainer() {
      try { child.kill('SIGKILL'); } catch {}
      const cleanup = spawn(docker, ['rm', '-f', name], {stdio: 'ignore', windowsHide: true});
      cleanup.on('error', () => {});
    }

    function onAbort() { timedOut = true; killContainer(); }
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, {once: true});

    const timeout = setTimeout(() => { timedOut = true; killContainer(); }, (interactive ? 120_000 : cfg.maxTime));

    function take(chunk, stream) {
      const remaining = OUTPUT_CAP - bytes;
      if (remaining <= 0) { overLimit = true; return; }
      const data = Buffer.from(chunk);
      const part = data.length <= remaining ? chunk : data.subarray(0, remaining).toString('utf8');
      bytes += Math.min(remaining, data.length);
      if (stream === 'stdout') stdout += part; else stderr += part;
      if (data.length > remaining) overLimit = true;
    }

    child.stdout.on('data', chunk => {
      const offset = stdout.length;
      take(chunk, 'stdout');
      if (stdout.length > offset) onStdout?.(stdout.slice(offset));
    });
    child.stderr.on('data', c => take(c, 'stderr'));

    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      reject(Object.assign(new Error('Docker is unavailable. Start an isolated Docker engine to run this program.'), {status: 503}));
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
      const markerAt = stderr.indexOf(marker);
      const compiled = cfg.command.includes(' && ');
      const compile_output = markerAt < 0 && compiled ? stderr : markerAt < 0 ? '' : stderr.slice(0, markerAt);
      if (markerAt >= 0) stderr = stderr.slice(markerAt + marker.length);
      else if (compiled) stderr = '';
      resolve({stdout, stderr, compile_output, exit_code: timedOut ? 124 : (exitCode ?? 1), timed_out: timedOut});
    });
  });
}

module.exports = {LANGS, validateRun, buildScript, executeDocker, executeCode: executeDocker};
