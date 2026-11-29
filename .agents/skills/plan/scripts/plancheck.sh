#!/bin/sh
# plancheck.sh [--draft|--approved] <plan.md>: list exam paths and check the laws and files tables.
# The listing is a total scan that reads no Markdown: the whole file, fences, link titles and
# comments included, is split into words on every character outside `A-Z a-z 0-9 . _ / -`, and each
# word the exam list matches, as it stands or with its leading dots removed, is listed. Draft and
# approved modes also require each listed path in a files table. A files table is one whose first
# header starts with "file" or "path". Exits 1 when an exam path is named and no files table row holds it.
# A laws table (a "plant" column) is checked for its generator grammar: fixed inputs need one of the
# four labels in five-steps-for-every-check.md, and a `[secrets]` law needs generated inputs. Paths
# are read as the repo reads them: `./package.json` is `package.json`.
# A plan also gets `advice:` lines, which never change the exit: a type or lint law with an fc.
# generator, a test law with an fc. generator and no run count, and a Validation section that tells
# a boxed step to run `--changed` or a typecheck. Draft mode also refuses a class id, a letter like
# `(k)` under a `## Generators` section, that no laws row's Plant cell names. Draft and approved
# modes also fail each line holding an em dash or a home folder path, by the repo's two text rules
# (oxlint-plugins/tracked-text.ts).
set -eu
draft=0
case ${1:-} in --draft) draft=1; shift;; --approved) draft=approved; shift;; esac
[ "$#" = 1 ] || { echo "usage: plancheck.sh [--draft|--approved] <plan.md>" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd -P)
plan=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
# A quest runs this script from a pin: a copy of `.agents/` at one commit, which is no git checkout
# (ticket 835). The plan is checked against the repo, so from a pin the repo is MAIN, the main
# checkout the pinned process was started with.
root="$here/../../../.."
if ! git -C "$root" rev-parse --show-toplevel >/dev/null 2>&1; then
    root=${MAIN:-}
    [ -n "$root" ] || { echo "plancheck: this script is outside a git checkout and MAIN is not set" >&2; exit 1; }
fi
cd "$root"
python3 - "$plan" "$here/../../step-commit/scripts/exam.py" "$draft" <<'PY'
import json, os, re, subprocess, sys
plan, exam, draft = sys.argv[1:]
def norm(w):
    while w.startswith("./"): w = w[2:]
    return w
def hits(words):
    words = sorted(set(norm(w) for w in words if norm(w)))
    if not words: return {}
    out = subprocess.run([sys.executable, exam, "exam-paths.json", *words], capture_output=True, text=True).stdout
    return dict(l.split("\t", 1) for l in out.splitlines())
def plain(text):
    text = text.strip()
    while True:
        marker = next((m for m in ("`", "**", "__", "*", "_")
                       if text.startswith(m) and text.endswith(m) and len(text) >= 2 * len(m)), None)
        if marker is None: return text
        text = text[len(marker):-len(marker)].strip()
def bare(word):
    # Strip the punctuation around a word, as a plan writer types it: `x`, [x], (x), "x", 'x', x, x; x: x.
    while True:
        out = plain(word).lstrip("`[(\"'").rstrip("`])\"',;:.")
        if out == word: return out
        word = out
HOME = {"repository", "repo", "root", "project", "workspace", "monorepo", "top-level"}
def tokens(text):
    # The words of a piece of plan text, each stripped of the punctuation around it. A Markdown link
    # [text](target) gives its text's words and its target as words of their own.
    text = re.sub(r"\[([^\]]*)\]\(([^)\s]*)\)", r" \1 \2 ", text)
    return [bare(w) for w in re.split(r"[\s,;]+|<br\s*/?>", text) if bare(w)]
def paths(text):
    # Every word in a path cell is a candidate path; hits() keeps the exam paths, whatever words
    # surround them. A cell that names another package with a possessive ("Counter's package.json")
    # holds that package's files, so only its qualified paths (with a "/") are candidates. A
    # possessive of a word meaning this repository ("the repo's package.json"), in any letter case,
    # names no other package and keeps every word.
    words = tokens(text)
    owners = [m[1].lower() for m in (re.fullmatch(r"([\w-]+)'s", w) for w in words) if m]
    return [w for w in words if "/" in norm(w)] if any(o not in HOME for o in owners) else words
def cells(text):
    out, start, slashes = [], 0, 0
    for j, char in enumerate(text):
        if char == "|" and slashes % 2 == 0:
            out.append(text[start:j].strip()); start = j + 1
        slashes = slashes + 1 if char == "\\" else 0
    out.append(text[start:].strip())
    if text.startswith("|"): out = out[1:]
    if start == len(text): out = out[:-1]
    return out
