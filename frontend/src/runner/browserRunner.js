const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';
const OUTPUT_LIMIT = 48_000;

function runInWorker() {
  let pendingResolve = null;
  self.onmessage = async ({ data }) => {
    if (data && data.kind === 'stdin_data') {
      if (pendingResolve) {
        const resolve = pendingResolve;
        pendingResolve = null;
        resolve(typeof data.text === 'string' ? data.text.replace(/\r?\n$/, '') : null);
      }
      return;
    }
    const { language, code, stdin, pyodideUrl, outputLimit, interactive } = data || {};
    const post = self.postMessage.bind(self);
    const lines = stdin ? stdin.split(/\r?\n/) : [];
    if (lines.at(-1) === '' && stdin.endsWith('\n')) lines.pop();
    let remaining = outputLimit;
    const output = (kind, value) => {
      const text = String(value);
      const size = text.length + 1;
      if (size > remaining) {
        post({ kind: 'error', text: 'Output exceeded 48,000 characters.' });
        self.close();
        throw new Error('Output limit exceeded');
      }
      remaining -= size;
      post({ kind, text });
    };
    const requestStdin = (message = '') => {
      if (lines.length > 0) return Promise.resolve(lines.shift() ?? null);
      if (!interactive) return Promise.resolve(null);
      if (message) output('stdout', String(message));
      post({ kind: 'stdin_request', text: String(message || '') });
      return new Promise(resolve => {
        pendingResolve = resolve;
      });
    };
    try {
      if (language === 'python') {
        post({ kind: 'loading' });
        importScripts(pyodideUrl + 'pyodide.js');
        const python = await loadPyodide({ indexURL: pyodideUrl });
        const inputBytes = new TextEncoder().encode(stdin);
        let offset = 0;
        python.setStdin({read(buffer) {
          const count = Math.min(buffer.length, inputBytes.length - offset);
          buffer.set(inputBytes.subarray(offset, offset + count));
          offset += count;
          return count;
        }});
        python.setStdout({ batched: text => output('stdout', text) });
        python.setStderr({ batched: text => output('stderr', text) });
        await python.runPythonAsync(code);
      } else {
        self.input = requestStdin;
        self.prompt = interactive
          ? requestStdin
          : () => lines.shift() ?? null;
        const format = value => {
          if (typeof value === 'string') return value;
          try { return JSON.stringify(value, null, 2) ?? String(value); }
          catch { return String(value); }
        };
        for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
          console[method] = (...values) => output(method === 'error' ? 'stderr' : 'stdout', values.map(format).join(' '));
        }
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        await new AsyncFunction(code)();
      }
      post({ kind: 'done' });
    } catch (error) {
      post({ kind: 'error', text: String(error?.stack || error).slice(0, outputLimit) });
    }
  };
}

function startSandbox(workerSource) {
  addEventListener('message', ({ source, data, ports }) => {
    if (source !== parent || ports.length !== 1) return;
    const [port] = ports;
    try {
      const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = ({ data: message }) => port.postMessage(message);
      worker.onerror = error => port.postMessage({ kind: 'error', text: error.message || 'Browser runtime failed.' });
      port.onmessage = ({ data: msg }) => {
        if (msg === 'stop') worker.terminate();
        else worker.postMessage(msg);
      };
      worker.postMessage(data);
    } catch (error) {
      port.postMessage({ kind: 'error', text: error.message || 'Browser runtime failed.' });
    }
  });
}

// The iframe has an opaque origin. Its worker cannot access RotSac storage or make requests
// to RotSac or Firebase. Python can fetch only the pinned Pyodide distribution.
export function runInBrowser({ language, code, stdin, interactive = false }, onMessage) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  const pyodideUrl = language === 'python' ? PYODIDE : '';
  const csp = `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' ${pyodideUrl}; ` +
    `connect-src ${pyodideUrl || "'none'"}; worker-src blob:; base-uri 'none'; form-action 'none'`;
  const source = JSON.stringify(`(${runInWorker.toString()})();`).replaceAll('<', '\\u003c');
  frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${csp}"><script>(${startSandbox.toString()})(${source});</script>`;

  const channel = new MessageChannel();
  let remaining = OUTPUT_LIMIT;
  channel.port1.onmessage = ({ data }) => {
    if (!data || !['stdout', 'stderr', 'loading', 'done', 'error', 'stdin_request'].includes(data.kind)) return;
    const text = typeof data.text === 'string' ? data.text : '';
    if (data.kind === 'stdout' || data.kind === 'stderr') {
      remaining -= text.length + 1;
      if (remaining < 0) return onMessage({ kind: 'error', text: 'Output exceeded 48,000 characters.' });
    }
    onMessage({ kind: data.kind, text: text.slice(0, OUTPUT_LIMIT) });
  };
  frame.onload = () => frame.contentWindow?.postMessage({ language, code, stdin, pyodideUrl, outputLimit: OUTPUT_LIMIT, interactive }, '*', [channel.port2]);
  document.body.append(frame);

  const timeoutMs = interactive ? 120_000 : (language === 'python' ? 45_000 : 10_000);
  const timer = setTimeout(() => onMessage({ kind: 'error', text: 'Execution timed out.' }), timeoutMs);
  const dispose = () => {
    clearTimeout(timer);
    channel.port1.postMessage('stop');
    channel.port1.close();
    frame.remove();
  };
  dispose.sendStdin = text => {
    try { channel.port1.postMessage({ kind: 'stdin_data', text }); } catch {}
  };
  return dispose;
}
