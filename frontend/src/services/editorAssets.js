const scripts = [
  '/vendor/codemirror/lib/codemirror.js',
  '/vendor/codemirror/mode/javascript/javascript.js',
  '/vendor/codemirror/mode/python/python.js',
  '/vendor/codemirror/mode/clike/clike.js',
  '/vendor/codemirror/mode/xml/xml.js',
  '/vendor/codemirror/mode/css/css.js',
  '/vendor/codemirror/mode/htmlmixed/htmlmixed.js',
  '/vendor/codemirror/mode/markdown/markdown.js',
  '/vendor/codemirror/mode/go/go.js',
  '/vendor/codemirror/addon/mode/simple.js',
  '/vendor/codemirror/mode/rust/rust.js',
  '/vendor/codemirror/addon/edit/matchbrackets.js',
  '/vendor/codemirror/addon/edit/closebrackets.js',
  '/autocomplete.js',
];

let loading;
export function loadEditorAssets() {
  // Dynamically inserted scripts with async disabled execute in insertion order.
  loading ??= Promise.all(scripts.map(src => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = false;
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Unable to load editor asset: ' + src));
    document.head.append(script);
  })));
  return loading;
}