lines, fence = [], None
data = open(plan, "rb").read()
# Split on LF only: a CR stays in the line and fails.
raw = data.decode("utf-8").split("\n")
opening, first_section, opened = False, False, False
for line in raw:
    mark = re.match(r"^\s{0,3}(`{3,}|~{3,})(.*)$", line)
    if fence:
        if mark and mark[1][0] == fence[0] and len(mark[1]) >= len(fence) and not mark[2].strip():
            fence = None
            if opened: opening = True
        lines.append(""); continue
    if mark:
        opened = not first_section
        fence = mark[1]; lines.append(""); continue
    if re.match(r"^##\s", line): first_section = True
    lines.append(line)
bad = []
fc = set()
exported = subprocess.run(["node", "--input-type=module", "-e",
    'import fc from "fast-check"; console.log(JSON.stringify(Object.keys(fc).filter(k => typeof fc[k] === "function")))'],
    capture_output=True, text=True)
if exported.returncode: sys.exit("cannot read installed fast-check exports: " + exported.stderr)
fc = set(json.loads(exported.stdout))
def generated(text):
    text = plain(text)
    match = re.fullmatch(r"fc\.([A-Za-z_$][\w$]*)(?::\s*\S.*)?", text)
    if match: return match[1] in fc
    if re.fullmatch(r"@demlik/tea/pbt\.(arbMsg|arbRecordMsg|arbMsgSequence|arbGuidedSequence)(?::\s*\S.*)?", text): return True
    if re.fullmatch(r"Effect Arbitrary:\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*", text): return True
    return False
def generator(text):
    text = plain(text)
    if text in ("lint", "type") or generated(text): return True
    match = re.fullmatch(r"(vector|format|pinned|scenario):\s*(.+)", text)
    return bool(match and any(c.isalnum() for c in match[2]))
def scanned(word):
    # A word as the total scan reads it: no leading `./`, `_` or `-`, and no trailing `_`, `-` or `.`.
    # A leading `.` stays, since dotfiles start with one.
    while True:
        out = norm(word).lstrip("_-").rstrip("_-.")
        if out == word: return out
        word = out
# Advice, which never changes the exit. A blocking check needs its false alarms measured first, at
# about 0% (AGENTS.md). Over the 93 versioned saved plans on 2026-11-11, a type or lint row with an
# fc. generator hit 15 rows, about 7 of them a lint rule's own generated tests, so it advises too.
advice = []
def kinds(i, kind, gen, row):
    # A laws row's kind cell (`lint`, `type` or `test`, first word) against its generator cell. A
    # kind that also names a test ("type and runtime test") is a test too, so it may carry one.
    first = (re.match(r"[a-z]+", kind) or [""])[0]
    if not gen.startswith("fc."): return []
    if first in ("type", "lint") and not re.search(r"\btests?\b", kind):
        return [f"line {i + 1}: a {first} law carries an fc. generator; a {first} law's generator cell says {first}"]
    if first == "test" and not re.search(r"\b\d+\s+runs?\b|\bdefault runs\b", row, re.I):
        return [f'line {i + 1}: a test law with an fc. generator states no run count ("N runs" or "default runs")']
    return []
def validation():
    # A Validation section that tells a boxed step to run `--changed` or a typecheck: a box runs
    # neither (the lead does), and a step that waits on one never answers done (2026-11-11). Fenced
    # commands count; a line that names the lead, CI, the host or the chain, or says no, does not.
    heads = [j for j, l in enumerate(lines) if re.match(r"^##\s", l)]
    out = []
    for j in heads:
        if not re.match(r"^##\s+validation\b", lines[j], re.I): continue
        end = next((k for k in heads if k > j), len(lines))
        for k in range(j + 1, end):
            said = raw[k]
            if not re.search(r"--changed|\bchanged[- ]tests?\b|\btypecheck\b", said, re.I): continue
            if re.search(r"\b(lead|ci|host|chain|no|never|not|without)\b|outside (the|any) box", said, re.I): continue
            out.append(f"line {k + 1}: the Validation section tells a boxed step to run --changed or a typecheck; the lead runs those")
    return out
