#!/bin/sh
# stepcommit.sh [--commit-only] [--empty] [--body-file <file>] <step> <ticket> <subject> <file>...
# --empty makes a commit with no files (name none), signed like any commit of its step. The lead step may, to open a slice's
# draft PR on a fresh branch. A tests, build or fix step may too, when its body holds Survivor: lines and nothing else: that
# is how it carries the answers to a guard check's survivors, never a code change made only to hold them. Each line's evidence
# names a plant:, rg: or law: proof (survivors.ts's parser says how). A 'Survivor-withdrawn: <file>:<line> <reason>' line takes an earlier row back. A tests commit that only carries those lines needs no plant record.
# A commit right after an empty one is refused: two empty links on one tree break the chain.
# --body-file puts the file's text in the commit body. A tests commit needs one with a plant line
# ("Plant: <law>: <what was broken>: <first red line>"; a fix commit needs it only when it names a
# *.test.ts or *.test-support.ts file), so a reviewer reads the plants in git log;
# a box's commit (STEPCOMMIT_BOX) is drive's, which holds the report, and needs none.
# <step> is tests, build, mutation, lead, or fix (a 0177 fix round: one agent writes the law and the
# fix, so it may hold exam paths and takes tests' and build's paths; it signs nothing).
# The unsigned route is for boxes; MAIN signs the saved run at fetch.
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
exec python3 - "$here" "$@" <<'PY'
import hashlib, json, os, pathlib, re, subprocess, sys, tempfile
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
# (or a fix round that names a test file) carries it in the body: one "Plant: ..." line per new law (and, when the plan has a Generators
# section, the reach table under it). A box's commit is drive's, and its report holds the record.
# A fix round (one agent writes the law and the fix) owes it too, when a commit holds a test file.
owes = (step == "tests" and not empty) or (step == "fix" and any(re.search(r"\.(test|test-support)\.ts\Z", p) for p in paths))
if owes and not os.environ.get("STEPCOMMIT_BOX") and not re.search(r"^[ \t]*plant:[ \t]*\S", body, re.I | re.M):
    refuse("a tests commit needs its plant record in the body: pass --body-file <file> holding one line per new law, 'Plant: <law title>: <what you broke>: <the failure's first line>', and the reach table when the plan has a Generators section", 7)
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
# Two empty links on one tree repeat a `from` and the commits check reads the chain as broken, and a rewrite is
# never allowed, so the second one is refused here. All of a step's Survivor: lines go in one empty commit.
if empty and git("diff", "--quiet", "HEAD~1", "HEAD").returncode == 0:
    refuse("the last commit is already empty; two empty commits in a row break the chain. Put every Survivor: line in one", 4)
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
# A lead link for a ticket whose open PR is on another branch becomes that ticket's newest lead
# link, outside that PR's chain, so the commits check reads the PR's own lead links as stale_link
# (staleSteps in next/apps/fabrika/src/exam/commits.ts; PRs 609, 614, 615 and 617). The PR's
# ticket is any note on its commits, signed or not: a refusal here only asks for another ticket.
if step == "lead" and not only:
    quest = branch.removesuffix("-wip")
    # A lead link is signed under a real ticket: an open one in the tracker, or an open GitHub issue of this
    # repo (the kalfa build tickets are issues). A made-up number (ticket 0, 9902) is a link no ticket owns,
    # and two such links collide as stale_link. STEPCOMMIT_TICKETS names the command that lists the tracker's
    # tickets (a test's stub); the default asks the app's own tracker.
    unknown = "a lead link cannot be signed: "
    main_dir = os.environ.get("MAIN") or str(pathlib.Path(git("rev-parse", "--path-format=absolute", "--git-common-dir").stdout.decode().strip()).parent)
    lister = os.environ["STEPCOMMIT_TICKETS"].split() if os.environ.get("STEPCOMMIT_TICKETS") else ["node", main_dir + "/apps/fabrika/src/cli.ts", "post", "list", "--as", "lead"]
    home = os.environ.get("FABRIKA_HOME") or str(pathlib.Path.home() / "Library/Application Support/@kampus/fabrika-app")
    try: listed = subprocess.run(lister, capture_output=True, text=True, env=dict(os.environ, FABRIKA_HOME=home))
    except OSError: listed = None
    tracker = None if listed is None or listed.returncode else {m.group(1) for m in re.finditer(r": #([0-9]+) open ", listed.stdout)}
    if tracker is None or ticket not in tracker:
        # Not an open tracker ticket: is it an open GitHub issue? A pull request answers `issue view` too, and its url says /pull/.
        try: viewed = subprocess.run(["gh", "issue", "view", ticket, "--json", "state,url"], capture_output=True, text=True)
        except OSError: viewed = None
        issue = None
        if viewed is not None and not viewed.returncode:
            try: issue = json.loads(viewed.stdout)
            except ValueError: issue = None
        found = isinstance(issue, dict) and isinstance(issue.get("url"), str) and "/issues/" in issue["url"]
        # GitHub answered "no such issue" (exit 1 and its own words), as against not answering at all.
        answered = issue is not None or (viewed is not None and "Could not resolve" in viewed.stderr)
        if found and issue.get("state") == "OPEN": pass
        elif not answered:
            refuse(unknown + "ticket " + ticket + " is not an open tracker ticket" + (" (the tracker cannot be read)" if tracker is None else "") + " and GitHub cannot say if it is an open issue", 5)
        else:
            refuse(f"unknown_ticket: {ticket} is not an open tracker ticket or an open GitHub issue; sign a lead link under the ticket of the work (file one with tracker_file when there is none), never a made-up number", 5)
    # gh pr list --json commits asks for every author too, which GitHub refuses as too big.
    query = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:100){totalCount nodes{number headRefName baseRefOid headRefOid commits(first:100){totalCount nodes{commit{oid}}}}}}}"
    cannot = "open PRs cannot be read, so a lead link cannot be checked: "
    sha1 = re.compile(r"[0-9a-f]{40}\Z")
    def read_prs():
        try:
            listed = subprocess.run(
                ["gh", "api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", "query=" + query],
                capture_output=True,
                text=True,
            )
        except OSError as e: refuse(cannot + str(e), 5)
        if listed.returncode: refuse(cannot + listed.stderr.strip(), 5)
        try:
            response = json.loads(listed.stdout)
            if not isinstance(response, dict) or response.get("errors"):
                refuse(cannot + "unexpected answer", 5)
            prs = response["data"]["repository"]["pullRequests"]
            nodes, total = prs["nodes"], prs["totalCount"]
        except (ValueError, KeyError, TypeError): refuse(cannot + "unexpected answer", 5)
        if not isinstance(nodes, list) or type(total) is not int or total != len(nodes):
            refuse(cannot + "more open PRs than one read holds or an invalid PR count", 5)
        numbers = set()
        for pr in nodes:
            try:
                number, head = pr["number"], pr["headRefName"]
                commits, expected = pr["commits"]["nodes"], pr["commits"]["totalCount"]
            except (KeyError, TypeError): refuse(cannot + "unexpected PR row", 5)
            if type(number) is not int or number < 1 or number in numbers or not isinstance(head, str) or not head:
                refuse(cannot + "invalid or duplicate PR row", 5)
            numbers.add(number)
            if not isinstance(commits, list) or type(expected) is not int or expected < len(commits):
                refuse(cannot + "invalid PR commit count", 5)
            seen = set()
            for item in commits:
                try: oid = item["commit"]["oid"]
                except (KeyError, TypeError): refuse(cannot + "unexpected PR commit", 5)
                if not isinstance(oid, str) or not sha1.fullmatch(oid):
                    refuse(cannot + "invalid PR commit SHA", 5)
                if oid in seen: refuse(cannot + "repeated PR commit SHA", 5)
                seen.add(oid)
        return prs

    def pr_snapshot(prs):
        return tuple(
            (
                pr["number"],
                pr["headRefName"],
                pr.get("baseRefOid"),
                pr.get("headRefOid"),
                pr["commits"]["totalCount"],
                tuple(item["commit"]["oid"] for item in pr["commits"]["nodes"]),
            )
            for pr in prs["nodes"]
        )

    def compare_pr(pr, expected):
        base, head = pr.get("baseRefOid"), pr.get("headRefOid")
        if (
            not isinstance(base, str)
            or not sha1.fullmatch(base)
            or not isinstance(head, str)
            or not sha1.fullmatch(head)
        ):
            refuse(cannot + f"PR {pr['number']} has invalid frozen refs", 5)
        endpoint = f"repos/{{owner}}/{{repo}}/compare/{base}...{head}?per_page=100"
        try:
            compared = subprocess.run(
                ["gh", "api", "--paginate", "--slurp", endpoint], capture_output=True, text=True
            )
        except OSError as e: refuse(cannot + str(e), 5)
        if compared.returncode: refuse(cannot + "compare request failed: " + compared.stderr.strip(), 5)
        try: pages = json.loads(compared.stdout)
        except ValueError: refuse(cannot + "compare response was not valid JSON", 5)
        page_count = (expected + 99) // 100
        if not isinstance(pages, list) or len(pages) != page_count:
            refuse(cannot + f"PR {pr['number']} compare pages are incomplete", 5)
        oids, seen = [], set()
        for index, page in enumerate(pages):
            if (
                not isinstance(page, dict)
                or type(page.get("ahead_by")) is not int
                or page["ahead_by"] != expected
                or type(page.get("total_commits")) is not int
                or page["total_commits"] != expected
            ):
                refuse(cannot + f"PR {pr['number']} compare count changed", 5)
            base_commit = page.get("base_commit")
            if not isinstance(base_commit, dict) or base_commit.get("sha") != base:
                refuse(cannot + f"PR {pr['number']} compare refs changed", 5)
            commits = page.get("commits")
            page_size = min(100, expected - index * 100)
            if not isinstance(commits, list) or len(commits) != page_size:
                refuse(cannot + f"PR {pr['number']} compare page is incomplete", 5)
            for commit in commits:
                oid = commit.get("sha") if isinstance(commit, dict) else None
                if not isinstance(oid, str) or not sha1.fullmatch(oid):
                    refuse(cannot + f"PR {pr['number']} compare has an invalid commit SHA", 5)
                if oid in seen: refuse(cannot + f"PR {pr['number']} compare repeats a commit SHA", 5)
                seen.add(oid)
                oids.append(oid)
        if len(oids) != expected or not oids or oids[-1] != head:
            refuse(cannot + f"PR {pr['number']} compare count or tip changed", 5)
        return oids

    prs = read_prs()
    before = pr_snapshot(prs)
    commits_by_pr, used_compare = {}, False
    for pr in prs["nodes"]:
        listed_commits = pr["commits"]["nodes"]
        expected = pr["commits"]["totalCount"]
        if len(listed_commits) == expected:
            commits_by_pr[pr["number"]] = [item["commit"]["oid"] for item in listed_commits]
        else:
            compared_commits = compare_pr(pr, expected)
            listed_oids = {item["commit"]["oid"] for item in listed_commits}
            if not listed_oids.issubset(set(compared_commits)):
                refuse(cannot + f"PR {pr['number']} compare omitted a listed PR commit", 5)
            commits_by_pr[pr["number"]] = compared_commits
            used_compare = True
    if used_compare and pr_snapshot(read_prs()) != before:
        refuse(cannot + "open PR data changed during the check", 5)
    notes = dict(reversed(l.split()) for l in git("notes", "--ref=fabrika", "list").stdout.decode().splitlines() if len(l.split()) == 2)
    def ticket_of(sha):
        if sha not in notes: return None
        try: note = json.loads(git("cat-file", "blob", notes[sha]).stdout)
        except ValueError: return None
        return note.get("ticket") if isinstance(note, dict) else None
    for pr in prs["nodes"]:
        other = pr["headRefName"].removesuffix("-wip")
        if other != quest and any(ticket_of(oid) == ticket for oid in commits_by_pr[pr["number"]]):
            refuse(f"stale_link: ticket {ticket}'s open PR {pr['number']} is on {pr['headRefName']}; a lead link here would make that PR's lead links stale. Sign under a lead ticket of your own instead.", 5)
