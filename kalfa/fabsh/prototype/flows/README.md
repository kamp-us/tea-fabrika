# Four ways to run a ticket

These throwaway scripts use the same test programs. If Ada saves them in `/users/ada`,
[profile.fab](./profile.fab) brings their names into her prompt. It starts no jobs.

- [ready_for_me.fab](./ready_for_me.fab) asks for `release` after approval. The answer supplies a commit to Delivery.
  The public input alone cannot reserve the answer for Ada or tie it to the approved commit.
- [hands_off.fab](./hands_off.fab) sends approval straight to Delivery. Four review requests for changes get
  automatic fixes and the fifth stops the run. Each request also refills the separate CI limit. People can still
  send `fix`, and the run can still wait for budget or a required GitHub review.
- [finish_review.fab](./finish_review.fab) publishes code and ends with `ready { head }` on approval.
  This run has no Delivery step to resume. A room connection or another run could still act on the commit.
- [prototype.fab](./prototype.fab) retries failed verification twice and ends with `tested` or `blocked`.
  It has no publishing step. A successful local check supplies no commit to CI.

The nested builder declares `use @github`. Under the [rule for project dependencies](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675),
the three scripts that use this builder inherit its requirement. The checker verifies that each needs
`github` and that `prototype` needs no project process.

## Check the examples

From the repository root, use Python 3, Git, tar and Node 26. The pinned commit must be available
in the local repository. To use a downloaded copy, keep the five `.fab` files together and replace
the two paths on the first line with the repository root and the folder containing those files.
The checker runs from a temporary copy of the original fixtures. Python cleans it up on exit.

```bash
python3 - . kalfa/fabsh/prototype/flows <<'PY'
from pathlib import Path
from shutil import copyfile
from subprocess import PIPE, run
from sys import argv
from tempfile import TemporaryDirectory

rev = "8a6cd7c877adb1577a788a178e5874c2f0140ff5"
tree = rev + ":kalfa/program/prototype/flow-run"
with TemporaryDirectory() as tmp:
    archive = run(["git", "-C", argv[1], "archive", tree], check=True, stdout=PIPE)
    run(["tar", "-xC", tmp], check=True, input=archive.stdout)
    folder = Path(tmp) / "calls/ordinary"
    for name in ("ready_for_me", "hands_off", "finish_review", "prototype", "profile"):
        file = name + ".fab"
        copyfile(Path(argv[2]) / file, folder / file)
    checks = (folder / "check.ts").read_text(encoding="utf-8") + """
const home: Record<string, Declarations[string]> = {}
for (const [name, edges, questions] of [
  ["ready_for_me", 12, 2], ["hands_off", 12, 0], ["finish_review", 8, 1], ["prototype", 8, 0]
] as const) {
  const local = name === "prototype"
  const result = check(name, local ? { ...pack, ...buildSteps } : nested,
    local ? { ticket: "7", by: "@forge" } : landArgs, edges)
  assert.equal(result.questions.length, questions)
  assert.deepEqual(result.visible.needs, local ? [] : ["github"])
  home[name] = { ...result.visible, folder: "/users/ada" }
}
check("profile", home, {}, 0)
const changed = source("ready_for_me").replace("release merger.ready", "")
const result = compile("ready_for_me", nested, landArgs, changed)
assert.deepEqual(result.diagnostics.map(d => d.code), ["question-without-answer"])
console.log(result.diagnostics[0].message)
"""
    run(["node", "--input-type=module-typescript", "-"], check=True, cwd=folder, input=checks, text=True)
PY
```

Expect 12, 12, 8, 8 and 0 edges. The last check removes `release` in memory and expects the
checker to report the missing answer.

This checks declarations and routes. It runs no agent, login or GitHub operation. It cannot prove that
a direct input respects a waiting question, that a particular person has permission or that every other
route to merge is closed.
