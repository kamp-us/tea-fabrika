"""Throwaway. Replay possible edits against the archived whole-workflow checker."""
from pathlib import Path
from subprocess import PIPE, run
from tempfile import TemporaryDirectory

fixtures = Path(__file__).resolve().parent / "flows"
rev = "8a6cd7c877adb1577a788a178e5874c2f0140ff5"
with TemporaryDirectory() as tmp:
    archive = run(["git", "archive", rev + ":kalfa/program/prototype/flow-run"],
                  cwd=fixtures.parents[4], check=True, stdout=PIPE)
    run(["tar", "-xC", tmp], check=True, input=archive.stdout)
    folder = Path(tmp) / "calls/ordinary"
    lesson = fixtures.parent / "project/.kalfa/etc/onboarding.fab"
    (folder / lesson.name).write_bytes(lesson.read_bytes())
    for name in ("ready_for_me", "finish_review"):
        file = name + ".fab"
        (folder / file).write_bytes((fixtures / file).read_bytes())
    checks = (folder / "check.ts").read_text() + """
const ready = source("ready_for_me")
const broken = ready.replace("       release merger.ready\\n", "")
const fixed = (text, line) => text.replace("outputs done", "       " + line + "\\noutputs done")
const renamed = broken.replaceAll("merger", "gate")
const show = (label, text) => {
  const r = compile("personal", nested, landArgs, text)
  const expected = {
    missing: ["question-without-answer"], renamed: ["question-without-answer"],
    "wrong copied fix": ["unknown-step","question-without-answer"],
    "no delivery in this file": ["question-without-answer"]
  }
  assert.deepEqual(r.diagnostics.map(d=>d.code), expected[label] ?? [])
  assert.equal(r.questions.length, ["drop wait", "no delivery in this file"].includes(label) ? 1 : 2)
  console.log(label, r.diagnostics.map(d => d.code), "questions", r.questions.length,
    "public inputs", Object.keys(r.visible.inputs))
}
show("original", ready)
show("missing", broken)
show("restore", fixed(broken, "release merger.ready"))
show("another name", fixed(broken, "continue merger.ready"))
show("drop wait", broken.replace("? -> @merger.ready", "@merger.ready"))
show("renamed", renamed)
show("wrong copied fix", fixed(renamed, "release merger.ready"))
show("actual target", fixed(renamed, "release gate.ready"))
show("no delivery in this file", source("finish_review").replace("inputs fix builder.fix", ""))
"""
    checks += """
import { F } from "../../declare.ts"
const practice = "/packs/practice"
const title = { title: F.text }
const lesson = source("onboarding")
const examples = {
  sample_ticket: { folder: practice, name: "sample_ticket", args: {}, inputs: {}, events: { opened: why } },
  practice_change: { folder: practice, name: "practice_change", args: {},
    inputs: { write: title, release: {} }, events: { approved: title, landed: title } }
}
for (const [label, code] of [
  ["lesson", lesson],
  ["no reply", lesson.replace("        release change.release", "")],
  ["automatic", lesson.replace("? -> @change.release", "@change.release").replace("        release change.release","")],
]) {
  const result = compile("onboarding", examples, {}, code)
  const expected = { lesson: [], "no reply": ["question-without-answer"], automatic: ["loop-without-cap"] }
  assert.deepEqual(result.diagnostics.map(d=>d.code), expected[label])
  assert.equal(result.questions.length, label==="automatic" ? 1 : 2)
  console.log(label, result.diagnostics, result.questions.length, Object.keys(result.visible.inputs))
}
"""
    run(["node", "--input-type=module-typescript", "-"], cwd=folder,
        input=checks, check=True, text=True)