# A box tree sits in BOXES/box (lead/scripts/quest.ts boxTree); a sign worktree, and an older tree, in BOXES.
boxes = pathlib.Path(os.environ.get("BOXES", str(root.parent.parent if root.parent.name == "box" else root.parent)))
def facts(path):
    return dict(l.split(": ", 1) for l in path.read_text().splitlines() if ": " in l)
# The box this runs in: STEPCOMMIT_BOX (drive's detached sign worktree), else the checkout's own
# folder. Only outside a box, a live box on the branch (its folder still there); never a stale file.
named_box = os.environ.get("STEPCOMMIT_BOX")
own = boxes / "state" / ((named_box or root.name) + ".box")
state = None
if named_box and not own.exists(): refuse("not_owner: no facts for box " + named_box)
if own.exists():
    state = facts(own)
    if not named_box and state.get("branch") != branch: refuse("not_owner: branch differs from box")
else:
    for path in sorted((boxes / "state").glob("*.box")):
        found = facts(path)
        if found.get("branch") == branch and any((d / path.stem).is_dir() for d in (boxes / "box", boxes)): state = found; break
owners = None
if state:
    if state.get("ticket") != ticket: refuse("not_owner: ticket differs from box")
    data = pathlib.Path(state["plan"]).read_bytes().split(b"\n", 2)
    if len(data) < 3 or hashlib.sha256(data[2]).hexdigest() != state.get("plan-sha256"):
        refuse("plan approval body hash mismatch")
    if not re.fullmatch(rb"Approved by the lead agent, builds \S(?:.*\S)?; body " + state["plan-sha256"][:12].encode(), data[0]):
        refuse("plan approval line mismatch")
    read = subprocess.run(["sh", str(here / "../../plan/scripts/plancheck.sh"), "--owners-json", state["plan"]], capture_output=True, text=True)
    if read.returncode: refuse("not_owner: cannot read plan")
    owners = json.loads(read.stdout)
