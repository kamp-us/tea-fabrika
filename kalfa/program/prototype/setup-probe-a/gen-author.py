"""Writes one author file per form from the same bodies, so only the shape differs. Run once; the output is committed."""
import re, pathlib
here = pathlib.Path(__file__).parent / "author"
today = (here / "today.ts").read_text()
def between(a, b=None):
    s = today.split(a, 1)[1]
    return s.split(b, 1)[0] if b else s
ci = between("// --- ci\n", "// --- read_ticket\n")
rt = between("// --- read_ticket\n", "// --- changerequest\n")
cr = between("// --- changerequest\n")
helpers = {"ci": ci.split("export const ci")[0], "rt": "const host = yield* rt.ReadTicket;\n", "cr": cr.split("export const changerequest")[0]}
def record(src):
    body = src.split("Program.implement(", 1)[1].split(", {", 1)[1]
    return "{" + body.rsplit("});", 1)[0] + "}"
recs = {"ci": record(ci), "rt": record(rt).replace("        const host = yield* rt.ReadTicket;\n", ""), "cr": record(cr)}
uses = {"ci": "report", "rt": "host", "cr": "run, ask"}
names = {
  "ci": '{ inputs: ["observe", "check", "@checked", "@observed"] }',
  "rt": '{ inputs: ["@wake"], rest: ["outputs"] }',
  "cr": '{ inputs: ["propose", "push", "@published", "@wake"], rest: ["outputs"] }',
}
D = {"ci": ("Ci", "ci"), "rt": ("ReadTicket", "read_ticket"), "cr": ("ChangeRequest", "changerequest")}
raw = {"ci": "c.declaration", "rt": "rt.declaration", "cr": "cr.declaration"}
def setup(k, ret): return "Program.gen(function* () {\n" + helpers[k] + "return " + ret + ";\n})"
def given(k):
    r = recs[k]
    u = "{ " + uses[k] + " }"
    if k == "ci":
        return (r.replace('"@checked": report', '"@checked": (answer, _given, { report }) => report(answer)')
                 .replace('"@observed": report', '"@observed": (answer, _given, { report }) => report(answer)'))
    if k == "rt": return r.replace("(_, { args }) =>", "(_, { args }, { host }) =>")
    return (r.replace("(data, { args }) => ask", "(data, { args }, { ask }) => ask")
             .replace("({ result }, { args }) =>", "({ result }, { args }, { run }) =>")
             .replace("(_empty, { args }) =>", "(_empty, { args }, { run }) =>"))
def each(k):
    r = recs[k]
    if k == "ci":
        return (r.replace("observe: (", "observe: () => (").replace(" check: (", " check: () => (")
                 .replace('"@checked": report', '"@checked": ({ report }) => report')
                 .replace('"@observed": report', '"@observed": ({ report }) => report'))
    if k == "rt": return r.replace('"@wake": (', '"@wake": ({ host }) => (').replace("outputs: ()", "outputs: () => ()")
    return (r.replace("propose: (", "propose: ({ ask }) => (").replace("push: (", "push: ({ ask }) => (")
             .replace('"@published": (', '"@published": ({ run }) => (').replace('"@wake": (', '"@wake": ({ run }) => (')
             .replace("outputs: ()", "outputs: () => ()"))
def yielded(k):
    r = recs[k]
    if k == "ci":
        a = '(answer) =>\n Program.gen(function* () {\n yield* (yield* ciPrivate).report(answer);\n })'
        return r.replace('"@checked": report', '"@checked": ' + a).replace('"@observed": report', '"@observed": ' + a)
    if k == "rt": return r.replace("const { id, metadata } = yield* Program.Step;", "const { id, metadata } = yield* Program.Step;\nconst { host } = yield* rtPrivate;")
    r = r.replace("=> ask(args, { _tag: \"propose\", data })", "=> Program.gen(function* () {\n yield* (yield* crPrivate).ask(args, { _tag: \"propose\", data });\n })")
    r = r.replace("=> ask(args, { _tag: \"push\", data })", "=> Program.gen(function* () {\n yield* (yield* crPrivate).ask(args, { _tag: \"push\", data });\n })")
    r = r.replace("yield* run(args", "yield* (yield* crPrivate).run(args")
    return r.replace("=> run(args, { _tag: \"Woken\" })", "=> Program.gen(function* () {\n yield* (yield* crPrivate).run(args, { _tag: \"Woken\" });\n })")
forms = {
  "of": ("implementOf", True, lambda k: f"implementOf({D[k][0]}, {setup(k, D[k][0] + '.of(' + recs[k] + ')')})"),
  "names": ("implementNames", True, lambda k: f"implementNames({D[k][0]}, {names[k]}, {setup(k, D[k][0] + '.of(' + recs[k] + ')')})"),
  "table": ("implementTable", True, lambda k: f"implementTable({D[k][0]}, {setup(k, '{ ' + uses[k] + ' }')}, ({{ {uses[k]} }}) => {D[k][0]}.of({recs[k]}))"),
  "given": ("implementGiven", False, lambda k: f"implementGiven({raw[k]}, {setup(k, '{ ' + uses[k] + ' }')}, {given(k)})"),
  "each": ("implementEach", False, lambda k: f"implementEach({raw[k]}, {setup(k, '{ ' + uses[k] + ' }')}, {each(k)})"),
  "yield": ("privately", False, lambda k: f"Program.implement({raw[k]}, {yielded(k)})"),
}
apart = here / "apart"
apart.mkdir(exist_ok=True)
for form, (fn, named, make) in forms.items():
    for split in (False, True):
        up = "../" if split else ""
        head = f'import {{ Program }} from "@kalfa/program";\n\nimport {{ {fn} }} from "{up}../lib.ts";\n'
        imp = "ci as c, cr, Event, ended, Found, Kept, latest, look, Observation, type Ports, type Report, rt, Saved, ToldTo"
        if named: imp = "ChangeRequest, Ci, ReadTicket, " + imp
        out = head + f'import {{ {imp} }} from "{up}./shared.ts";\n'.replace(".././", "../")
        for k in ("ci", "rt", "cr"):
            out += f"\n// --- {D[k][1]}\n"
            inner = setup(k, D[k][0] + ".of(" + recs[k] + ")" if form in ("of", "names") else "{ " + uses[k] + " }")
            code = f"const {k}Private = privately({inner});\n" if form == "yield" else ""
            code += f"export const {D[k][1]} = {make(k)};\n"
            if split:
                assert inner in code
                code = f"const {k}Setup = {inner};\n" + code.replace(inner, k + "Setup")
            out += code
        ((apart if split else here) / f"{form}.ts").write_text(out)
