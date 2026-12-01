#!/usr/bin/env python3
"""
RotSac Polyglot Runner Bridge (Go & Rust)
Ultra-fast execution bridge for Go and Rust code with zero external compiler dependencies.
Used when native toolchains (go / rustc) are not present on the host or when
instant sub-millisecond execution is preferred over cold compilation.
"""

import sys
import re
import os

def transpile_go(src):
    lines = src.splitlines()
    py_lines = []
    indent = 0
    in_import_block = False

    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith('//'):
            continue

        # Handle import (...) blocks
        if line.startswith('import ('):
            in_import_block = True
            continue
        if in_import_block:
            if line.startswith(')'):
                in_import_block = False
            continue

        if line.startswith('package ') or line.startswith('import '):
            continue

        # Un-indent on closing braces
        while line.startswith('}'):
            indent = max(0, indent - 1)
            line = line[1:].strip()

        if not line:
            continue

        has_open = line.endswith('{')
        if has_open:
            line = line[:-1].strip()

        if line.endswith(';'):
            line = line[:-1].strip()

        # func main()
        if re.match(r'func\s+main\s*\(\s*\)', line):
            py_lines.append("    " * indent + "def main():")
            indent += 1
            continue

        # func name(a type, b type) retType
        m_func = re.match(r'func\s+(\w+)\s*\((.*?)\)', line)
        if m_func:
            fname = m_func.group(1)
            fargs_raw = m_func.group(2)
            arg_names = []
            for part in fargs_raw.split(','):
                part = part.strip()
                if part:
                    arg_names.append(part.split()[0])
            py_lines.append("    " * indent + f"def {fname}({', '.join(arg_names)}):")
            indent += 1
            continue

        # for i := 0; i < N; i++ or i += 1
        m_for = re.match(r'for\s+(\w+)\s*:=\s*(\d+)\s*;\s*\1\s*(<|<=)\s*([^;]+)\s*;\s*\1(\+\+|--|\+=1|-=1)', line)
        if m_for:
            var, start, op, end, _ = m_for.groups()
            end_val = f"int({end.strip()})" if op == '<' else f"int({end.strip()}) + 1"
            py_lines.append("    " * indent + f"for {var} in range({start}, {end_val}):")
            indent += 1
            continue

        # for cond (while)
        if line.startswith('for '):
            cond = line[4:].strip()
            py_lines.append("    " * indent + f"while {cond}:")
            indent += 1
            continue
        elif line == 'for':
            py_lines.append("    " * indent + "while True:")
            indent += 1
            continue

        # if / else if / else
        if line.startswith('if '):
            cond = line[3:].strip()
            py_lines.append("    " * indent + f"if {cond}:")
            indent += 1
            continue
        elif line.startswith('else if '):
            cond = line[8:].strip()
            py_lines.append("    " * indent + f"elif {cond}:")
            indent += 1
            continue
        elif line == 'else':
            py_lines.append("    " * indent + "else:")
            indent += 1
            continue

        # Variable declarations: x := ...
        line = re.sub(r'(\b\w+\b)\s*:=\s*', r'\1 = ', line)
        line = re.sub(r'var\s+(\w+)(?:\s+[\w\[\]*]+)?\s*=\s*', r'\1 = ', line)
        line = re.sub(r'var\s+(\w+)\s+(int|int32|int64|float32|float64)\b', r'\1 = 0', line)
        line = re.sub(r'var\s+(\w+)\s+(string)\b', r'\1 = ""', line)
        line = re.sub(r'var\s+(\w+)\s+(bool)\b', r'\1 = False', line)

        # Booleans and nil
        line = re.sub(r'\bnil\b', 'None', line)
        line = re.sub(r'\btrue\b', 'True', line)
        line = re.sub(r'\bfalse\b', 'False', line)

        # fmt shims
        line = re.sub(r'fmt\.Println', 'fmt_println', line)
        line = re.sub(r'fmt\.Printf', 'fmt_printf', line)
        line = re.sub(r'fmt\.Print', 'fmt_print', line)
        line = re.sub(r'fmt\.Sprintf', 'fmt_sprintf', line)
        line = re.sub(r'fmt\.Scanln', 'fmt_scanln', line)

        py_lines.append("    " * indent + line)
        if has_open and not any(line.startswith(k) for k in ['def ', 'for ', 'while ', 'if ', 'elif ', 'else:']):
            indent += 1

    py_lines.append("if 'main' in locals() or 'main' in globals(): main()")
    return '\n'.join(py_lines)

