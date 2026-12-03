import { auth } from '../services/firebase';
import {
  apiUrl,
  startExecuteSession,
  streamExecuteSession,
  sendSessionStdin,
  stopExecuteSession
} from '../services/api';
import { runInBrowser } from './browserRunner';
import { runInCompilerExplorer, usesPublicCompiler } from './compilerExplorer';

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

export function detectLanguage(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase();
  return EXTENSIONS[ext] || null;
}

export class CodeRunner {
  constructor({ onOutput, onStatusChange, getExpectedOutput, onDiagnostics }) {
    this.onOutput = onOutput;
    this.onStatusChange = onStatusChange;
    this.getExpectedOutput = getExpectedOutput;
    this.onDiagnostics = onDiagnostics;
    this.activeRun = null;
    this.disposeBrowser = null;
    this.activeController = null;
    this.activeSessionId = null;
    this.capturedStdout = '';
  }

  isRunning() {
    return Boolean(this.activeRun);
  }

  async sendStdin(text, eof = false) {
    if (!this.activeRun) return false;
    if (this.activeSessionId) {
      await sendSessionStdin(this.activeSessionId, text, eof);
      return true;
    }
    if (this.disposeBrowser?.sendStdin) {
      this.disposeBrowser.sendStdin(text);
      return true;
    }
    return false;
  }

