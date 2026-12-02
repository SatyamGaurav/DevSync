const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';
const OUTPUT_LIMIT = 48_000;

function runInWorker() {
  self.onmessage = async ({ data: { language, code, stdin, pyodideUrl, outputLimit } }) => {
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
    try {
      if (language === 'python') {
        post({ kind: 'loading' });
        importScripts(pyodideUrl + 'pyodide.js');
        const python = await loadPyodide({ indexURL: pyodideUrl });
        python.setStdin({ stdin: () => lines.shift() ?? null });
        python.setStdout({ batched: text => output('stdout', text) });
        python.setStderr({ batched: text => output('stderr', text) });
        await python.runPythonAsync(code);
      } else {
        self.prompt = () => lines.shift() ?? null;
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
      port.onmessage = () => worker.terminate();
      worker.postMessage(data);
    } catch (error) {
      port.postMessage({ kind: 'error', text: error.message || 'Browser runtime failed.' });
    }
  });
}

// The iframe has an opaque origin. Its worker cannot access RotSac storage or make requests
// to RotSac or Firebase. Python can fetch only the pinned Pyodide distribution.
export function runInBrowser({ language, code, stdin }, onMessage) {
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
    if (!data || !['stdout', 'stderr', 'loading', 'done', 'error'].includes(data.kind)) return;
    const text = typeof data.text === 'string' ? data.text : '';
    if (data.kind === 'stdout' || data.kind === 'stderr') {
      remaining -= text.length + 1;
      if (remaining < 0) return onMessage({ kind: 'error', text: 'Output exceeded 48,000 characters.' });
    }
    onMessage({ kind: data.kind, text: text.slice(0, OUTPUT_LIMIT) });
  };
  frame.onload = () => frame.contentWindow?.postMessage({ language, code, stdin, pyodideUrl, outputLimit: OUTPUT_LIMIT }, '*', [channel.port2]);
  document.body.append(frame);

  const timer = setTimeout(() => onMessage({ kind: 'error', text: 'Execution timed out.' }), language === 'python' ? 45_000 : 10_000);
  return () => {
    clearTimeout(timer);
    channel.port1.postMessage('stop');
    channel.port1.close();
    frame.remove();
  };
}
