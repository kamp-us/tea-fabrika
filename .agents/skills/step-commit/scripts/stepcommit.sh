#!/bin/sh
# stepcommit.sh [--commit-only] [--empty] [--body-file <file>] <step> <ticket> <subject> <file>...
# --empty makes a commit with no files (name none). The lead step may, to open a slice's
# draft PR on a fresh branch. A tests, build or fix step may too, when its body holds Survivor: lines and nothing else: that
# is how it carries the answers to a guard check's survivors, never a code change made only to hold them. Each line's evidence
# names a plant:, rg: or law: proof (survivors.ts's parser says how). A 'Survivor-withdrawn: <file>:<line> <reason>' line takes an earlier row back. A tests commit that only carries those lines needs no plant record.
# --body-file puts the file's text in the commit body. A tests commit needs one with a plant line
# ("Plant: <law>: <what was broken>: <first red line>"; a fix commit needs it only when it names a
# *.test.ts or *.test-support.ts file), so a reviewer reads the plants in git log.
# <step> is tests, build, mutation, lead, or fix (a 0177 fix round: one agent writes the law and the
# fix, so it may hold exam paths). A build commit that names an exam path is refused. Staged files
# are format-checked and linted, and the commit is pushed unless --commit-only holds it back.
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
exec python3 - "$here" "$@" <<'PY'
import json, os, pathlib, re, subprocess, sys, tempfile
here = pathlib.Path(sys.argv[1])
args = sys.argv[2:]
only, empty, body_file = False, False, None
def refuse(why, code=1):
    print("stepcommit: " + why, file=sys.stderr); sys.exit(code)
while args and args[0] in ("--commit-only", "--empty", "--body-file"):
    flag = args.pop(0)
    if flag == "--commit-only": only = True
    elif flag == "--empty": empty = True
    elif args: body_file = args.pop(0)
    else: refuse("--body-file needs a file", 2)
if len(args) < (3 if empty else 4): refuse("name step, ticket, subject" + ("" if empty else " and named paths"), 2)
step, ticket, subject, *paths = args
if empty and paths: refuse("--empty makes a commit with no files; name none", 2)
if empty and step not in ("lead", "tests", "build", "fix"): refuse("--empty is for the lead step (it opens a slice's pull request) and for a tests, build or fix commit of Survivor: lines; a " + step + " commit holds its files", 2)
if step not in ("tests", "build", "mutation", "lead", "fix"): refuse("unknown step " + step, 2)
role = "tests" if step == "mutation" else step
body = ""
if body_file is not None:
    try: body = pathlib.Path(body_file).read_text().strip()
    except (OSError, ValueError) as e: refuse("cannot read --body-file " + body_file + ": " + str(e), 2)
# An empty tests, build or fix commit exists only to carry Survivor: lines (the guard check reads them from commit bodies), so
# its body is those lines and nothing else. Each line is read by the gate's own pattern (notAnswers in answer.ts, which survivors.ts reads too), so a line that
# would answer nothing is refused here, before a commit the builder cannot take back.
if empty and step != "lead":
    asked = "an empty " + step + " commit carries Survivor: lines and nothing else: pass --body-file <file> holding one 'Survivor: <file>:<line> <reason> -- <evidence>' line per answer, its evidence naming a proof: 'plant: <command> => <result>', 'rg: <search> => <result>' or 'law: <id>' (or a 'Survivor-withdrawn: <file>:<line> <reason>' line to take an earlier row back)"
    if not body: refuse(asked, 2)
    reader = "const m = await import(process.argv[1]); let t = ''; for await (const c of process.stdin) t += c; console.log(JSON.stringify(m.notAnswers(t)));"
    read = subprocess.run(["node", "--input-type=module", "-e", reader, (here / "../../mutation/scripts/answer.ts").as_uri()], input=body, capture_output=True, text=True)
    try: bad = json.loads(read.stdout)
    except ValueError: refuse("cannot read the Survivor: lines with answer.ts: " + read.stderr.strip(), 2)
    if bad: refuse(asked + "; this line answers or withdraws nothing (a Survivor: line needs a reason and evidence that names a plant:, rg: or law: proof; a Survivor-withdrawn: line needs a place and a reason): " + bad[0], 2)
