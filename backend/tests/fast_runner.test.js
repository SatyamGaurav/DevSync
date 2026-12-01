'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeCode, executeNative, validateRun } = require('../src/services/runner');

test('fast native runner executes Python code and returns output quickly', async () => {
  const code = 'import sys\nprint("Hello from Python 3!")';
  const start = Date.now();
  const res = await executeCode({ lang: 'python', code, stdin: '' });
  const elapsed = Date.now() - start;

  assert.equal(res.exit_code, 0);
  assert.equal(res.timed_out, false);
  assert.ok(res.stdout.includes('Hello from Python 3!'));
  // Native execution should be under 1500ms even on cold start
  assert.ok(elapsed < 2000, `Execution took ${elapsed}ms`);
});

test('fast native runner handles Python stdin input', async () => {
  const code = 'import sys\nval = input()\nprint(f"Echo: {val}")';
  const res = await executeCode({ lang: 'python', code, stdin: 'RotSacRocks\n' });

  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('Echo: RotSacRocks'));
});

test('fast native runner executes JavaScript via Node.js', async () => {
  const code = 'console.log("JS Fast Runner: " + (2 + 2));';
  const res = await executeCode({ lang: 'javascript', code, stdin: '' });

  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('JS Fast Runner: 4'));
});

test('fast native runner compiles and executes C++ program', async () => {
  const code = `
#include <iostream>
int main() {
    std::cout << "Fast C++ Execution: OK" << std::endl;
    return 0;
}
  `;
  const start = Date.now();
  const res = await executeCode({ lang: 'cpp', code, stdin: '' });
  const elapsed = Date.now() - start;

  assert.equal(res.exit_code, 0);
  assert.ok(res.stdout.includes('Fast C++ Execution: OK'));
  assert.ok(elapsed < 6000, `C++ compilation took ${elapsed}ms`);
});

test('fast native runner reports C++ compilation errors clearly', async () => {
  const invalidCode = `
#include <iostream>
int main() {
    syntax_error_here();
    return 0;
}
  `;
  const res = await executeCode({ lang: 'cpp', code: invalidCode, stdin: '' });

  assert.notEqual(res.exit_code, 0);
  assert.ok(res.stderr.length > 0);
  assert.ok(res.stderr.includes('syntax_error_here') || res.stderr.includes('error'));
});

test('fast native runner executes Go code and returns output quickly', async () => {
  const code = `package main

import "fmt"

func main() {
    fmt.Println("Hello, RotSac Go!")
}
`;
  const start = Date.now();
  const res = await executeCode({ lang: 'go', code, stdin: '' });
  const elapsed = Date.now() - start;

  assert.equal(res.exit_code, 0);
  assert.equal(res.timed_out, false);
  assert.ok(res.stdout.includes('Hello, RotSac Go!'));
  assert.ok(elapsed < 2000, `Go execution took ${elapsed}ms`);
});

test('fast native runner executes Go program with functions and calculations', async () => {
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

test('fast native runner executes Rust code and returns output quickly', async () => {
  const code = `fn main() {
    println!("Hello, RotSac Rust!");
}
`;
  const start = Date.now();
  const res = await executeCode({ lang: 'rust', code, stdin: '' });
  const elapsed = Date.now() - start;

  assert.equal(res.exit_code, 0);
  assert.equal(res.timed_out, false);
  assert.ok(res.stdout.includes('Hello, RotSac Rust!'));
  assert.ok(elapsed < 2000, `Rust execution took ${elapsed}ms`);
});

test('fast native runner executes Rust program with variables and formatting', async () => {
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
