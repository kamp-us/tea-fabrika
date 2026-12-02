---
summary: PROTOTYPE, never merged. A rough event board of two real Fabrika runs (the scripted desktop ticket and the live run on Demlik), each event with its command, actor and owning context, marking where a word crosses contexts or means two things.
---

# PROTOTYPE: event board of two real Fabrika runs

Throwaway. It lives on a branch that is never merged. It answers
[Event Storm two real Fabrika runs: do the context borders hold?](https://github.com/kamp-us/tea-fabrika/issues/3163),
on the map [Fabrika's own words](https://github.com/kamp-us/tea-fabrika/issues/3159).

**Both runs are today's version** (`packages/`, `programs/`, `apps/`). `next/` has no ticket pipeline or tracker code
yet, so the board tests the contexts on the [glossary map](../glossary/GLOSSARY-MAP.md) against real events, and then
asks which `next/` folder would carry each event.

Sources:

- **Run A, the scripted desktop ticket:** [PR 259](https://github.com/kamp-us/tea-fabrika/pull/259) and its write-up,
  experiment 175 (`experiments/175-pipeline-v0.md` at commit `d505c6f7d`). Fake agents, real git, a local code host.
- **Run B, the live run on Demlik:**
  [experiment 85](https://github.com/kamp-us/tea-fabrika/blob/c01c284dee198268da5ffa2f5f6d3be5b1012fe6/experiments/85-first-real-lane.md),
  run 1, which stopped at the review. Its "Second run" section, which merged through the queue, is used only in
  B-extra, marked as such, because it is the only real evidence for the Delivery border.
- **The facts each event wrote:** `packages/pipeline/src/tickets/ticket.ts` (today's version).
- **The words that exist:** [the next/ words inventory](https://github.com/kamp-us/tea-fabrika/blob/umut/research-next-words/.kalfa/research/next-words-inventory.md)
  and each kalfa `GLOSSARY.md`.

Marks in the last column: **holds** (one context, its own word), **hand-off** (the event passes from one context to
another and the map has a line for it), **leak** (a word crosses contexts with no map line, or one word means two
things here).

## Run A: the scripted desktop ticket

| # | Event (past tense) | Command | Actor | Context | Words and borders |
|---|---|---|---|---|---|
| A1 | Ticket filed (`filed` on `tracker/ticket/1/inbox`) | file a ticket | person (the test) | Tracker | **leak: inbox.** The ticket's stream is a process "inbox"; Program avoids mailbox for **Input**, and `next/programs/inbox` is email-recovery notices. Also **fact** for every entry, which the Ledger avoids. |
| A2 | Lane started from one typed line (`pipeline --ticket 1`) | type a line in a tile | person | Clients and Frame, then Pipeline | **leak: line.** A tile's output row has the `line ` prefix; `next/programs/pipeline` calls its queue a line; libfabrika's Ledger calls a new entry a `Line`. Three things. |
| A3 | Triage started and ended (`started` with harness, model, brief, trace; `ended` with outcome) | the lane runs a step | agent (fake Codex) through a harness | Pipeline; Agents; Telemetry | hand-off holds for Agents (harness, model) and Telemetry (trace stamp). **leak: run.** `run: "r-7"` is a bare "run", which the map bans. **leak: step.** The code says stage, the map says step, and Program's **Step** is one message handled. |
| A4 | Plan written (`planned`, version 1, tasks) | plan step | agent | Pipeline | **leak: plan.** `next/programs/pipeline/src/Change.ts` `Plan` is checks per kind, a Delivery thing. |
| A5 | Plan ask raised (`asked`, picks approve/no) | plan step ends with an ask | Pipeline code | Pipeline writes, Tracker shows | hand-off holds ("the pipeline asks; the tracker shows"). **leak: ask.** Agents' ask and Tracker's ask have a map line; libfabrika's `Hands` `Ask` (a deferred tool, inventory) has none. |
| A6 | Person approved the plan (`answered`, pick approve, text hash) | click in the ticket window | person | Tracker (window is Clients and Frame) | holds. Writing the plan did not approve it ([decided](https://github.com/kamp-us/tea-fabrika/issues/3088#issuecomment-7308528541)). |
| A7 | Exam skipped, in writing (`ended`, outcome skip) | exam step | Pipeline code | Pipeline | holds, own word. |
| A8 | Tests written in the box | test-writer step | agent, in a sandbox | Pipeline; Program (the box) | holds. Code quality's **laws** are the tests; Delivery never says law (map line). |
| A9 | Change built; `[build] checks` run at head (`checked`) | build step | agent, then code | Pipeline; Source control (commits) | **leak: build.** Pipeline's build step, the `[build] checks` it runs, CI's **Build** (one CI execution for one commit), and libfabrika's `Built` (a code bundle). Four things, no map line. |
| A10 | Mutant survived; sent back to the test writer (`ended`, send) | mutation step | Stryker, under the app's host | Pipeline; Code quality | **leak: host.** "The app's host" runs programs; Code hosting owns **Host**; the run also has a "local code host". |
| A11 | Change reviewed (`reviewed`, met of criteria, findings) | review step | agent (fake) | Pipeline | **leak: review.** The map gives **review** to Code hosting (approve, ask for changes); Pipeline's review step is an agent judging criteria. Map's line "its review step's pass goes to Delivery as an approval" names the step but no line says the two reviews differ. |
| A12 | Branch pushed; pull request opened on the local host (`pushed`) | push step | Pipeline code | Source control, then Code hosting | hand-off holds (push is git's; a change request is Code hosting's). |
| A13 | Pull request seen open (`pr` fact) | the small watcher polls | watcher (code), never the lane | Code hosting into Tracker | **leak: watcher.** Program's **Monitor** avoids watch; here a watcher is a poller of the code host. The write rule holds: only the watcher may write `pr`. |
| A14 | Merge ask raised (`asked`, "merge local:example/lane/pull/1") | lane asks | Pipeline code | Pipeline writes, Tracker shows | holds, as A5. |
| A15 | Person said yes to the merge (`answered` with head) | click | person | Tracker, used as Delivery's approval | **leak: approval.** One click is Tracker's answer and becomes Delivery's **Approval**. The map covers only "review pass goes to Delivery as an approval". A host rule that wants a Code hosting review refuses this yes (PR 259, "what a first real run needs", item 5). Three contexts on one click. |
| A16 | Merged: ship fast-forwarded onto main (`merge: done`) | merge step | Pipeline code (ship) | Pipeline, doing Delivery's work | **leak: border.** The map says Pipeline "has no land step" and Delivery lands. This run lands inside the lane, and says "merged", which Delivery avoids. |
| A17 | Ticket done (`done: PR #1 merged`), read off the `pr` fact | fold | code | Tracker | holds. |
| A18 | Lane stopped mid-build (`stopped`, resume build) | close the runs window twice | person | Clients and Frame, then Program, then Pipeline | holds for the window-to-process hand-off. |
| A19 | Lane typed again and went on (`restarted`, from, onto) | type the line again | person | Pipeline | **leak: restart.** Pipeline's restart goes on from a step on a fresh main; Program's restart is the same process starting again. Map has no line. |
| A20 | Trace shown: 37 spans and "the job's name" | open trace window | person | Telemetry, shown by Clients and Frame | **leak: job.** Telemetry's `JobRecord` and CI's **Job** (a piece of a build). |

## Run B: the live run on Demlik (run 1)

| # | Event (past tense) | Command | Actor | Context | Words and borders |
|---|---|---|---|---|---|
| B1 | Settings written (`own`, `rubrics`, `ship = "write"`, budget, rounds) | write `tsh.toml` | person | Configuration | holds. `own` is a list of host accounts (Code hosting), read as a setting: fine. |
| B2 | Lane started (`operate ticket=<url>`, `TSH_TRACE=1`) | type one line | person | CLI-like shell, then Pipeline; Telemetry by environment variable | holds. |
| B3 | Ticket read: state, title, body, labels (one GraphQL read) | build's ticket read | program | Code hosting's **Issue**, read as Pipeline's ticket | **leak: issue vs ticket.** Code hosting has **Issue** (`_Avoid_`: ticket, Tracker's). Pipeline works on a ticket. The map has no line for where an issue becomes a ticket, and Tracker has no `/github` entry point the way Conversation does. |
| B4 | Gate passed on `ready-for:agent` | build's gate | program | Pipeline reading a label | holds; the other labels were fetched and never read. |
| B5 | Copy made: clone, worktree `build/710`, install | copy | program | Source control | holds. |
| B6 | Builder ran 14 turns and handed back a form | build step | agent (Agent SDK) | Pipeline; Agents | holds. **Turn** is Agents' sense here. |
| B7 | Branch pushed; pull request 713 opened | push, open | program, as the person's host account | Source control, then Code hosting; Identity | hand-off holds if the program **acts for** the human ([decided](https://github.com/kamp-us/tea-fabrika/issues/3088#issuecomment-7308528541): the program opened it, not the agent). |
| B8 | Checks waited on: 16 reads until both CI runs were green | review waits | program | Code hosting's checks; CI's builds | hand-off holds ("CI's builds show on the host as checks"). "green" is a word Delivery avoids. |
| B9 | Reviewer ran 5 turns and handed back a form | review step | agent | Pipeline | holds, with A11's review leak. |
| B10 | Form refused (`stuck:draft_failed`) | `readForm` | program | Pipeline | **leak: draft.** The outcome name says draft for a review form; Code hosting's **Draft** is a change request not yet called done. |
| B11 | Review ended stuck; loop ended `stuck:review` after 1 round; tidy-up cleared kept state | loop ends | program | Pipeline; Program (state) | **leak: step.** The problems were dropped from operate's `step` record, a Pipeline record, not Program's step. |
| B12 | No verdict posted | (nothing ran) | none | Pipeline | **leak: verdict.** Pipeline's verdict is a review's pass or fail per kind; Delivery's and CI's **Verdict** is passed or failed checks; `next/programs/pipeline` has green, red, pending, lost. A missing verdict is not a rejection ([decided](https://github.com/kamp-us/tea-fabrika/issues/3088#issuecomment-7308528541)). |
| B13 | Same head reviewed again, read-only ($0.43): clean, one finding | run `review` by hand | person, then agent | Pipeline | holds. |
| B14 | What to do with 713 left to a person | none | person | no context | gap: no ask was raised, so Tracker never saw it. |

## B-extra: the second run's ship (past 3087's stopping point, same file)

| # | Event | Actor | Context | Words and borders |
|---|---|---|---|---|
| X1 | Repo rules read at the base branch (`CLAUDE.md`, `AGENTS.md`) into both briefs | program | Records | holds: Records is "the docs a repo's agents read". **leak: rule.** "The repository's own rules", `from: rule`, against Code quality's **Rule** and Code hosting's ref rule. |
| X2 | Verdict comments posted (review-code FAIL, review-doc PASS) | program | Code hosting **Comment**; Pipeline | holds as a comment (one write, no marker); the verdict leak again. |
| X3 | Reviewer's two notes filed, then lost (`kept`, then the tidy-up) | program | Pipeline | **leak: note.** Transport's **Note**; checklist's note. |
| X4 | Pull request added to GitHub's merge queue; queue merged it; issue 710 closed | program (ship), then GitHub | Pipeline asks the host to land | **leak: border.** The map says Delivery lands with git and never asks the host to merge (decision 0060). This run landed through the host's queue, from inside the lane. |

## What the board says

- **Borders that held:** Agents (harness, turn, session), Source control (clone, branch, push, commit), Code hosting
  (change request opened, checks, comments), CI (builds shown as checks), Configuration (`tsh.toml`), Records (repo
  rules read at the base), Telemetry (trace and spans), and Identity's writer kinds (`answered` is a person's only;
  `pr` is the watcher's only).
- **Three borders leak:**
  1. **Pipeline and Delivery.** Both runs land inside the lane (A16, X4). The map's "Pipeline has no land step" is
     designed, not built. And `next/programs/pipeline` is a merge queue: Delivery's subject under Pipeline's name.
  2. **Tracker and Code hosting.** Run B's ticket is a host **Issue** (B3). Nothing on the map says where an issue
     becomes a ticket. Conversation has `/github` providers; Tracker has none.
  3. **Tracker, Delivery and Code hosting on one yes.** A person's answer to a merge ask (A15) is used as Delivery's
     approval, and a host rule wanting a host review refuses it. The map has no line for it.
- **Words that cross with no map line:** build (4 meanings), verdict (Pipeline's third), step (Pipeline's and
  operate's record vs Program's), review (Pipeline step vs Code hosting), restart, draft, inbox, line, job, watcher,
  rule (a third meaning), host (the app's host), note, ask (libfabrika's hands ask), plan (next/ pipeline's), and the
  bare "run" and "fact" the map already steers away from.
- **Not tested by either run:** the door, presence, Rooms, packs and settings. Neither run went through a gateway, a
  room or a client connecting.

## What this cannot tell us

- These are today's version's events. Where `next/` will carry each one is a lean; `next/` has no ticket pipeline or
  tracker code to check.
- Run A's agents were scripted and its code host was local. Its events are real code paths, not real agent behavior.
- Run B stopped at review; its ship and merge events come from the second run in the same write-up, past the
  stopping point the family map chose for newcomers.
- Each "leak" is a word read from code, records and write-ups, not a bug anyone hit. Whether each one needs a rename
  or only a map line is for the word-list tickets.
