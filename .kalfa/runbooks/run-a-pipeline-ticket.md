---
summary: Run one tracker ticket through every pipeline step on a real repository, from one line in an app tile
---

# Run a ticket through the pipeline

Today's version. One line in an app tile takes one tracker ticket through every step, on a real
repository. An agent prepares and the owner starts it. **It has not yet merged a real pull request:
ticket 117 is the first try.** The program's own reference is
[`frozen/programs/pipeline/README.md`](../../frozen/programs/pipeline/README.md).

```text
tsh> pipeline --ticket 117 | trace    start it: one row per step as it goes
tsh> map --ticket 117                 another tile: the steps light up
tsh> trace --ticket 117               another tile: open a step, see its spans
tsh> ticket --ticket 117              the questions, answered here
```

## The rules for a live run

A live run changes a real repository. Each rule was learned from a run.

- The target repository's own merge rules apply. Never merge by hand, never arm auto-merge, never
  push to its main branch. A change lands only through the ship stage.
- A pull request that went by hand is not a live run, and neither is what is left once a quest is
  finished and stuck. Each lands by [the repo's rule](../../AGENTS.md#how-a-change-lands).
- No agent approves a pull request or answers a question the quest put to a person: that rule is in
  [the map](../../AGENTS.md#how-a-change-lands).
- A dry run is read-only. It starts no agent that could claim or change a real ticket.
- Leave nothing behind: no claim, no working copy, no half-open pull request. If something is left,
  say exactly what.
- In every report and write-up, say which parts were this repo's machine and which were today's
  fabrika (its agents and its ledger behind the wrapper).
- Report the run the same day, with dollars and both token measures.

## The ticket

Ticket 117 is on the app's own tracker, in the owner's app. It is not a GitHub issue.

- **The problem:** `map` shows a ticket's steps, but `tracker | ticket | map` is refused.
- **The fix:** the `ticket` flag becomes optional, so `map` takes a ticket from a pipe.
- **The target repository:** this one.

## What must be true first

An agent goes through this list and tells the owner what is missing.

1. **[PR 267](https://github.com/usirin/tea-fabrika/pull/267) is merged.** Until it is, the quest cannot
   handle what real agents answer.
2. **The owner answered the question in the tracker:** may this
   first run go without a box? The quest has no box setting for head code: the install, the checks and
   the mutants run as the person. So a "no" means this run does not happen until head code is boxed.
   Lean: yes, 75%.
3. **`.fabrika/fabrika.toml` is on the repository.** This one has it.
   The quest needs no other file. It reads the repository off the `origin` of the checkout the app was
   started in, the way `gh` reads the folder it runs in (see [who starts it](#who-starts-it)).
4. **Everyone is logged in.** Run these as they are, so no token is printed, and do not paste their
   output anywhere, since it can name the account:
   - `codex login status`
   - `gh auth status`
   - `claude auth status`. Triage defaults to `claude` on `opus`, and this repository does not change
     that.
5. **The ticket was filed by the owner, or by an agent of theirs.** The owner looks at the first row of
   `ticket --ticket 117`: it says who filed it, such as `user:owner` or `agent:claude`. An agent has no
   proved way to read that row without typing in the owner's app. The app's MCP tools might give one, and
   nobody has checked. The quest makes the same check when it starts. If the ticket is not theirs, it ends
   `stuck:not_yours` before any agent starts.
6. **Few other merges to main during the run.** A commit on main before a pinned merge (a merge that
   names the main it read) costs one more pass. The quest merges main into its branch, runs the checks,
   pushes that head and runs ship again, with no agent and no new round. A second commit that lands
   right after that stops the quest `stuck: step_stuck`, and typing the line again goes on. The agent
   preparing the run tells the owner and any other agent session that pushes to main.
7. **Main has no branch rule, ruleset or CODEOWNERS that blocks the merge.** A rule that wants a review
   ends ship `stuck: merge_failed`. The quest runs ship once more, then stops `stuck: step_stuck`. This
   one has none as of 2026-11-01. To check:

   ```sh
   gh api repos/<owner>/<repo>/rules/branches/main --jq length   # 0: no rule applies to main
   gh api repos/<owner>/<repo>/branches/main --jq .protected     # false: no branch protection
   ls .github/CODEOWNERS CODEOWNERS docs/CODEOWNERS              # all three missing
   ```

## Who starts it

1. **The owner gets the host onto main's code, started in the checkout,** doing each of these: Cmd-Q,
   pull, install, open. The quest runs in the host, not in the app, and Cmd-Q leaves the host
   running. So quitting and opening again may keep old code. The steps:

   ```sh
   # In the app: Cmd-Q. A second start would only bring the open window forward.
   volta install pnpm@12.26.0          # once per machine: pnpm 10 cannot switch itself to 12
   git pull --ff-only origin main      # in the checkout the app is built from
   pnpm --dir frozen install --frozen-lockfile
   pnpm --dir frozen/adapters install --ignore-workspace --frozen-lockfile
   pnpm --dir frozen fabrika           # builds, then opens the app
   ```

   Today's version lives in `frozen/`, its own workspace (0119). After the pull, the old `apps/`, `packages/` and
   `programs/` folders at the root keep only ignored build output (`node_modules`, `dist`): delete them once the new
   app runs.

   Every build gets an id made from its source files. If the code changed, the window says the host is
   another build and offers **Stop the old host and start this one**. The owner presses it. Any jobs in
   that host stop, and they come back with `attach %n`. With no such offer the host already runs this
   code. `Ctrl-B H` shows the host's build.

   **There is no other way for a person to stop the host.** That button appears only when the host is
   another version or build. A plain way to stop it is listed as not built in `frozen/apps/fabrika/README.md`.

   If a tile says `pipeline could not load`, the host outlived a rebuild and its files are gone. Stopping
   it takes that same button.

   **The quest works on the repository the host's checkout names.** `pnpm --dir frozen fabrika` starts the app in
   this checkout, and the host the app starts runs in the same folder. A quest reads that checkout's
   `origin` when it starts: `github.com` is the GitHub host, a folder on this disk is the local one.
   There is no file to write. A host started anywhere else, such as an app opened from the Finder, or a
   checkout with no `origin`, ends the quest before any agent starts, and the tile says why:

   ```text
   #117 ended: stuck:step_failed. <checkout> has no origin: start the app from a checkout of the repository
   ```

   To see what the quest will read, in the checkout: `git config --local --get remote.origin.url`.

2. **The owner types the line in their app.** No agent types it, because no agent answers the questions
   the quest puts to a person.

## The steps

```text
triage -> plan -> the person approves -> exam, when rules change -> the exam's review
       -> the person's yes on the rule changes -> their merge -> test writer
       -> build -> mutation -> one review -> push -> the person's yes -> merge
```

Every step answers in the same five verbs, and the quest does too (today's code calls a quest a
`lane`):

| Verb    | What it means here                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `done`  | The step finished, and the quest goes on. For the quest: merged, or triage closed the ticket.                               |
| `send`  | It goes to someone else, such as back to the builder.                                                                       |
| `ask`   | It waits for a person. Answer in the `ticket` window.                                                                       |
| `skip`  | Nothing more to do, on someone's decision: `closed`, `owner_no`, `research`, or `claimed` (another quest holds the ticket). |
| `stuck` | It stopped and did not guess. The word after it says why.                                                                   |

The quest asks a person eight kinds of question (`packages/pipeline/src/stages/pipeline/routes.ts`):

| Ask             | What it is about                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approve`       | The plan. Open questions in the plan are read here too.                                                                                                                                                                                         |
| `exam_merge`    | The exam's own pull request is open and its review passed, and rules are the person's call. The question says what the review met, and the head the checks passed at.                                                                           |
| `merge`         | The merge yes, after the push.                                                                                                                                                                                                                  |
| `step`          | A step ended on `ask`, and it may be run again.                                                                                                                                                                                                 |
| `rounds_spent`  | Review sent the build back too many times. `again` runs one more round; `stop` pauses.                                                                                                                                                          |
| `exam_touched`  | The builder changed the test writer's files. `builder_wrong` puts them back on the builder's work and runs the build there; `test_wrong` has the test writer write only them again, then the build goes on. Either adds one round to the bound. |
| `exam_conflict` | Main changed the test writer's files while the quest was stopped. `again` runs the test writer, then the build; `stop` pauses.                                                                                                                  |
| `spend`         | A step spent the limit it was given. The cost so far is beside the question. `more` runs the step again; `stop` pauses there.                                                                                                                   |

## When a quest is stuck

**A stopped quest goes on.** Typing the same line again restarts it from the step that broke. It
claims the ticket again, reads the ticket and main fresh, and runs no step that already ended done.
Only `done`, a `skip`, `stuck: not_yours` and `stuck: merged_elsewhere` are final: on those, typing the line again says how it
ended and runs nothing.

**Most of a step's outcomes do not stop the quest.** Each one has a row in
`packages/pipeline/src/stages/pipeline/routes.ts`. The row sends the work to the step that can fix
it, runs the same step once more, reads main or the ticket fresh, asks a person, stops or ends. For
example:

- Ship's `behind` at the merge: main is merged in, the checks run, the head is pushed, and ship runs
  again. Red checks there send the build round again.
- Ship's `no_review` at the merge: the review runs again, in the same round.
- A `once` row, such as ship's `merge_failed`: the step runs once more. The same word twice in a row
  stops the quest `stuck: step_stuck`.
- A step's `closed`: the quest reads the ticket. Still closed, it ends `skip: closed`. Open again, it
  pauses `ask: owner: paused` at that step.

A read that fails still stops the quest at once. Waiting on a service comes in self-fix PR 11b.

Stuck words come at two levels. The ticket shows both.

| Level                                  | Words                                                                                                                                                | Where                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| The quest, ten words                   | `not_yours`, `no_ticket`, `claim_held`, `step_failed`, `step_stuck`, `rounds_spent`, `sent_back`, `checks_not_run`, `checks_red`, `merged_elsewhere` | `stages/pipeline/outcome.ts`                    |
| One step, under a quest's `step_stuck` | A step's own word whose row stops, or a `once` word twice in a row, such as ship's `checks_stuck`, `merge_failed`, `merge_unknown`                   | That step's own outcome, in the line it printed |

A person's `no` or `stop` is a pause, not an end: the line ends `ask: owner: paused` (a `stop` on the
spent rounds ends `stuck: rounds_spent`), and the same line goes on where the pick goes.

1. Read both words on the ticket. The program's README says what each GitHub one means.
2. Fix what stopped it, if it needs fixing, then type the same line again. The ticket gets a
   `restarted` row: the step it goes on from, main then and now, the quest's head before and after,
   and the files where main's side won. If the step it goes on at comes after the build, code's checks
   run at the head first, and red ones send the build round again.
3. If main changed a file the quest also changed, main's side stands. A test writer's file asks you
   `exam_conflict`, and so does a test whose check no longer holds on main: `again` has the test
   writer write only those files again, then the build goes on. Any other file sends the build round
   again. A pull request already pushed takes main in by a merge. Its new head is pushed again before
   the merge question, after a fresh review if the old one does not stand there.
4. **Inside a live run nothing but ship merges.** If the quest cannot go on, what is left is a by-hand
   change, under [the by-hand rule](../../AGENTS.md#how-a-change-lands): the owner's yes, green CI,
   and an agent merges. The other choice is a new ticket. Say exactly what is left:
   a claim, a branch, a pull request.
5. Log it in `field/`. A stuck quest teaches as much as a merged one.

## What to report

The same day, in your report:

- **The quest as a whole:** `ticket` as `<owner>/<repo>#117`, `pr` as the PR it opened (or `null`), and when
  it started and ended.
- **One line per agent run.** Its `why` starts `pipeline, tracker ticket 117, <step>:`, so it cannot be
  taken for an older run with the same number.
- **The numbers:** the quest prints them for each step and keeps them on the ticket.
- **Dollars:** `gpt-6-astra` has no known price, so the app's cost reads zero for it. Give the cost for
  Claude only, and say the Codex dollars are unknown.
- **One line per thing** that broke, cost too much, needed a person or worked well.
- **Say which parts were which:** the quest and step machines were this repo's machine; the agents were
  Codex and Claude; today's fabrika, the older pipeline, ran none of it.

## What this cannot tell us

- How a real run on real GitHub goes. The quest's GitHub path has run only over a stand-in `gh`.
- Which steps fail first. Ticket 117 is the first measure, so expect this page to change after it.
