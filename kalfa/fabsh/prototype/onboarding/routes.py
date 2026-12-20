"""Throwaway. Ask the archived flow checker what the two files actually mean."""

from pathlib import Path
from subprocess import PIPE, run
from tempfile import TemporaryDirectory

lessons = Path(__file__).resolve().parent
revision = "8a6cd7c877adb1577a788a178e5874c2f0140ff5"
with TemporaryDirectory(prefix="PROTOTYPE-onboarding-") as tmp:
    archive = run(
        ["git", "archive", revision + ":kalfa/program/prototype/flow-run"],
        cwd=lessons.parents[3],
        check=True,
        stdout=PIPE,
    )
    run(["tar", "-xC", tmp], check=True, input=archive.stdout)
    cwd = Path(tmp) / "calls/ordinary"
    for project in ["project", "second"]:
        (cwd / (project + ".fab")).write_bytes(
            (lessons / project / ".kalfa/etc/onboarding.fab").read_bytes()
        )

    (cwd / "tutor.fab").write_bytes((lessons / "standard/bin/kalfatutor.fab").read_bytes())

    trial = r"""
import {readFileSync} from "node:fs"
import {F} from "../../declare.ts"
import {programs as real} from "../../landing/programs.ts"
import {compileEndings} from "../endings/compile.ts"

const folder = "/bin/samples";
const title = {title:F.text}, why = {why:F.text};
const programs = {
  sample_ticket: {folder, name:"sample_ticket", args:title,
     inputs:{check:title}, events:{opened:why, verified:title, mismatch:why, conflict:why}},
  practice_change: {folder, name:"practice_change", args:title,
     inputs:{write:title, choose:{reviewer:F.text}, release:{}}, events:{approved:title, landed:title}},
};

for(const project of ["project","second","tutor"]) {
  const text=readFileSync(project + ".fab","utf8");
  // Change one exercise declaration for this comparison only. Its event
  // carries a commit of the correct type. No provider actually runs here.
  const both=text.replace("from /bin/samples","from /packs/fabrika use deliver\nfrom /bin/samples")
    .replace("outputs done    { title }","outputs done    { title }\n        other   {}")
    .replace("sample_ticket --title","deliver as merger\nsample_ticket --title")
    + "\n@change: landed -> @merger.ready\n@merger: landed -> other!\n@merger: withdrawn -> other!\n@merger: replaced -> other!\n@merger: failed -> other!\n";
  const commit={...programs.practice_change,events:{approved:title,landed:{...title,head:F.commit}}};
  const sampleOnly={...programs,practice_change:commit};
  for(const [label,body,registry=programs] of [
    ["as written",text],
    ["no release input", text.replace("        release change.release","")],
    ["retry without asking", text.replace("mismatch -> ? ->","mismatch ->")],
    ["skip reading the change", text.replace("@change: landed   -> @ticket.check","@change: landed   -> done!")],
    ["same script with live program listed", both, {...sampleOnly,deliver:real.deliver}],
    ["same script under room limit",both,sampleOnly]
  ]) {
    const result=compileEndings("onboarding",body,registry,{},{});
    console.log(project,label,JSON.stringify(result.diagnostics.map(d=>d.code)),result.questions.length,"question sites");
  }
}
"""
    def show(source):
        run(
            ["node", "--input-type=module-typescript", "-"],
            cwd=cwd,
            input=source,
            check=True,
            text=True,
        )

    # Keep the old reader's failure in the trace. It splits a quoted title.
    print("Archived reader", flush=True)
    show(trial.replace("const result=compileEndings", 'if (label!=="as written") continue; const result=compileEndings'))

    # Adapt just the step's words, only in the extracted copy. Keep the
    # declarations, name lookup, types, loops, questions and endings unchanged.
    parse = Path(tmp) / "parse.ts"
    (Path(tmp) / "reader.mjs").write_bytes((lessons / "reader.mjs").read_bytes())
    old = r"const words = line.split(/\s+/u);"
    adapter = """
  const {nodes,errors} = readFab(line, "script");
  if(errors.length || nodes.length!==1 || nodes[0].kind!=="start") throw new ParseError(line);
  const {program,fields,alias} = nodes[0];
  const words = [program.value, ...fields.flatMap(f=>[f.key.value,f.value.value]),"as",alias.value];
"""
    parse.write_text('import {readFab} from "./reader.mjs";\n' + parse.read_text().replace(old, adapter))
    print("Same checker, reading the step with the new parser", flush=True)
    show(trial)