# The tests step's plant record lives only in its answer, which a reviewer never reads. A tests commit
# (or a fix round that names a test file) carries it in the body: one "Plant: ..." line per new law (and the reach table under it, as the
# tests skill says; this script does not check the table).
# A fix round (one agent writes the law and the fix) owes it too, when a commit holds a test file.
owes = (step == "tests" and not empty) or (step == "fix" and any(re.search(r"\.(test|test-support)\.ts\Z", p) for p in paths))
if owes and not re.search(r"^[ \t]*plant:[ \t]*\S", body, re.I | re.M):
    refuse("a tests commit needs its plant record in the body: pass --body-file <file> holding one line per new law, 'Plant: <law title>: <what you broke>: <the failure's first line>', and the reach table as the tests skill says", 7)
def git(*args, **kw):
    return subprocess.run(["git", *args], capture_output=True, **kw)
root = pathlib.Path(git("rev-parse", "--show-toplevel").stdout.decode().strip())
named = []
for p in paths:
    n = os.path.normpath(p)
    # A link is one file to git, even when it points at a folder: a skill's .claude/skills/<name>.
    folder = (root / n).is_dir() and not (root / n).is_symlink()
    if p.startswith("-") or n in (".", "..") or n.startswith("../") or os.path.isabs(p) or folder or p.endswith("/"):
        refuse("named file paths required, no folders: " + p)
    # A folder whose files were all deleted is gone from disk; git still knows it as a folder.
    if git("ls-files", "--cached", "--", n + "/").stdout or git("ls-tree", "-r", "--name-only", "HEAD", "--", n + "/").stdout:
        refuse("named file paths required, no folders: " + p)
    named.append(n)
def staged_names(*against):
    return [p for p in git("diff", "--cached", "--name-only", "--no-renames", "-z", *against).stdout.decode().split("\0") if p]
# A merge in progress (a step ending a merge of origin/main) leaves the merged branch's files staged;
# the commit that ends it is the step's own, so those files are read below, not refused here.
merging = git("rev-parse", "-q", "--verify", "MERGE_HEAD").returncode == 0
# A path the step names that an agent already staged as a deletion (a `git rm`) is the step's own, so it is no occupied
# index; any other staged change is. `git add` cannot stage a path that is gone from disk and index, so only a staged
# deletion that is also missing from disk (`already`) skips it. One that exists on disk (a `git rm` then the file made
# again, or a `git rm --cached`) is added like any named path, and commits its current content.
gone = {p for p in git("diff", "--cached", "--name-only", "--diff-filter=D", "--no-renames", "-z").stdout.decode().split("\0") if p}
already = [p for p in named if p in gone and not os.path.lexists(root / p)]
if not merging and [p for p in staged_names() if p not in gone or p not in named]:
    refuse("the index already holds staged changes; commit only your own paths", 4)
# The staged paths a merge brought, unchanged: staged against HEAD, and not different from the merged
# branch. The merge owns them, not the step, so owners and formatting do not read them. Any other staged
# path the step does not name (a stray, or a conflict left unresolved) is the occupied index of before.
brought = set()
if merging:
    differs = set(staged_names("MERGE_HEAD"))
    brought = {p for p in staged_names() if p not in differs and p not in named}
    if [p for p in staged_names() if p not in brought and p not in named]:
        refuse("the index already holds staged changes beyond the merge's; name each resolved conflict and commit only your own paths", 4)
branch = git("branch", "--show-current").stdout.decode().strip()
def check(paths):
    if role == "build":
        exam = subprocess.run([sys.executable, str(here / "exam.py"), "exam-paths.json", *paths], capture_output=True)
        if exam.returncode: refuse("a build may not commit exam paths; commit the laws as a tests commit first", 3)
check(named)
# A case-only rename on a disk that ignores case (id.ts to Id.ts): git keeps the index's old name
# and stages nothing new under the new one, so the old entry goes first. Only a tracked path that
# differs from a named one by case alone, and is not itself named, is dropped (ticket 573).
tracked = [t for t in git("ls-files", "--cached", "-z").stdout.decode().split("\0") if t]
exact = set(tracked)
for n in named:
    if n in exact: continue
    for t in tracked:
        if t != n and t.lower() == n.lower() and t not in named:
            if git("--literal-pathspecs", "rm", "--cached", "-q", "--", t).returncode: refuse("case rename could not be staged: " + t)