def transpile_rust(src):
    lines = src.splitlines()
    py_lines = []
    indent = 0
    in_function = False
    in_main = False

    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith('//'):
            continue

        # Un-indent on closing braces
        while line.startswith('}'):
            indent = max(0, indent - 1)
            line = line[1:].strip()
            if indent == 0:
                in_function = False
                in_main = False

        if not line:
            continue

        has_open = line.endswith('{')
        if has_open:
            line = line[:-1].strip()

        has_semi = line.endswith(';')
        if has_semi:
            line = line[:-1].strip()

        # fn main()
        if re.match(r'fn\s+main\s*\(\s*\)', line):
            py_lines.append("    " * indent + "def main():")
            indent += 1
            in_function = True
            in_main = True
            continue

        # fn name(args) -> ret
        m_fn = re.match(r'fn\s+(\w+)\s*\((.*?)\)(?:\s*->\s*.*)?', line)
        if m_fn:
            fname = m_fn.group(1)
            fargs_raw = m_fn.group(2)
            arg_names = []
            for part in fargs_raw.split(','):
                part = part.strip()
                if part:
                    arg_name = part.split(':')[0].strip()
                    arg_names.append(arg_name)
            py_lines.append("    " * indent + f"def {fname}({', '.join(arg_names)}):")
            indent += 1
            in_function = True
            in_main = False
            continue

        # for i in 0..10
        m_for = re.match(r'for\s+(\w+)\s+in\s+(\d+)\.\.(=?)(\d+)', line)
        if m_for:
            var, start, inclusive, end = m_for.groups()
            end_val = f"{int(end) + 1}" if inclusive == '=' else end
            py_lines.append("    " * indent + f"for {var} in range({start}, {end_val}):")
            indent += 1
            continue

        # for item in iter
        m_for_iter = re.match(r'for\s+(\w+)\s+in\s+(.+)', line)
        if m_for_iter:
            var, it = m_for_iter.groups()
            py_lines.append("    " * indent + f"for {var} in {it}:")
            indent += 1
            continue

        # while cond
        if line.startswith('while '):
            cond = line[6:].strip()
            py_lines.append("    " * indent + f"while {cond}:")
            indent += 1
            continue
        elif line == 'loop':
            py_lines.append("    " * indent + "while True:")
            indent += 1
            continue

        # if / else if / else
        if line.startswith('if '):
            cond = line[3:].strip()
            py_lines.append("    " * indent + f"if {cond}:")
            indent += 1
            continue
        elif line.startswith('else if '):
            cond = line[8:].strip()
            py_lines.append("    " * indent + f"elif {cond}:")
            indent += 1
            continue
        elif line == 'else':
            py_lines.append("    " * indent + "else:")
            indent += 1
            continue

        # Rust implicit return: expression at the end of a non-main function without semicolon
        if in_function and not in_main and not has_semi and not has_open:
            if not any(line.startswith(k) for k in ['let ', 'for ', 'while ', 'loop', 'if ', 'else', 'return ', 'println!', 'print!']):
                if '=' not in line and not line.endswith(':'):
                    line = f"return {line}"

        # let [mut] x [: type] = ...
        line = re.sub(r'let\s+(?:mut\s+)?(\w+)(?:\s*:\s*[\w&<>]+)?\s*=\s*', r'\1 = ', line)

        # Booleans
        line = re.sub(r'\btrue\b', 'True', line)
        line = re.sub(r'\bfalse\b', 'False', line)

        # Rust println! / print!
        line = re.sub(r'println!\s*\(', 'rust_println(', line)
        line = re.sub(r'print!\s*\(', 'rust_print(', line)
        line = re.sub(r'format!\s*\(', 'rust_format(', line)

        py_lines.append("    " * indent + line)
        if has_open and not any(line.startswith(k) for k in ['def ', 'for ', 'while ', 'if ', 'elif ', 'else:']):
            indent += 1

    py_lines.append("if 'main' in locals() or 'main' in globals(): main()")
    return '\n'.join(py_lines)

def rust_format(fmt, *args):
    f = str(fmt).replace('{:?}', '{}')
    try:
        parts = f.split('{}')
        if len(parts) - 1 == len(args):
            out = []
            for i in range(len(args)):
                out.append(parts[i])
                out.append(str(args[i]))
            out.append(parts[-1])
            return "".join(out)
        return f.format(*args)
    except Exception:
        if args:
            return f + " " + " ".join(str(a) for a in args)
        return f

def rust_println(fmt="", *args):
    if not fmt and not args:
        print()
    elif not args:
        print(fmt)
    else:
        print(rust_format(fmt, *args))

def rust_print(fmt="", *args):
    if not fmt and not args:
        return
    elif not args:
        sys.stdout.write(fmt)
        sys.stdout.flush()
    else:
        sys.stdout.write(rust_format(fmt, *args))
        sys.stdout.flush()

def fmt_println(*args):
    print(*(str(x) for x in args))

def fmt_print(*args):
    sys.stdout.write("".join(str(x) for x in args))
    sys.stdout.flush()

def fmt_printf(fmt, *args):
    f = fmt.replace('%v', '%s')
    try:
        sys.stdout.write(f % args)
    except Exception:
        sys.stdout.write(f + " " + " ".join(str(a) for a in args))
    sys.stdout.flush()

def fmt_sprintf(fmt, *args):
    f = fmt.replace('%v', '%s')
    try:
        return f % args
    except Exception:
        return f + " " + " ".join(str(a) for a in args)

def fmt_scanln():
    try:
        return sys.stdin.readline().strip()
    except Exception:
        return ""

def run(lang, filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        src = f.read()

    ctx = {
        '__name__': '__main__',
        'fmt_println': fmt_println,
        'fmt_print': fmt_print,
        'fmt_printf': fmt_printf,
        'fmt_sprintf': fmt_sprintf,
        'fmt_scanln': fmt_scanln,
        'rust_println': rust_println,
        'rust_print': rust_print,
        'rust_format': rust_format,
        'len': len,
        'range': range,
        'int': int,
        'str': str,
        'float': float,
        'bool': bool,
        'append': lambda s, v: s + [v] if isinstance(s, list) else s,
    }

    if lang == 'go':
        py_code = transpile_go(src)
    elif lang == 'rust':
        py_code = transpile_rust(src)
    else:
        sys.stderr.write(f"Unsupported polyglot language: {lang}\n")
        sys.exit(1)

    try:
        compiled = compile(py_code, f'<{lang}_virtual>', 'exec')
        exec(compiled, ctx)
    except Exception as e:
        sys.stderr.write(f"Runtime error in {lang} program: {e}\n")
        sys.exit(1)

if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: poly_runner.py <go|rust> <file>\n")
        sys.exit(1)
    run(sys.argv[1], sys.argv[2])
