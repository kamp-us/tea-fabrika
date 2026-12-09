---
summary: "q11: the text (or agent-handed flow data) is the truth while authoring, the checked flow data pinned by hash is the truth of a run's definition, and one append-only record is the truth of a run's history; the parse tree, one stamped analysis, completion, the graph, the timeline and replay are all derived from those three; moderate certainty."
---

# q11. How the tools fit together, and what is the source of truth

Systematic review answer, written 2026-12-08. Built on the two gap reads
[flow-gap-graphroundtrip.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-graphroundtrip.md) and [flow-gap-replayfold.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-replayfold.md), and on
[flow-interactive.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-interactive.md), [flow-parsing.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-parsing.md), [flow-editorlib.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-editorlib.md),
[flow-provenance.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-provenance.md), [flow-cutstep.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-cutstep.md), [flow-normalform.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-normalform.md),
[flow-diagplace.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-diagplace.md), [flow-namedkeys.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-namedkeys.md), [flow-shells.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-shells.md) and the
[index](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-language-index.md). **Every spelling here is a placeholder.** The settled rulings in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) were read first; none
is overruled. No model ran: $0.00.

## Question

How should the parser, line editor, completion, the text and graph views, and traces and replay work together, and what
is the source of truth?

## Answer

1. There are three truths, one per moment, and nothing else is a truth. **While authoring:** the text in the buffer or
   file (or flow data, when an agent hands it over). **For a run's definition:** the checked flow data, pinned by
   sha256 over its normal form. **For a run's history:** one append-only record per run, written by the flow program,
   record entry first, then sends.
2. Everything else is derived and can be thrown away: the parse tree, one stamped analysis, highlight, ghost text, the
   menu, diagnostics, the graph, the timeline, spans, `why` (placeholder), replay and fork.
3. The parser is hand-written, never fails, returns a lossless tree plus errors, and reruns on the whole line at every
   keystroke. Its set of expected tokens feeds the error message, completion and the `complete`, `incomplete`, `wrong`
   state, so the three cannot disagree.
4. One analysis, stamped with the buffer version and the declaration digests it was computed from, feeds every surface.
   A stale verdict or diagnostic is dropped; a stale menu may stay on screen but is never acted on.
5. The graph is a read-only view first. A graph edit, when it ships, is a named, set-shaped operation keyed by name that
   becomes a span edit on the text, is refused if the checker rejects it, and never reprints a node.
6. Graph, diagnostics and trace entries share one identity: a keyed JSON Pointer into flow data (`/steps/c/on/red`).
   A column is a view, converted at the edge.
7. Views of a run read the record and never call the step function. Only `replay` (a drift check) and `fork` (copy up to
   a hearing, then run on live) call it. Replay is an audit tool, never part of boot; boot stays on States.

**Certainty: moderate.** The core of items 1, 4 and 5 (text is the truth, edits obey the lens laws, stale results are
known) has two or more independent grade A to C sources that agree, and the load-bearing claims were checked against
their sources below, so that core alone would be high. The whole answer is moderate because replay and fork rest on our
own scratch run with a step function written for the run (grade B, one source), the line editor on one small build, and
one design conflict (record against States, C63) is still open.

## Evidence