  stop(silent = false) {
    if (!this.activeRun) return;

    this.disposeBrowser?.();
    this.disposeBrowser = null;

    if (this.activeSessionId) {
      const sid = this.activeSessionId;
      this.activeSessionId = null;
      stopExecuteSession(sid).catch(() => {});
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
    this.disposeBrowser?.();
    this.disposeBrowser = null;
    this.activeController = null;
    this.activeSessionId = null;

    const finalStatus = (testPassed === false) ? 'TEST FAILED' : (isGood ? 'FINISHED' : 'ERROR');
    this.onStatusChange?.(finalStatus, false);
  }

  async run({ name, code, stdin = '', projectId, pythonRuntime = 'node', jsRuntime = 'node', isolatedOnly = false }) {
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

    const publicCompiler = usesPublicCompiler(lang, isolatedOnly);
    const browserPython = lang === 'python' && (isolatedOnly || import.meta.env.PROD || pythonRuntime === 'browser');
    const browserJs = lang === 'javascript' && (isolatedOnly || import.meta.env.PROD || jsRuntime === 'browser');

    const runId = Math.random().toString(36).slice(2);
    this.activeRun = { id: runId, lang, name, startTime: performance.now() };
    this.capturedStdout = '';
    this.onStatusChange?.('RUNNING', true);

    const runtimeNote = browserJs
      ? 'Instant Web Worker'
      : browserPython
        ? 'Browser Pyodide (WASM)'
        : (lang === 'html' || lang === 'css')
          ? 'Live Preview'
          : publicCompiler ? 'Compiler Explorer' : 'Interactive Terminal Runner';

    this.onOutput?.(`▶ Running ${name} (${lang.toUpperCase()}) · ${runtimeNote}\n`, 'info');

    // 1. HTML / CSS Preview
    if (lang === 'html' || lang === 'css') {
      this.onOutput?.('Rendering preview in the right pane.\n', 'info');
      this.finish('done');
      return;
    }

    if (browserJs || browserPython) {
      return this.runBrowser(lang, code, stdin, runId, !isolatedOnly);
    }

    if (publicCompiler) {
      return this.runPublicCompiler(lang, name, code, stdin, runId);
    }
    if (isolatedOnly) {
      this.finish('error', 'No isolated runtime is available for this file.');
      return;
    }
    // Interactive streaming session on Node backend (supports live terminal stdin)
    return this.runInteractive(lang, name, code, stdin, projectId, runId);
  }

  runBrowser(language, code, stdin, runId, interactive = false) {
    try {
      this.disposeBrowser = runInBrowser({ language, code, stdin, interactive }, ({ kind, text }) => {
        if (this.activeRun?.id !== runId) return;
        if (kind === 'stdout') {
          this.capturedStdout += text + '\n';
          this.onOutput?.(text + '\n', 'stdout');
        } else if (kind === 'stderr') {
          this.onOutput?.(text + '\n', 'stderr');
        } else if (kind === 'loading') {
          this.onOutput?.('Initializing Python WebAssembly runtime…\n', 'info');
        } else if (kind === 'stdin_request') {
          this.onOutput?.('', 'stdin_wait');
        } else {
          this.finish(kind, text);
        }
      });
    } catch (error) {
      this.finish('error', error.message);
    }
  }

  async runInteractive(lang, name, code, stdin, projectId, runId) {
    const controller = new AbortController();
    this.activeController = controller;

    try {
      const expected = this.getExpectedOutput?.();
      const closeStdinAfterInitial = Boolean(expected && expected.trim() && stdin);
      const { sessionId } = await startExecuteSession({
        lang,
        code,
        stdin,
        projectId: (projectId && projectId !== 'null' && projectId !== 'undefined') ? projectId : 'default_project',
        closeStdinAfterInitial
      });

      if (!this.activeRun || this.activeRun.id !== runId) {
        stopExecuteSession(sessionId).catch(() => {});
        return;
      }
      this.activeSessionId = sessionId;

      let compileOutput = '';
      let exitCode = null;
      let sawExit = false;

      await streamExecuteSession(sessionId, {
        signal: controller.signal,
        onEvent: (ev) => {
          if (!this.activeRun || this.activeRun.id !== runId) return;
          if (ev.type === 'stdout') {
            this.capturedStdout += ev.text;
            this.onOutput?.(ev.text, 'stdout');
          } else if (ev.type === 'stderr') {
            this.onOutput?.(ev.text, 'stderr');
          } else if (ev.type === 'compile_error') {
            compileOutput += ev.text;
            this.onOutput?.(ev.text + (ev.text.endsWith('\n') ? '' : '\n'), 'stderr', 'compilation');
          } else if (ev.type === 'exit') {
            sawExit = true;
            exitCode = ev.exitCode;
            this.onDiagnostics?.({ compileOutput, exitCode });
            if (ev.stopped) {
              this.finish('error', 'Process stopped.');
            } else if (ev.exitCode !== 0) {
              this.finish('error', `Process exited with code ${ev.exitCode}`);
            } else {
              const emptyOutput = !this.capturedStdout && !compileOutput;
              this.finish('done', emptyOutput ? '[Program completed without output]' : '');
            }
          }
        }
      });

      if (!sawExit && this.activeRun?.id === runId) {
        this.finish('done');
      }
    } catch (err) {
      if (!this.activeRun || this.activeRun.id !== runId) return;
      if (err.name === 'AbortError') return;
      // Fallback gracefully to browser sandbox for JS / Python if local backend is offline
      const isOffline = /unreachable|timed out|Failed to fetch|disabled/i.test(err.message || '');
      if (isOffline && (lang === 'javascript' || lang === 'python')) {
        this.onOutput?.('Local backend unavailable — switching to browser sandbox.\n', 'info');
        return this.runBrowser(lang, code, stdin, runId, true);
      }
      this.finish('error', err.message || 'Interactive execution failed.');
    }
  }

  async runPublicCompiler(language, name, code, stdin, runId) {
    const controller = new AbortController();
    this.activeController = controller;
    try {
      const result = await runInCompilerExplorer(language, name, code, stdin, controller.signal);
      if (this.activeRun?.id !== runId) return;
      this.onDiagnostics?.({compileOutput: result.compileOutput, exitCode: result.didExecute ? result.exitCode : null});
      if (result.compileOutput) this.onOutput?.(result.compileOutput, 'stderr', 'compilation');
      if (result.stdout) {
        this.capturedStdout += result.stdout;
        this.onOutput?.(result.stdout, 'stdout');
      }
      if (result.stderr) this.onOutput?.(result.stderr, 'stderr');

      if (result.completed) {
        this.finish('done');
      } else {
        this.finish('error', result.didExecute ? `Process exited with code ${result.exitCode}.` : 'Compilation or execution failed.');
      }
    } catch (error) {
      if (this.activeRun?.id !== runId) return;
      if (error.name === 'TimeoutError') this.finish('error', 'Compiler Explorer request timed out.');
      else if (error instanceof TypeError) this.finish('error', 'Could not connect to Compiler Explorer.');
      else this.finish('error', error.message);
    }
  }

  async runRemote(lang, name, code, stdin, projectId, runId) {
    const controller = new AbortController();
    this.activeController = controller;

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
        signal: controller.signal
      });

      const data = await response.json().catch(() => ({}));

      if (!this.activeRun || this.activeRun.id !== runId) return;

      if (!response.ok) {
        throw new Error(data.error || `Execution rejected (${response.status})`);
      }

      this.onDiagnostics?.({compileOutput: data.compile_output || '', exitCode: data.exit_code ?? null});
      if (data.compile_output) {
        this.onOutput?.(data.compile_output + '\n', 'stderr', 'compilation');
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
