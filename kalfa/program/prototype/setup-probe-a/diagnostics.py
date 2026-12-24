"""Compiles one small wrong program per case and form, and keeps the first error of each. Run from anywhere: python3 diagnostics.py"""
import json, pathlib, re, shutil, subprocess, time
here = pathlib.Path(__file__).parent
out = here / "refused"
shutil.rmtree(out, ignore_errors=True); out.mkdir()
head = '''import { Program } from "@kalfa/program";
import { Effect } from "effect";
import { implementEach, implementGiven, implementNames, implementOf, implementTable, privately } from "../lib.ts";
import { Box, Cousin, cousin, Hidden, Pair, pair, Twin, twin } from "../small.ts";
declare const flag: boolean;
const typo = "secnd";
declare const text: string;
void [implementEach, implementGiven, implementNames, implementOf, implementTable, privately, Cousin, cousin, Hidden, Pair, pair, Twin, twin, typo, text, flag, Box, Program];
'''
hidden = "() => Effect.flatMap(Hidden, (one) => one.go())"
def body(extra=""): return "Program.gen(function* () {" + extra + "\n  const { call } = yield* Box;\n  const share = () => Effect.asVoid(call({}));\n  return "
H = {"today": "share", "of": "share", "names": "share", "table": "share", "given": "(_data, _given, { share }) => share()",
     "each": "({ share }) => share", "yield": "() => Effect.flatMap(mine, ({ share }) => share())"}
def rec(form, items):
    h = H[form]
    return "{ " + ", ".join(i.replace("$H", h).replace("$X", ("() => " if form == "each" else "") + hidden) for i in items) + " }"
def write(form, items, second=None, D="Pair", extra=""):
    d = D.lower()
    r = rec(form, items); inputs = r if second is None else f"flag ? {r} : {rec(form, second)}"
    of = f"{D}.of({{ inputs: {r} }})" if second is None else f"flag ? {D}.of({{ inputs: {r} }}) : {D}.of({{ inputs: {rec(form, second)} }})"
    if form == "today": return f"const share = () => Effect.flatMap(Box, ({{ call }}) => Effect.asVoid(call({{}})));\nconst implementation = Program.implement({d}, {{\n  inputs: {inputs},\n}});\nProgram.bind({{ declaration: pair, implementation }});\n"
    if form == "of": s = f"implementOf(Pair, {body(extra)}{of};\n}}))"
    if form == "names": s = f'implementNames(Pair, {{ inputs: ["first", "second"] }}, {body(extra)}{of};\n}}))'
    if form == "table": s = f"implementTable(Pair, {body(extra)}{{ share }};\n}}), ({{ share }}) =>\n  {of})"
    if form == "given": s = f"implementGiven({d}, {body(extra)}{{ share }};\n}}), {{\n  inputs: {inputs},\n}})"
    if form == "each": s = f"implementEach({d}, {body(extra)}{{ share }};\n}}), {{\n  inputs: {inputs},\n}})"
    if form == "yield": s = f"(() => {{\nconst mine = privately({body(extra)}{{ share }};\n}}));\nreturn Program.implement({d}, {{\n  inputs: {inputs},\n}});\n}})()"
    return f"const implementation = {s};\nProgram.bind({{ declaration: pair, implementation }});\n"
good = ["first: $H", "second: $H"]
cases = {
  "V good": (good,), "V good, two paths": (good, ["second: $H", "first: $H"]),
  "V good, spread and computed": (["...{ first: $H }", '["second" as const]: $H'],),
  "N1 missing": (["first: $H"],), "N2 one too many": (good + ["extra: $H"],), "N3 not a function": (["first: $H", "second: 42"],),
  "N4 second path misses one": (good, ["first: $H"]),
  "N5 computed name, wrong": (["first: $H", "[typo]: $H"],), "N5 computed name, any text": (["first: $H", "[text]: $H"],),
  "N6 another name, same fields": (good, None, "Cousin"), "N6 a twin": (good, None, "Twin"),
  "N7 in a handler": (["first: $H", "second: $X"],), "N7 in setup": (good, None, "Pair", "\n  yield* Hidden;"),
}
forms = list(H)
names = {}
for form in forms:
    for i, (case, spec) in enumerate(cases.items()):
        if form == "today" and case == "N7 in setup": continue
        f = out / f"{form}.{i}.ts"; names[f.name] = (case, form); f.write_text(head + write(form, *spec))
(out / "tsconfig.json").write_text('{ "extends": "../tsconfig.json", "include": ["*.ts"] }\n')
start = time.time()
run = subprocess.run(["pnpm", "exec", "tsc", "--noEmit", "-p", str(out)], cwd=here.parent.parent, capture_output=True, text=True).stdout
took = time.time() - start
found = {}
for block in re.split(r"\n(?=\S+\.ts\(\d+,\d+\): )", run):
    m = re.match(r"\S*?refused/([\w.]+)\((\d+),(\d+)\): (?:error|warning) (TS\d+): (.*)", block, re.S)
    if m and "effect(" not in m[5]: found.setdefault(m[1], []).append((int(m[2]), int(m[3]), m[4], m[5].strip()))
result = {}
for file, (case, form) in names.items():
    first = sorted(found.get(file, []))[:1]
    if first:
        line, col, code, text = first[0]
        src = (out / file).read_text().split("\n")[line - 1].strip()
        result.setdefault(case, {})[form] = {"errors": len(found[file]), "code": code, "at": src[col - 1 - (len((out / file).read_text().split("\n")[line - 1]) - len((out / file).read_text().split("\n")[line - 1].lstrip())):][:60], "lines": text.count("\n") + 1, "characters": len(text), "text": text}
    else: result.setdefault(case, {})[form] = "compiles"
(here / "diagnostics.json").write_text(json.dumps(result, indent=1) + "\n")
print(f"{len(names)} files, {took:.1f} s")
for case, row in result.items():
    print("##", case)
    for form, r in row.items(): print(f"  {form:6}", r if isinstance(r, str) else f"{r['code']} at `{r['at']}` {r['lines']} lines, {r['characters']} chars")
shutil.rmtree(out)