Grades: A formal or spec text, B source read or our run, C controlled study, D official docs, E practitioner report.

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | The language server is authoritative for file contents at rest; the server diffs graph edits against the file and emits `text/applyEdit`. A live session's shared document is authoritative only while it is live | [Enso ydoc-server notes](https://github.com/enso-org/enso/blob/develop/app/ydoc-server/CLAUDE.md) | B | flow-interactive.md | steal |
| 2 | Live sync diffs the text, maps old spans through the diff, then matches moved subtrees by hash; ids stored by (offset, length) at rest are found only on an exact match | [Enso syncToCode.ts](https://github.com/enso-org/enso/blob/develop/app/ydoc-shared/src/ast/syncToCode.ts), [metadata.rs](https://github.com/enso-org/enso/blob/develop/lib/rust/parser/src/metadata.rs) | B | flow-gap-graphroundtrip.md | steal the diff, avoid offsets |
| 3 | A view and its edits obey GetPut and PutGet | [A Language for Bi-Directional Tree Transformations](https://www.cs.tufts.edu/~nr/cs257/archive/benjamin-pierce/lenses-full.pdf) | A | flow-interactive.md | steal |
| 4 | Edit lenses: what one side does not share lives in a complement; an edit may be undefined (refused); overwrite edits repeat harmlessly | [Edit Lenses](https://repository.upenn.edu/cis_papers/677) | A | flow-gap-graphroundtrip.md | steal |
| 5 | Parse then patch the original text through origin links keeps layout; comments bind to nodes by layout pattern; the authors say no rule handles every comment | [An Algorithm for Layout Preservation in Refactoring Transformations](https://eelcovisser.org/publications/2011/JongeV11.pdf) | A | flow-gap-graphroundtrip.md | steal, with its limit |
| 6 | A token owns trailing whitespace and comment up to the first end of line; removal keeps no trivia unless asked | [Roslyn Lexer.cs](https://github.com/dotnet/roslyn/blob/main/src/Compilers/CSharp/Portable/Parser/Lexer.cs), [SyntaxRemoveOptions.cs](https://github.com/dotnet/roslyn/blob/main/src/Compilers/Core/Portable/Syntax/SyntaxRemoveOptions.cs) | B | flow-gap-graphroundtrip.md | steal |
| 7 | 1,315 accepted span edits on the 13 reference lines in 5 text shapes: 0 PutGet failures, 0 "twice equals once" failures, 945 no-ops gave 0 edits; inserting before a neighbor's trailing comment moved it in 155 of 789; reprinting lost every comment (39 of 39 texts); deleting the entry statement by hand left the checker silent on 9 of 13 | scratch run on the [prototype fabsh parser](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/fabsh/parse.ts) | B | flow-gap-graphroundtrip.md | steal span edits, open on the entry |
| 8 | A projectional (structure) editor showed 14 usability issues; 21 professionals found it efficient but slow to learn; about half the issues are mitigable | [Towards User-Friendly Projectional Editors](http://gsd.uwaterloo.ca/sites/default/files/2014-sle-projectional.pdf) | C | flow-interactive.md | avoid as the main editor |
| 9 | A completion result is `Fresh`, `Stale` (with the buffer and cursor it was computed for) or `Pending`; a stale menu stays on screen, "shown, never decided on" | [reedline completion/base.rs](https://github.com/nushell/reedline/blob/main/src/completion/base.rs), [menu_functions.rs](https://github.com/nushell/reedline/blob/main/src/menu/menu_functions.rs) | B | flow-interactive.md (corrected in review) | steal |
| 10 | A server may answer `ContentModified` when the document changed under a request; diagnostics may be pushed or pulled | [LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) | A | flow-interactive.md | steal |
| 11 | Four code completeness replies: complete, incomplete, invalid, unknown; incomplete prompts for another line | [Jupyter messaging, code completeness](https://jupyter-client.readthedocs.io/en/stable/messaging.html#code-completeness) | A | flow-parsing.md | steal |
| 12 | A parser records the set of tokens it expected at a failed check | [rustc token_type.rs](https://github.com/rust-lang/rust/blob/master/compiler/rustc_parse/src/parser/token_type.rs) | B | flow-parsing.md | steal |
| 13 | Prototype parser, no recovery: 65 microseconds for the 114-character settled line, 2.7 ms for a 5,017-character script; reparse the whole line each keystroke | [prototype fabsh parser](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/fabsh/parse.ts) | B | flow-parsing.md | steal, recovery speed open |
| 14 | One declaration (an extern signature) drives parse-time type checks, completion and highlighting | [Nushell externs](https://www.nushell.sh/book/externs.html) | D | flow-shells.md | steal |
| 15 | No meaningless editor states: holes give every state a type; running around holes is safe only in a pure language | [Live Functional Programming with Typed Holes](https://arxiv.org/abs/1805.00155) | A | flow-interactive.md | steal the checking half |
| 16 | A pure line-editor core (step, render) with four slots on Effect Terminal ran: 237 lines, 12 unit tests, tmux at 80 columns, headless row checks | [Effect Terminal.ts](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/Terminal.ts) plus the file's build | B | flow-editorlib.md | steal |
| 17 | Ghost text is accepted by Right or End, a token or all; Enter does not accept it | [fish interactive docs](https://fishshell.com/docs/current/interactive.html) | D | flow-editorlib.md | steal |
| 18 | "A trace is ... a view constructed from the received spans" | [OpenTelemetry trace data model v1.63.0](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/data-model.md) | A | flow-provenance.md | steal |
| 19 | The Web UI shows one history as Timeline, All, Compact and JSON; import does not replay code; replay is a test and CI tool over recorded histories | [Temporal Web UI](https://docs.temporal.io/web-ui), [Go testing suite](https://docs.temporal.io/develop/go/best-practices/testing-suite) | D | flow-gap-replayfold.md | steal |
| 20 | Fork copies inputs and steps up to a chosen step and runs on under a new id, possibly on a new version | [DBOS workflow management](https://docs.dbos.dev/python/tutorials/workflow-management) | D | flow-gap-replayfold.md | steal |
| 21 | Folding a reference step function over 2,005 recorded histories (38,650 entries): 0 mismatches comparing a projection, 2,005 of 2,005 false drifts comparing whole entries; 9 of 9 forged runner bugs caught; memory diverged before any move in 195, 102 and 451 histories of three bugs; views read from entries matched the fold at 22,436 hearing boundaries | scratch run on flow data from the [prototype checker](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/fabsh) | B | flow-gap-replayfold.md | steal, audit only |
| 22 | Record entry first, then sends, as a plain append: in 128 crash-cut tests record and States stayed within one step and no send lacked an entry; sends-first missed a move in all cuts | [Program recovery laws](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/recovery.test.ts) (method) plus the file's scratch tests | B | flow-cutstep.md | steal |
| 23 | Pin is sha256 over RFC 8785 bytes; 13 of 13 lines kept the hash with routes reversed or comments added; reversing statements changed the entry in 13 of 13 | [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.txt) plus the file's run | A | flow-normalform.md | steal, entry open |
| 24 | Ranges have an exclusive end and an empty range is an insertion point; the same spot is a different column in UTF-16, code points and bytes | [SARIF 2.1.0, 3.30](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html) | A | flow-diagplace.md | steal |
| 25 | Keyed pointers name the same thing after an edit (0 of 80 moved), positional ones do not (5 of 80) | [RFC 6901 JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) plus the file's run | A | flow-namedkeys.md | steal |

## What we verified

I picked the claims the answer leans on most and read each primary source myself on 2026-12-08.

1. **Text is the truth at rest, graph edits go back as text edits (Enso).** Held. The notes say "The LS is authoritative
   for file contents at rest" and the server "emits `text/applyEdit`". One nuance the earlier file left out: the same
   line says the shared live document "is authoritative only while a session is live". For a single-person terminal,
   that is the buffer; for two editors at once, it is open. Source:
   [Enso ydoc-server notes](https://github.com/enso-org/enso/blob/develop/app/ydoc-server/CLAUDE.md).
2. **A stale result is stamped and the line "moved on" (reedline).** The stamp held: `CompletionOrigin` holds the buffer
   and cursor, and the comment says results for another origin "no longer describe it". The claim that reedline
   **drops** a stale result did **not** hold. `Stale` is "best-effort results while computation is in flight", and the
   menu keeps stale values on screen, "shown, never decided on". I fixed flow-interactive.md lesson 2 and marked it
   "corrected in review". Sources: [base.rs](https://github.com/nushell/reedline/blob/main/src/completion/base.rs),
   [menu_functions.rs](https://github.com/nushell/reedline/blob/main/src/menu/menu_functions.rs).
3. **Four validator answers (Jupyter).** Held: complete, incomplete, invalid, unknown, and incomplete "should prompt for
   another line". One difference to keep in mind: Jupyter sends invalid code to run "so that the user sees the error
   soonest". We must not: a `wrong` line shows its error and never runs. Source:
   [jupyter_client messaging.rst](https://github.com/jupyter/jupyter_client/blob/main/docs/messaging.rst).
4. **A trace is a view of the received spans (OpenTelemetry).** Held, word for word. Source:
   [trace data model v1.63.0](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/data-model.md).

## Conflicts

**Resolved here.**

- **Replay against decision 0004 ("no replay" at boot).** Resolved: replay is an audit tool, not boot. The replay run
  shows a changed runner can leave memory different while every move still matches (195, 102 and 451 histories), so a
  move check cannot vouch for memory built by folding. Boot keeps installing States. 0004 and effect-workflow.md lesson 5
  stand. Moderate.
- **Hash order against print order** (flow-parsing.md P9, P10 against flow-normalform.md P5). Resolved for normalform,
  and the graph run backs it: edits are span edits, never a reprint (reprinting lost every comment), so print order
  never needs to match hash order. flow-parsing.md was not updated.
- **Terminal editor cost** (flow-interactive.md P6, 14 hours, 50%, against flow-editorlib.md, 8 hours, 75%). Resolved
  toward flow-editorlib.md: it built one; the other is an estimate with no library read.
- **What a record entry holds** (provenance P2's `sent.result` against cutstep lesson 4). Resolved toward cutstep; the
  replay run agrees (the fold never needs it, and it differs on a rerun).
- **Live graph as a fold to the head** (provenance P4) against **a read of the head** (replayfold P1). Resolved toward the
  read: the entry carries the fields, so views survive a runner upgrade.
- **Stale results dropped or shown** (new, from verification). Resolved: verdicts and diagnostics for an old version are
  dropped (a stale "proved" beside new text misleads); a menu may keep stale items but never accepts one.

**Open.**

- **C63, record or States for a run's memory.** The settled notes list "memory is States" as a lean, not a ruling.
  cutstep and recordtxn say the record is the truth and States a cache that stops on disagreement (65%). Owner decision 2.
- **C68, the entry step by position** against the settled "nothing goes by position". The graph run adds: careful ops
  never moved it (670 of 670, 390 refused), but outside edits change it silently. Owner decision 1.
- **A spelled hole `_`** against the settled "one syntax, the most explicit one, with no shortcuts". Owner decision 3.
- **C62, where a failure's place lives**, and **C65, the column unit.** Both camps agree a stored place is a pointer plus
  the flow hash and a column is shown at the edge, which is all this answer needs. The settled ruling "a line typed into
  fabsh, with a column" is kept: the column is the shown form. The unit stays a build detail; write it down.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **Three truths, all else derived.** Authoring text (or agent flow data); checked flow data pinned by hash for a run;
   one append-only record for a run's history. No view writes to any of them except through its own path (a span edit,
   a check, a record append). High on the authoring and run-definition parts; moderate on the record part (C63).
2. **The parser never fails and reruns whole.** Lossless tree plus errors every time, brackets paired, recovery inside
   blocks; reparse the whole line each keystroke, no incremental parser. One expected-token set feeds the message,
   completion and the state. Moderate (speed with recovery on is not measured).
3. **Three line states: `complete`, `incomplete`, `wrong`.** No red for `incomplete`; Enter on `incomplete` adds a line;
   Enter on `wrong` shows the error and never runs. High on the states; moderate on the keys.
4. **One stamped `Analysis` feeds every surface.** Stamp it with the buffer version and declaration digests. Drop a stale
   verdict or diagnostic; let a menu show stale items without acting on them. Cheap checks per keystroke, the search
   on a pause or Enter. High on stamping (reedline B, LSP A); moderate on the show or drop split.
5. **One declaration drives check, highlight and completion.** Completion after `->` asks the route rule, groups by fit
   and says how many it hid. Moderate.
6. **The line editor is a pure core (`step`, `render`) on Effect Terminal, built in house,** with four slots (validator,
   highlighter, hinter, menu) and a plain mode. Ghost text is one line; Enter never accepts it; only Enter, Ctrl-J and
   Alt+Enter are newline keys. Moderate.
7. **The graph is read-only first,** `view(flowData, sourceMap, runState?)`, with the draft and a pinned run drawn as
   two separate states, never merged. Layout is derived, orientation kept, no stored positions in v1. Moderate on the
   model, low on the layout trick.
8. **A graph edit is a named, set-shaped op keyed by name** (`addRoute` means "this send exists", `setCap` means "the cap
   is 3"), returning span edits or a refusal; the checker is the last gate and its diagnostic shows on the edge. Never
   reprint a node. Ship the property tests with the ops: no-op makes no edit, twice equals once, PutGet, comment set
   kept, entry never moved, plus three deliberate faults that must fail them. High on the laws; moderate on cost.
9. **Comment ownership is Roslyn's rule:** a token owns what follows it to the end of its line; an insert goes after the
   neighbor's trailing comment, on a new line if that comment ends the file. Moderate (the source paper says no rule
   handles every comment).
10. **One identity across views:** a keyed JSON Pointer into flow data names a step or route for the graph, a
    diagnostic and a trace entry; a stored place is pointer plus flow hash, a column is converted at the edge. Editor
    notes, if they ever exist, are keyed by that pointer and found again after an outside edit by a text diff checked
    against the name, asking when the two disagree. Never offsets. Moderate.
11. **An edit never reaches a running flow.** It makes new flow data with a new hash; a run moves only by an explicit,
    recorded migrate. High.
12. **Views of a run read the record, never the step function.** Live graph, timeline, scrub and `why` read entries
    (route uses, round, waits, end). Moderate.
13. **`replay` and `fork` are the only callers of the step function, and only on request.** Replay folds over outside
    entries, compares a projection (outcome, route, uses, sends as a set), never sends, and reports the first
    difference as one diagnostic with a record place. Fork copies entries to a hearing boundary and runs on live; it
    refuses a cut inside a hearing. The fold's clock throws on a read. Keep one golden history per behavior in CI
    (a timer, a migrate, a join each catch bugs no other history does). The record carries the flow hash, runner
    version and behavior flags at the start, and per move the outcome, route and uses. Moderate.

## Decisions only the owner can make

1. **Keep "the first statement is the entry" and warn when a text's first step differs from the pinned run's?**
   Recommend yes, 55%. Why: a spelled `start` adds a word the 15-minute bar has little room for, and the warning
   catches the silent case (9 of 13 deletions, 13 of 13 pastes). Cost: it is the one thing that still goes by position,
   against the settled "nothing goes by position", so it needs your word either way.
2. **Is the record the truth of a run's history, with States as the boot cache that stops with a diagnostic when they
   disagree?** Recommend yes, 65%. Why: every view, replay and fork read the record, and the record-first runs kept
   both within one step on every crash cut. Boot still uses States, so 0004 holds. It touches the lean "memory is
   States", which is not a ruling.
3. **Allow a spelled hole `_` in drafts, never run?** Recommend no for v1, 60%. Why: the settled "no shortcuts" stands,
   and the parser's zero-width missing token already makes an unfinished line a legal `incomplete` state. Revisit when
   graph editing ships, since `fillHole` round-tripped 445 of 445 and a dangling graph edge needs some text form.

## What would change this answer

- A replay of a **real** runner's record (Effect, Schema decoding, the Ledger) that drifts with no code change: replay
  would need a looser compare or would drop out of v1.
- A first-contact trial where people learn faster from the graph than the text: the graph would need editing in v1.
- Long scripts with repeated parts where the diff-plus-name match ties often: editor notes would need stored ids.
- Parser speed with recovery on above one screen frame (about 16 ms at 60 Hz) for a long script: an incremental parser would come back.
- An owner ruling that the record and States must never be compared: rule 1's record part and decision 2 change.
- A screen reader trial that fails the ghost text or the graph's text projection (q11's third gap was not read).

## Limits

- Replay was run with a step function written for the run, not the real runner; nothing here proves the real one is
  deterministic.
- The graph edit run used 13 short reference lines by one author, machine-made outside edits, one op at a time, no
  `setMap`, no batch, no two editors at once.
- The line editor is one small build; Windows, screen readers and feel were not tested.
- The graph layout claim is one flow, one library version and an invented metric.
- No controlled study (grade C) covers completion, ghost text or a graph view for a small typed line language; the
  accessibility gap read was not done, so the plain mode and text projection are untested.
- Costs are estimates from scratch code, not builds with review.
- I verified four claims at their source; the rest are taken from the files as written.