def owner_of(p):
    # A row ending in / owns every path under it; a plain prefix (owned.ts, owned.tsx) does not.
    if p in owners: return owners[p]
    if any(part in ("", ".", "..") for part in p.split("/")): return None
    under = [k for k in owners if k.endswith("/") and p.startswith(k)]
    return owners[max(under, key=len)] if under else None
def unlisted_exam(paths):
    # The exam is the test writer's, so a tests
    # commit may hold an exam path the plan gives to no step. The list is the box base's, never the
    # checkout's, so a step cannot widen the exam to take a path. exam.py prints "path<TAB>glob" per
    # hit and exits 1; any other answer allows nothing.
    unlisted = [p for p in paths if owner_of(p) is None]
    if step not in ("tests", "fix") or not unlisted: return set()
    listed = git("show", state.get("base", "") + ":exam-paths.json")
    if listed.returncode: return set()
    with tempfile.NamedTemporaryFile(suffix=".json") as exam_list:
        exam_list.write(listed.stdout); exam_list.flush()
        exam = subprocess.run([sys.executable, str(here / "exam.py"), exam_list.name, *unlisted], capture_output=True, text=True)
    if exam.returncode != 1: return set()
    return {l.rsplit("\t", 1)[0] for l in exam.stdout.splitlines() if "\t" in l}
