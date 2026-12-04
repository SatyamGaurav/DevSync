import assert from 'node:assert/strict';
import {runInCompilerExplorer} from '../src/runner/compilerExplorer.js';

// Opt-in live integration test. Only these fixed fixtures go to Compiler Explorer.
const cases = [
  ['cpp', 'main.cpp', '#include <iostream>\n#include <string>\nint main(){int a,b; std::string s; std::cin>>a>>b; std::getline(std::cin,s); std::cout<<a+b; while(std::getline(std::cin,s)) std::cout<<"|"<<s;}'],
  ['c', 'main.c', '#include <stdio.h>\nint main(){int a,b,c; if(scanf("%d%d",&a,&b)!=2)return 1; getchar(); printf("%d|",a+b); while((c=getchar())!=EOF) putchar(c==10?124:c);}'],
  ['java', 'Main.java', 'import java.util.*; public class Main {public static void main(String[] args){ Scanner s=new Scanner(System.in); System.out.print(s.nextInt()+s.nextInt()); s.nextLine(); while(s.hasNextLine()) System.out.print("|"+s.nextLine());}}'],
  ['rust', 'main.rs', 'use std::io::{self,Read};fn main(){let mut s=String::new();io::stdin().read_to_string(&mut s).unwrap();let mut lines=s.lines();let n:Vec<i32>=lines.next().unwrap().split_whitespace().map(|x|x.parse().unwrap()).collect();print!("{}",n.iter().sum::<i32>());for l in lines{print!("|{}",l);}}'],
];
if (process.env.ROTSAC_TEST_PUBLIC_COMPILER === '1') {
  for (const [language, filename, source] of cases) {
    const run = (code, input) => runInCompilerExplorer(language, filename, code, input, new AbortController().signal);
    const result = await run(source, '10 20\nhello world\n\nlast');
    assert.equal(result.completed, true, JSON.stringify(result));
    assert.equal(result.stdout.trimEnd(), '30|hello world||last');
    const failure = await run('invalid program !', '');
    assert.equal(failure.completed, false);
    assert.ok(failure.compileOutput || failure.stderr);
    console.log('PASS', language, 'multiline input, EOF and compilation failure');
  }
}
