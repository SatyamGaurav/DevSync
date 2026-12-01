// Optimized execution runner for RotSac React
// Features:
// 1. Instant in-browser Web Worker for JavaScript (<3ms, zero network lag)
// 2. Persistent warm Pyodide worker for Python (subsequent runs ~20ms, no re-downloading)
// 3. Fast Node.js / Docker execution backend for C++, C, Java, Go, Rust, Python
// 4. Live HTML/CSS preview sandbox
// 5. Test pass/fail assertion vs expected output

import { auth } from '../services/firebase';
import { apiUrl } from '../services/api';

const EXTENSIONS = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  py: 'python',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', h: 'cpp', hpp: 'cpp',
  c: 'c',
  java: 'java',
  go: 'go',
  rs: 'rust',
  html: 'html', htm: 'html', css: 'css',
  md: 'markdown', json: 'json', txt: 'text'
};

const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';

// Singleton Pyodide Web Worker for caching Python WASM runtime
let cachedPyodideWorker = null;
let pyodideLoadingPromise = null;

function getWarmPyodideWorker() {
  if (cachedPyodideWorker) return cachedPyodideWorker;

  const workerCode = `
    let pyInstance = null;
    let currentId = null;
    const CDN = ${JSON.stringify(PYODIDE_CDN)};

    self.onmessage = async (e) => {
      const data = e.data;
      if (!data) return;

      if (data.type === 'warm') {
        try {
          if (!pyInstance) {
            importScripts(CDN + 'pyodide.js');
            pyInstance = await loadPyodide({ indexURL: CDN });
            self.postMessage({ kind: 'warmed' });
          }
        } catch (err) {
          self.postMessage({ kind: 'warm_error', text: err?.message });
        }
        return;
      }

      if (data.type === 'run') {
        const { id, code, stdin } = data;
        currentId = id;
        const send = (kind, text) => self.postMessage({ kind, text, id: currentId });

        try {
          if (!pyInstance) {
            send('loading', 'Loading Python WebAssembly runtime (first load only)…');
            try {
              importScripts(CDN + 'pyodide.js');
            } catch (err) {
              throw new Error('Failed to load pyodide.js from CDN: ' + (err?.message || err));
            }
            pyInstance = await loadPyodide({ indexURL: CDN });
          }

          const inputLines = String(stdin || '').split(/\\r?\\n/);
          pyInstance.setStdin({ stdin: () => inputLines.length ? inputLines.shift() : null });
          pyInstance.setStdout({ batched: msg => send('stdout', msg) });
          pyInstance.setStderr({ batched: msg => send('stderr', msg) });

          send('started', '');
          await pyInstance.runPythonAsync(code);
          send('done', '');
        } catch (err) {
          send('error', err?.stack || err?.message || String(err));
        }
      }
    };
  `;

  const blob = new Blob([workerCode], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  cachedPyodideWorker = new Worker(url);
  URL.revokeObjectURL(url);
  return cachedPyodideWorker;
}

// Pre-warm Pyodide in background so when user runs Python, it executes instantly
export function prewarmPyodide() {
  try {
    const worker = getWarmPyodideWorker();
    worker.postMessage({ type: 'warm' });
  } catch {}
}

export function detectLanguage(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase();
  return EXTENSIONS[ext] || null;
}

export class CodeRunner {
  constructor({ onOutput, onStatusChange, getExpectedOutput }) {
    this.onOutput = onOutput;
    this.onStatusChange = onStatusChange;
    this.getExpectedOutput = getExpectedOutput;
    this.activeRun = null;
    this.activeWorker = null;
    this.activeController = null;
    this.capturedStdout = '';
  }

  isRunning() {
    return Boolean(this.activeRun);
  }

  stop(silent = false) {
    if (!this.activeRun) return;

    if (this.activeWorker) {
      try { this.activeWorker.terminate(); } catch {}
      this.activeWorker = null;
    }

    if (this.activeController) {
      try { this.activeController.abort(); } catch {}
      this.activeController = null;
    }

    const elapsed = ((performance.now() - this.activeRun.startTime) / 1000).toFixed(2);
    this.activeRun = null;

    if (!silent) {
      this.onOutput?.(`\n■ Stopped by user (${elapsed}s).\n`, 'info');
      this.onStatusChange?.('STOPPED', false);
    } else {
      this.onStatusChange?.('READY', false);
    }
  }

  finish(kind = 'done', message = '') {
    if (!this.activeRun) return;
    const elapsed = ((performance.now() - this.activeRun.startTime) / 1000).toFixed(2);
    if (message) this.onOutput?.(message + '\n', kind);

    const expected = this.getExpectedOutput?.();
    let testPassed = null;

    if (expected && expected.trim()) {
      const normalize = s => s.replace(/\r\n/g, '\n').trimEnd();
      testPassed = (kind === 'done') && (normalize(this.capturedStdout) === normalize(expected));
      if (testPassed) {
        this.onOutput?.('✓ TEST PASSED — Output matches expected result.\n', 'success');
      } else {
        this.onOutput?.('✕ TEST FAILED — Output differs from expected result.\n', 'error');
      }
    }

    const isGood = kind === 'done';
    this.onOutput?.(
      `──────────────────────────────────\n${isGood ? '✓ Execution finished' : '✕ Execution failed'} · ${elapsed}s\n`,
      isGood ? 'info' : 'error'
    );

    this.activeRun = null;
    this.activeWorker = null;
    this.activeController = null;

    const finalStatus = (testPassed === false) ? 'TEST FAILED' : (isGood ? 'FINISHED' : 'ERROR');
    this.onStatusChange?.(finalStatus, false);
  }

  async run({ name, code, stdin = '', projectId, pythonRuntime = 'node' }) {
    if (this.activeRun) this.stop(true);

    const lang = detectLanguage(name);
    if (!lang) {
      this.onOutput?.(`No execution runtime configured for "${name}".\n`, 'error');
      this.onStatusChange?.('UNSUPPORTED', false);
      return;
    }

    if (code.length > 150000) {
      this.onOutput?.('Code exceeds the 150,000 character limit.\n', 'error');
      this.onStatusChange?.('ERROR', false);
      return;
    }

    const runId = Math.random().toString(36).slice(2);
    this.activeRun = { id: runId, lang, name, startTime: performance.now() };
    this.capturedStdout = '';
    this.onStatusChange?.('RUNNING', true);

    const runtimeNote = (lang === 'javascript')
      ? 'Instant Web Worker'
      : (lang === 'python' && pythonRuntime === 'browser')
        ? 'Browser Pyodide (WASM)'
        : (lang === 'html' || lang === 'css')
          ? 'Live Preview'
          : 'Fast Node Runner';

    this.onOutput?.(`▶ Running ${name} (${lang.toUpperCase()}) · ${runtimeNote}\n`, 'info');

    // 1. HTML / CSS Preview
    if (lang === 'html' || lang === 'css') {
      this.onOutput?.('Rendering preview in the right pane.\n', 'info');
      this.finish('done');
      return;
    }

    // 2. JavaScript -> Instant in-browser Web Worker (<3ms!)
    if (lang === 'javascript') {
      return this.runBrowserJS(code, stdin, runId);
    }

    // 3. Python (Browser runtime chosen) -> Warm Pyodide Worker
    if (lang === 'python' && pythonRuntime === 'browser') {
      return this.runBrowserPython(code, stdin, runId);
    }

    // 4. Remote Server Runner (Node backend: Python, C, C++, Java, Go, Rust)
    return this.runRemote(lang, name, code, stdin, projectId, runId);
  }

  runBrowserJS(code, stdin, runId) {
    const workerScript = `
      const __id = ${JSON.stringify(runId)};
      const send = (kind, text) => self.postMessage({ kind, text, id: __id });
      const stdinLines = ${JSON.stringify(stdin)}.split(/\\r?\\n/);
      self.prompt = () => stdinLines.length ? stdinLines.shift() : null;

      const formatArg = x => {
        try { return typeof x === 'string' ? x : JSON.stringify(x, null, 2); }
        catch { return String(x); }
      };

      for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
        console[method] = (...args) => {
          send(method === 'error' ? 'stderr' : 'stdout', args.map(formatArg).join(' '));
        };
      }

      self.addEventListener('unhandledrejection', e => {
        send('stderr', String(e.reason?.stack || e.reason || 'Unhandled Promise rejection'));
      });

      (async () => {
        try {
          await (async () => {
            ${code}
          })();
          send('done', '');
        } catch (err) {
          send('error', err?.stack || String(err));
        }
      })();
    `;

    try {
      const blob = new Blob([workerScript], { type: 'text/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.activeWorker = worker;

      worker.onmessage = e => {
        const data = e.data;
        if (!data || data.id !== runId || !this.activeRun) return;

        if (data.kind === 'stdout') {
          this.capturedStdout += data.text + '\n';
          this.onOutput?.(data.text + '\n', 'stdout');
        } else if (data.kind === 'stderr') {
          this.onOutput?.(data.text + '\n', 'stderr');
        } else if (data.kind === 'error') {
          this.finish('error', data.text);
        } else if (data.kind === 'done') {
          this.finish('done');
        }
      };

      worker.onerror = err => {
        if (!this.activeRun || this.activeRun.id !== runId) return;
        this.finish('error', err.message || 'Script error');
      };
    } catch (err) {
      this.finish('error', 'Could not create worker: ' + err.message);
    }
  }

  runBrowserPython(code, stdin, runId) {
    try {
      const worker = getWarmPyodideWorker();
      this.activeWorker = worker;

      const handler = e => {
        const data = e.data;
        if (!data || data.id !== runId || !this.activeRun) return;

        if (data.kind === 'loading') {
          this.onOutput?.('Initializing Python WebAssembly runtime…\n', 'info');
        } else if (data.kind === 'stdout') {
          this.capturedStdout += data.text + '\n';
          this.onOutput?.(data.text + '\n', 'stdout');
        } else if (data.kind === 'stderr') {
          this.onOutput?.(data.text + '\n', 'stderr');
        } else if (data.kind === 'error') {
          this.finish('error', data.text);
        } else if (data.kind === 'done') {
          this.finish('done');
        }
      };

      worker.onmessage = handler;
      worker.onerror = err => {
        if (!this.activeRun || this.activeRun.id !== runId) return;
        this.finish('error', err.message || 'Python runtime error');
      };

      worker.postMessage({ type: 'run', id: runId, code, stdin });
    } catch (err) {
      this.finish('error', 'Failed to launch browser Python: ' + err.message);
    }
  }

  async runRemote(lang, name, code, stdin, projectId, runId) {
    this.activeController = new AbortController();

    try {
      const response = await fetch(apiUrl('/api/execute'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${auth?.currentUser ? await auth.currentUser.getIdToken() : 'local-dev-token'}`
        },
        body: JSON.stringify({
          lang,
          name,
          code,
          stdin,
          projectId: (projectId && projectId !== 'null' && projectId !== 'undefined') ? projectId : 'default_project'
        }),
        signal: this.activeController.signal
      });

      const data = await response.json().catch(() => ({}));

      if (!this.activeRun || this.activeRun.id !== runId) return;

      if (!response.ok) {
        throw new Error(data.error || `Execution rejected (${response.status})`);
      }

      if (data.compile_output) {
        this.onOutput?.(data.compile_output + '\n', 'stderr');
      }
      if (data.stdout) {
        this.capturedStdout += data.stdout;
        this.onOutput?.(data.stdout, 'stdout');
      }
      if (data.stderr) {
        this.onOutput?.(data.stderr, 'stderr');
      }

      if (data.exit_code !== 0) {
        this.finish('error', `Process exited with code ${data.exit_code}`);
      } else {
        const emptyOutput = !data.stdout && !data.stderr;
        this.finish('done', emptyOutput ? '[Program completed without output]' : '');
      }
    } catch (err) {
      if (!this.activeRun || this.activeRun.id !== runId) return;
      if (err.name === 'AbortError') return;
      const offline = err instanceof TypeError;
      this.finish('error', offline
        ? 'Remote runner is unavailable. Check the configured API service.'
        : err.message
      );
    }
  }
}