def check(paths):
    if role == "build":
        exam = subprocess.run([sys.executable, str(here / "exam.py"), "exam-paths.json", *paths], capture_output=True)
        if exam.returncode: refuse("a build may not commit exam paths; answer send to tests", 3)
    if owners is not None:
        exam = unlisted_exam(paths)
        # mutation takes tests' paths too; a fix round (0177) is tests and build in one agent.
        mine = {"mutation": {"mutation", "tests"}, "fix": {"tests", "build"}}.get(step, {step})
        for p in paths:
            if owner_of(p) not in mine and p not in exam:
                refuse("not_owner: " + p)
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
    # CI's lint job runs oxlint with the repo's .oxlintrc.json, and a rule such as fabrika/law-shape can fail a commit that
    # passes format and typecheck, which costs a CI round. Run the repo's own per-path lint (oxlint-plugins/lint.ts, the
    # one `pnpm lint` and `pnpm format` run: it prints every finding, and fails on all of them but advice and the
    # ledgers' waivers) on the committed files only, never the whole repo. A path run takes about a second. It reads
    # the working tree, which for a named path is the staged file. STEPCOMMIT_LINTER names another command (a test's stub).
    lintable = [p for p in staged if re.search(r"\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)\Z", p) and (root / p).is_file()]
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
    # CI's typecheck job runs `typecheck` in every workspace package (scripts/typecheck.ts CHECK); a commit
    # that passes lint and tests can still fail it. Run that same script, with CHECK's incremental flags,
    # in each package that owns a committed .ts file, so the package list stays the packages' own
    # `typecheck` scripts and there is no second copy. A box's commit (STEPCOMMIT_BOX) skips it: drive's
    # host part checks there. A tests commit skips it too: its laws name exports the build has not
    # written yet, so it is red on types by design, and the build's commit is the first that must pass.
    # No .ts file, or no package with a typecheck script above it: nothing runs.
    if not named_box and step != "tests":
        owners_seen = {}
        for p in staged:
            if not re.search(r"\.(ts|tsx|mts|cts)\Z", p) or not (root / p).exists(): continue
            d = pathlib.PurePosixPath(p).parent
            while str(d) != ".":
                pkg = root / d / "package.json"
                if pkg.is_file():
                    try: scripts = json.loads(pkg.read_text()).get("scripts", {})
                    except ValueError: scripts = {}
                    if "typecheck" in scripts: owners_seen[str(d)] = True; break
                d = d.parent
        for d in owners_seen:
            checked = subprocess.run(
                ["nice", "-n", "15", "pnpm", "--dir", str(root / d), "run", "typecheck", "--incremental", "--tsBuildInfoFile", "node_modules/.cache/tsc/typecheck.tsbuildinfo"],
                capture_output=True, text=True, env=dict(os.environ, CI="1"),
            )
            if checked.returncode:
                print(checked.stdout + checked.stderr, file=sys.stderr)
                refuse("typecheck_failed: " + d + " does not typecheck; CI would fail it. Fix the errors above", 8)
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
if not only and step != "fix":
    # STEPCOMMIT_SIGNER: drive.ts names main's own signer when the tree holds an agent's edits.
    signer = os.environ.get("STEPCOMMIT_SIGNER", "pnpm commits").split()
    signed = subprocess.run([*signer, "sign", "--step", role, "--ticket", ticket, "--key", str(pathlib.Path.home() / ".fabrika/step-keys" / role)])
    if signed.returncode: sys.exit(signed.returncode)
subprocess.run(["git", "log", "--oneline", "-1"])
# 0134: a commit leaves the laptop now. A box's commit (STEPCOMMIT_BOX, a detached sign
# worktree) is pushed by the quest's host part right after: drive.ts's pushing phase, the host step.
if not only and not named_box:
    publisher = os.environ["STEPCOMMIT_PUBLISHER"].split() if os.environ.get("STEPCOMMIT_PUBLISHER") else ["node", str(here / "../../lead/scripts/publish.ts")]
    if subprocess.run([*publisher, branch]).returncode: refuse(f"committed{'' if step == 'fix' else ' and signed'}, but not pushed (0134); run node .agents/skills/lead/scripts/publish.ts {branch or '<branch>'} where the push can run", 6)
PY
