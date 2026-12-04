const COMPILERS = new Map([
  ['c', 'cg141'],
  ['cpp', 'g141'],
  ['java', 'java2100'],
  ['go', 'gl12413'],
  ['rust', 'r1850']
]);

export function usesPublicCompiler(language, isolatedOnly = false) {
  return COMPILERS.has(language) && (isolatedOnly || import.meta.env.PROD || import.meta.env.VITE_LOCAL_CONTAINER_RUNNER !== 'true');
}

function outputLines(lines) {
  return Array.isArray(lines) && lines.length
    ? lines.map(line => line.text).join('\n').slice(0, 48_000) + '\n'
    : '';
}

export async function runInCompilerExplorer(language, name, source, stdin, signal) {
  const compiler = COMPILERS.get(language);
  if (!compiler) throw new Error('No Compiler Explorer runtime for this language.');
  if (stdin.length > 16_000) throw new Error('Program input exceeds 16,000 characters.');
  const body = {
    source,
    allowStoreCodeDebug: false,
    options: {
      filters: { execute: true },
      compilerOptions: { executorRequest: true, filterAnsi: true },
      executeParameters: { stdin }
    }
  };
  if (language === 'java' && name !== 'example.java') {
    const className = /^([A-Za-z_$][\w$]*)\.java$/.exec(name)?.[1];
    if (!className) throw new Error('Use a Java filename matching the main class, such as Main.java.');
    // The provider compiles example.java. Referencing the actual file keeps public class names intact.
    const launcher = className === 'RotSacEntry' ? 'RotSacLauncher' : 'RotSacEntry';
    body.source = `class ${launcher} { public static void main(String[] args) throws Exception { ${className}.main(args); } }`;
    body.files = [{ filename: name, contents: source }];
  }
  const response = await fetch(`https://godbolt.org/api/compiler/${compiler}/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    body: JSON.stringify(body)
  });
  if (response.status === 429) throw new Error('Compiler Explorer is busy. Try again later.');
  if (!response.ok) throw new Error(`Compiler Explorer is unavailable (HTTP ${response.status}).`);
  const data = await response.json();
  const result = data.execResult ?? data;
  if (typeof result.code !== 'number') throw new Error('Compiler Explorer returned no execution result.');
  if (result.timedOut || result.buildResult?.timedOut) throw new Error('Compiler Explorer execution timed out.');
  return {
    stdout: result.didExecute ? outputLines(result.stdout) : '',
    stderr: result.didExecute ? outputLines(result.stderr) : '',
    compileOutput: outputLines(result.buildResult?.stdout) + outputLines(result.buildResult?.stderr) + (result.didExecute ? '' : outputLines(result.stdout) + outputLines(result.stderr)),
    completed: result.didExecute === true && result.code === 0,
    exitCode: result.code,
    didExecute: result.didExecute === true
  };
}
