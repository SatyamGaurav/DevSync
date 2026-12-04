'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {executeCode} = require('../src/services/runner');

const cases = {
  python: ['import sys\nprint("Hello")\nfor line in sys.stdin: print(line.rstrip("\\n"))', 'raise Exception("runtime")', 'while True: pass'],
  javascript: ['console.log("Hello"); process.stdin.pipe(process.stdout)', 'throw Error("runtime")', 'while(true){}'],
  c: ['#include <stdio.h>\nint main(){int c;puts("Hello");while((c=getchar())!=EOF)putchar(c);}', 'int main(){return 3;}', 'int main(){for(;;){}}'],
  cpp: ['#include <iostream>\nint main(){std::cout<<"Hello\\n";char c;while(std::cin.get(c))std::cout.put(c);}', 'int main(){return 3;}', 'int main(){for(;;){}}'],
  java: ['import java.io.*; public class Main{public static void main(String[]a)throws Exception{System.out.println("Hello");System.in.transferTo(System.out);}}','public class Main{public static void main(String[]a){System.exit(3);}}','public class Main{public static void main(String[]a){while(true){}}}'],
  rust: ['use std::io::{self,Read};fn main(){println!("Hello");let mut s=String::new();io::stdin().read_to_string(&mut s).unwrap();print!("{}",s);}', 'fn main(){panic!("runtime");}', 'fn main(){loop{}}'],
};

for (const [lang, [echo, fail, loop]] of Object.entries(cases)) {
  test(lang + ' runs with multiline and empty stdin, reports errors and obeys its timeout', async () => {
    for (const stdin of ['', '10 20\nhello world\n\n']) {
      const result = await executeCode({lang, code:echo, stdin});
      assert.equal(result.exit_code, 0, JSON.stringify(result));
      assert.equal(result.stdout, 'Hello\n' + stdin);
    }
    const error = await executeCode({lang, code:fail});
    assert.notEqual(error.exit_code, 0);
    assert.equal(error.timed_out, false);
    if (['c','cpp','java','rust'].includes(lang)) {
      const invalid = await executeCode({lang, code:'invalid program !'});
      assert.notEqual(invalid.exit_code, 0);
      assert.ok(invalid.compile_output);
      assert.equal(invalid.stderr, '');
    }
    const timeout = await executeCode({lang, code:loop});
    assert.equal(timeout.timed_out, true);
    assert.equal(timeout.exit_code, 124);
  });
}
test('stop aborts an isolated Node process', async () => {
  const controller = new AbortController();
  const run = executeCode({lang:'javascript', code:'while(true){}'}, {signal:controller.signal});
  setTimeout(() => controller.abort(), 500);
  const result = await run;
  assert.notEqual(result.exit_code, 0);
});