to_add = [n for n in named if n not in already]
added = git("--literal-pathspecs", "add", "--", *to_add) if to_add else None
if added is not None and added.returncode: refuse("named path could not be staged")
# --no-renames lists both sides as add/delete, including a removed exam path.
staged = [p for p in staged_names() if p not in brought]
try:
    check(staged)
    # Check the index's bytes, not the working tree: a clean filter can change them.
    with tempfile.TemporaryDirectory(prefix="stepfmt-") as tmp:
        tmp = str(pathlib.Path(tmp).resolve())
        config = root / ".oxfmtrc.json"
        config_args = []
        if config.exists():
            pinned = pathlib.Path(tmp) / ".stepfmt-config.json"
            pinned.write_bytes(config.read_bytes())
            config_args = ["--config", str(pinned)]
        files = []
        for p in staged:
            blob = git("show", ":" + p)
            if blob.returncode: continue
            target = pathlib.Path(tmp) / p
            target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(blob.stdout)
            files.append(str(target))
        # Keep the pinned config beside the staged copy, so exclusions have the same relative
        # paths as the checkout. Nested config is still disabled.
        env = dict(os.environ, PATH=str(root / "node_modules/.bin") + os.pathsep + os.environ["PATH"])
        if files:
            formatter = root / "node_modules/.bin/oxfmt"
            try:
                formatted = subprocess.run([str(formatter), "--check", "--disable-nested-config", "--no-error-on-unmatched-pattern", *config_args, *files], cwd=tmp, env=env, capture_output=True)
            except OSError:
                refuse("formatter_failed: installed formatter could not start", 2)
            if formatted.returncode == 1:
                refuse("not_formatted: staged files need formatting")
            if formatted.returncode:
                refuse(f"formatter_failed: installed formatter exited {formatted.returncode}", 2)
    # CI's lint job runs oxlint with the repo's oxlint.config.ts, and a rule such as fabrika/law-shape can fail a commit that
    # passes format and typecheck, which costs a CI round. Run the repo's own per-path lint (oxlint-plugins/lint.ts, the
    # one `pnpm lint` and `pnpm format` run: it prints every finding, and fails on all of them but advice and the
    # ledgers' waivers) on the committed files only, never the whole repo. A path run takes about a second. It reads
    # the working tree, which for a named path is the staged file. Every committed file still in the tree goes to it, not
    # only JS and TS: its text pass reads Markdown, JSON, YAML and the rest for the two text rules, and a run of those
    # alone is that pass's. STEPCOMMIT_LINTER names another command (a test's stub).
    lintable = [p for p in staged if (root / p).is_file()]
    if lintable:
        linter = os.environ["STEPCOMMIT_LINTER"].split() if os.environ.get("STEPCOMMIT_LINTER") else ["node", str(root / "oxlint-plugins/lint.ts")]
        try:
            linted = subprocess.run([*linter, *lintable], cwd=root, capture_output=True, text=True)
        except OSError:
            refuse("lint_failed: the linter could not start", 2)
        said = linted.stdout + linted.stderr
        # Every file named is one the config ignores (a fixtures/ folder, vendor/): oxlint finds nothing to read, and nothing is wrong.
        if linted.returncode and "No files found to lint" not in said:
            print(said, file=sys.stderr, end="" if said.endswith("\n") else "\n")
            refuse("lint_failed: the staged files have lint findings above; CI would fail them. Fix them, then commit again", 9)
except SystemExit:
    git("--literal-pathspecs", "restore", "--staged", "--", *staged)
    raise
coauthor = os.environ.get("FABRIKA_COAUTHOR")
if not coauthor:
    name = git("config", "--global", "user.name").stdout.decode().strip()
    email = git("config", "--global", "user.email").stdout.decode().strip()
    coauthor = f"{name} <{email}>"
commit = subprocess.run(["git", "-c", "user.name=fabrikalfa[bot]", "-c", "user.email=353269643+fabrikalfa[bot]@users.noreply.github.com", "commit", "-q", *(["--allow-empty"] if empty else []), "-m", subject, *(["-m", body] if body else []), "-m", "Co-authored-by: " + coauthor])
if commit.returncode: sys.exit(commit.returncode)
subprocess.run(["git", "log", "--oneline", "-1"])
# 0134: a commit leaves the machine now, unless --commit-only holds it back.
if not only:
    publisher = os.environ["STEPCOMMIT_PUBLISHER"].split() if os.environ.get("STEPCOMMIT_PUBLISHER") else ["node", str(here / "../../lead/scripts/publish.ts")]
    if subprocess.run([*publisher, branch]).returncode: refuse(f"committed, but not pushed (0134); run node .agents/skills/lead/scripts/publish.ts {branch or '<branch>'} where the push can run", 6)
PY
