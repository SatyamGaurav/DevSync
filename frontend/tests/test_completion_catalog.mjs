import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const scope = {window: {}};
runInNewContext(readFileSync(new URL('../public/autocomplete.js', import.meta.url), 'utf8'), scope);
const {getCompletions, langForFile} = scope.window.RotSacAutocomplete;

const cases = [
  ['main.c', 'pri', 'printf()'], ['main.cpp', '#inc', '#include'],
  ['main.cpp', 'std::c', 'std::cin'], ['main.py', 'pri', 'print()'],
  ['Main.java', 'System.out.pr', 'System.out.println()'],
  ['app.js', 'console.lo', 'console.log()'], ['main.rs', 'print', 'println!()'],
  ['index.html', 'sec', 'section'], ['main.go', 'fmt.Pr', 'fmt.Println()'],
];
for (const [file, prefix, expected] of cases) {
  test(file + ' completes ' + prefix, () => {
    assert.ok(getCompletions(langForFile(file), prefix, '').some(([word]) => word === expected));
  });
}
test('header completion depends on C or C++ mode', () => {
  assert.equal(getCompletions('cpp', 'iost', '', 'header')[0][0], 'iostream');
  assert.equal(getCompletions('c', 'stdio', '', 'header')[0][0], 'stdio.h');
  assert.equal(getCompletions('c', 'iost', '', 'header').length, 0);
});
