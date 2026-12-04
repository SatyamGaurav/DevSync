'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeCode } = require('../src/services/runner');

test('isolated Docker runner executes Python code and returns output quickly', async () => {
  const code = 'import sys\nprint("Hello from Python 3!")';
  const res = await executeCode({ lang: 'python', code, stdin: '' });

  assert.equal(res.exit_code, 0);
  assert.equal(res.timed_out, false);
  assert.ok(res.stdout.includes('Hello from Python 3!'));
});

test('isolated Docker runner handles Python stdin input', async () => {
  const code = 'import sys\nval = input()\nprint(f"Echo: {val}")';
  const res = await executeCode({ lang: 'python', code, stdin: 'RotSacRocks\n' });

  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('Echo: RotSacRocks'));
});

test('isolated Docker runner executes JavaScript via Node.js', async () => {
  const code = 'console.log("JS Fast Runner: " + (2 + 2));';
  const res = await executeCode({ lang: 'javascript', code, stdin: '' });

  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('JS Fast Runner: 4'));
});

test('isolated Docker runner compiles and executes C++ program', async () => {
  const code = `
#include <iostream>
int main() {
    std::cout << "Fast C++ Execution: OK" << std::endl;
    return 0;
}
  `;
  const res = await executeCode({ lang: 'cpp', code, stdin: '' });

  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('Fast C++ Execution: OK'));
});

test('isolated Docker runner reports C++ compilation errors clearly', async () => {
  const invalidCode = `
#include <iostream>
int main() {
    syntax_error_here();
    return 0;
}
  `;
  const res = await executeCode({ lang: 'cpp', code: invalidCode, stdin: '' });

  assert.notEqual(res.exit_code, 0);
  assert.match(res.compile_output, /syntax_error_here|error/);
});

test('isolated Docker runner executes Go code and returns output quickly', async () => {
  const code = `package main

import "fmt"

func main() {
    fmt.Println("Hello, RotSac Go!")
}
`;
  const res = await executeCode({ lang: 'go', code, stdin: '' });

  assert.equal(res.exit_code, 0);
  assert.equal(res.timed_out, false);
  assert.ok(res.stdout.includes('Hello, RotSac Go!'));
});

test('isolated Docker runner executes Go program with functions and calculations', async () => {
  const code = `package main

import "fmt"

func calc(a int, b int) int {
    return a + b
}

func main() {
    sum := calc(100, 25)
    fmt.Printf("Calculation: %d\\n", sum)
}
`;
  const res = await executeCode({ lang: 'go', code, stdin: '' });
  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('Calculation: 125'));
});

test('isolated Docker runner executes Rust code and returns output quickly', async () => {
  const code = `fn main() {
    println!("Hello, RotSac Rust!");
}
`;
  const res = await executeCode({ lang: 'rust', code, stdin: '' });

  assert.equal(res.exit_code, 0);
  assert.equal(res.timed_out, false);
  assert.ok(res.stdout.includes('Hello, RotSac Rust!'));
});

test('isolated Docker runner executes Rust program with variables and formatting', async () => {
  const code = `fn main() {
    let mut count = 5;
    count += 3;
    println!("Count is: {}", count);
}
`;
  const res = await executeCode({ lang: 'rust', code, stdin: '' });
  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('Count is: 8'));
});

test('isolated Node preserves stdin through EOF', async () => {
  const code = "process.stdin.on('data', chunk => process.stdout.write(chunk))";
  for (const stdin of ['', '10 20\n\nlast', 'é\n']) {
    const result = await executeCode({lang: 'javascript', code, stdin});
    assert.equal(result.exit_code, 0);
    assert.equal(result.stdout, stdin);
  }
});

test('validProjectId accepts alphanumeric, underscores, and dashes', () => {
  const { validProjectId } = require('../src/services/invitations');
  assert.ok(validProjectId('projectID123456'));
  assert.ok(validProjectId('starter_cpp_01'));
  assert.ok(validProjectId('demo-123456'));
  assert.ok(validProjectId('proj_abcdef12'));
  assert.ok(validProjectId('rotsac-default'));
  assert.ok(!validProjectId(''));
  assert.ok(!validProjectId('ab'));
  assert.ok(!validProjectId('bad/path'));
});