# The lead's backstop, a total scan: split the raw file on every character that cannot be in a repo
# path, and list each word the exam list matches, as it stands or with its leading dots removed.
# Draft and approved modes also require a files-table row for every exam path named by the total scan.
words = [scanned(w) for w in re.split(r"[^A-Za-z0-9._/-]+", open(plan).read())]
named = hits(words + [w.lstrip(".") for w in words])
files_table, laws_table = False, False
files, gen, path, law = False, None, None, None
file_paths = set()
plant, planted = None, []
heads = None
for i, l in enumerate(lines):
    l = l.strip()
    if not l.startswith("|"): heads = gen = plant = None; continue
    row = cells(l)
    if heads is None:
        heads = [plain(c).lower() for c in row]
        path = next((k for k, c in enumerate(heads) if c.startswith(("file", "path"))), None)
        files = path is not None
        if files: files_table = True
        gen = -1
        law = next((k for k, c in enumerate(heads) if c.startswith(("law", "property"))), None)
        kind = None
        plant = next((k for k, c in enumerate(heads) if "plant" in c), None)
        if plant is not None:
            laws_table = True
            gen = next((k for k, c in enumerate(heads) if "generator" in c or c.startswith("input")), None)
            kind = next((k for k, c in enumerate(heads) if c.startswith("kind") or "lint, type or test" in c), None)
            if gen is None:
                bad.append(f"line {i + 1}: a laws table with no generator column"); gen = -1
        continue
    if all(re.fullmatch(r":?-+:?", c) for c in row): continue
    if len(row) != len(heads):
        bad.append(f"line {i + 1}: table row has {len(row)} cells, expected {len(heads)}"); continue
    if plant is not None: planted.append(row[plant])
    if gen >= 0 and not generator(row[gen]):
        bad.append(f"line {i + 1}: invalid generator: {row[gen]}")
    if gen >= 0 and law is not None and "[secrets]" in row[law] and not generated(row[gen]):
        bad.append(f"line {i + 1}: [secrets] requires generated inputs in the same row")
    if gen >= 0 and kind is not None:
        advice.extend(kinds(i, plain(row[kind]).lower(), plain(row[gen]), l))
    if not files: continue
    found = hits(paths(row[path]))
    named.update(found)
    file_paths.update(norm(p) for p in paths(row[path]))
CLASS = re.compile(r"(?<![\w(])\(([a-z])\)(?![\w)])")
def classes():
    # A generator's input classes: each id like `(k)` in a `## Generators` section, outside fences,
    # needs a laws row whose Plant cell names it, or nothing shows a generator reached that class.
    # The rule reads ids only: a range such as "(a) to (c)" names (a) and (c), not (b).
    heads = [j for j, l in enumerate(lines) if re.match(r"^##\s", l)]
    listed = []
    for j in heads:
        if not re.match(r"^##\s+generators\b", lines[j], re.I): continue
        end = next((k for k in heads if k > j), len(lines))
        for k in range(j + 1, end):
            listed.extend(m[1] for m in CLASS.finditer(lines[k]) if m[1] not in listed)
    seen = {m[1] for cell in planted for m in CLASS.finditer(cell)}
    return [f"plan classes: class ({c}) under ## Generators is in no laws row's Plant cell; "
            f"give ({c}) a plant that a generator missing it would let pass" for c in listed if c not in seen]
# Decision 0097's two text rules (an em dash, a home folder path) on the plan's own text, where the leak check ran: a
# pull request of plans alone starts no CI run, so nothing else reads it. tracked-text.ts reads the file through
# both rules as the repo's .oxlintrc.json turns them on, tracked or not.
TEXT = """const [root, file] = process.argv.slice(1);
const { pathToFileURL } = await import("node:url");
const { textFile } = await import(pathToFileURL(`${root}/oxlint-plugins/tracked-text.ts`).href);
for (const h of textFile(root, file)) console.log(`line ${h.line}:${h.column}: ${h.message} (${h.rule})`);"""
def text_rules():
    ran = subprocess.run(["node", "--input-type=module", "-e", TEXT, os.getcwd(), plan], capture_output=True, text=True)
    if ran.returncode: return ["plan text: the text rules did not run: " + (ran.stderr.strip() or f"exit {ran.returncode}")]
    return ran.stdout.splitlines()
if draft in ("1", "approved"):
    bad.extend(text_rules())
    if draft == "1": bad.extend(classes())
    if not opening: bad.append("plan_section_missing: opening fenced block")
    if not laws_table: bad.append("plan_section_missing: laws table")
    if not files_table: bad.append("plan_section_missing: files table")
    # Include paths in fences and bare paths, not just backtick words outside them.
    mentions = re.findall(r"[.\w@-]+(?:/[.\w@*-]+)+|\b(?:package\.json|vitest\.config\.ts|exam-paths\.json)\b", data.decode("utf-8"))
    named.update(hits(mentions))
    for p in named:
        if p not in file_paths: bad.append("plan files: exam path missing from files table: " + p)
for p, g in sorted(named.items()): print(f"exam path named: {p}\t{g}")
advice.extend(validation())
for a in advice: print("advice: " + a)
for b in bad: print(b)
if not named and not bad: print("no exam paths named")
sys.exit(1 if bad else 0)
PY
