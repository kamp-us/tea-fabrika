---
summary: How @kalfa/flow types and reports failures, at check time (one diagnostic per mistake with a stable code, a place with an exclusive end, numbered labels, and a safe `fix` apart from a `suggest` list) and at run time (reserved routable answers, an unrouted reserved answer stops the run and names the step, blame on the writer, a closed `error` kind list), with three load-bearing claims checked against their sources.
---

# q06: How failures are typed and reported

Systematic review answer for q06. Built on the files the map names and the gap read
[flow-gap-failureclass.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-failureclass.md). Every spelling below is a placeholder. Read and checked on
2026-12-08. No model was run, so this file cost $0.00.

## Question

How are failures typed and reported, at check time (diagnostics: codes, places, labels, fixes) and at run time
(reserved answers, blame, unrouted answers)?

## Answer

**Certainty: moderate overall.** The check-time shape is high. The run-time stop rule is high. The fix split, the
`error` kinds, the cap answers and how agents repair lines are moderate or low.

1. **Check time: one diagnostic per mistake, through `@kalfa/diagnostics`.** Each has a stable code with the settled
   `fabsh/` prefix, a severity, a place, a message and a hint. The parser never fails, and a damaged route counts as
   routed (a hole), so one mistake gives one diagnostic, not a cascade. Warnings print only when there are no errors.
2. **A place has a start and an exclusive end; an empty range is an insertion point.** It is either the settled kind, a
   line typed into fabsh with a column (plus the new end), or a JSON Pointer into flow data for a flow handed over as
   data. Extra places are a list of labeled places, numbered by list position. High (three specs agree, checked).
3. **Fixes are split by structure.** A `fix` (at most one, safe to apply unread) and a `suggest` list (check first).
   "Safe" means the flow data hash does not change, so most fixes will be `suggest`. Moderate.
4. **Run time: every way a step can end is a named case.** Program-declared failures are output cases. The flow adds
   reserved answers (`down`, `timeout`, `limit`, `over`, `error`, `gap`, `drift`). Only `error` carries a kind, from a
   closed list, each kind with a default retry class. Programs may not declare a reserved answer. Moderate.
5. **An unrouted reserved answer stops the run loudly and names the step.** Step Functions' spec does the same; BPMN's
   silent "unresolved" case is the one to refuse. High.
6. **Blame lands on the writer.** Messages carry no functions, so a checked line cannot be blamed. A bad answer is the
   writer's `error` with reason `bad-answer`; a refusal at the reader's door is `bad-input` and names both hashes. Not
   built yet: today `Process.send` does not check a message against the target's inputs. Moderate.
7. **Still open:** whether a declared answer with no route is an error or a warning (an owner call), one cap answer or
   three, and how much structured fixes help agents (one small pilot only).

## Evidence

Grades as the brief defines them. Stance is steal, avoid or open.

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | A range has a start and an exclusive end; an empty range is an insertion point | [LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/), [SARIF 2.1.0 3.30.2](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html), [rustc JSON](https://doc.rust-lang.org/rustc/json.html) | A | flow-diagplace.md | steal |
| 2 | The column unit differs by spec (UTF-16, code points, bytes); one emoji line gave 46, 45 and 48 | same three specs, plus a Node run | A, B | flow-diagplace.md | open |
| 3 | A place in JSON data is a JSON Pointer; JSON Schema's error output uses one | [RFC 6901](https://www.rfc-editor.org/rfc/rfc6901), [JSON Schema 2020-12 core](https://json-schema.org/draft/2020-12/json-schema-core) | A | flow-diagplace.md | steal |
| 4 | One diagnostic carries a primary place plus related labeled places | [LSP 3.17 DiagnosticRelatedInformation](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/), [rustc dev guide, Diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html) | A, D | flow-diagplace.md | steal |
| 5 | Safety of a fix is stated by the producer, conservatively, in four levels | [rustc_lint_defs Applicability](https://github.com/rust-lang/rust/blob/master/compiler/rustc_lint_defs/src/lib.rs), [rustc dev guide](https://rustc-dev-guide.rust-lang.org/diagnostics.html) | B | flow-diagplace.md | steal |
| 6 | `fix` and `suggest` are two fields: fixes must not change runtime behavior, suggestions are applied by hand | [ESLint custom rules](https://eslint.org/docs/latest/extend/custom-rules) | D | flow-diagplace.md | steal |
| 7 | Edits are in the coordinates of the checked text and must not overlap; applying a stale edit lands off by one with no error | [LSP 3.17 TextEdit](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/), hand trace | A | flow-diagplace.md | steal |
| 8 | A conformance test compares code, severity, phase and place start, never the message | [test262 INTERPRETING.md](https://github.com/tc39/test262/blob/main/INTERPRETING.md), [WebAssembly interpreter README](https://github.com/WebAssembly/spec/blob/main/interpreter/README.md) | D | flow-spec.md | steal |
| 9 | A throw-on-first-error parser reported 1 of 4 real mistakes on one line; a parse that never fails plus holes fixes it | prototype parse.ts run; [rust-analyzer syntax notes](https://github.com/rust-lang/rust-analyzer/blob/master/docs/book/src/contributing/syntax.md) | B | flow-parsing.md | steal |
| 10 | An answer with no route is the same defect as a non-exhaustive match | [Rust E0004](https://doc.rust-lang.org/error_codes/E0004.html), [Elm missing patterns](https://raw.githubusercontent.com/elm/compiler/master/hints/missing-patterns.md) | D | flow-types.md | steal |
| 11 | Free-string failure names go unchecked; Effect's `catchTag` refuses a tag the effect cannot fail with | [Step Functions error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html), [Temporal failures](https://docs.temporal.io/references/failures), effect 4.2.1 source | D, B | flow-types.md | avoid |
| 12 | Of 13 plausible wrong lines, only 2 got the right place, cause and fix; 2 passed silently | prototype checker audit | B | flow-tryout2.md | avoid |
| 13 | The unrouted-answer hint fixed 11 of 11 shown messages, but only one run saw any; warn vs error made no gap (p = 1.0) | 12-run pilot, about $0.50 | B | flow-pilot.md | open |
| 14 | Detailed feedback helps self-repair; a bare "wrong" does not | [Teaching LLMs to Self-Debug](https://arxiv.org/abs/2304.05128), [Is Self-Repair a Silver Bullet](https://arxiv.org/abs/2306.09896) | C | flow-tryout2.md | steal |
| 15 | Novices treat a proposed fix as an oracle; professionals accept a weaker argument that comes with a fix | [Mind Your Language](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-mind-lang-novice-inter-error-msg/paper.pdf), [How Should Compilers Explain Problems](https://www.microsoft.com/en-us/research/publication/how-should-compilers-explain-problems-to-developers/) | C | flow-usability.md | open |
| 16 | At a typed and less-typed boundary, blame lands on the less-typed side; well-typed programs cannot be blamed | [Wadler and Findler 2009](https://homepages.inf.ed.ac.uk/wadler/papers/blame/blame.pdf) | A | flow-types.md | steal |
| 17 | BPMN keeps Error, Escalation and Cancel apart; an uncaught error is left unresolved, silently | [BPMN 2.0.2](https://www.omg.org/spec/BPMN/2.0.2/PDF) | A | flow-branchfail.md | avoid the silence |
| 18 | An unhandled error fails the whole state machine; the `States.` prefix is reserved; the wildcard cannot catch `States.Runtime` or `States.DataLimitExceeded` | [ASL spec](https://states-language.net/spec.html), [Step Functions error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html) | A, D | flow-gap-failureclass.md | steal |
| 19 | The thrower names the failure class; the caller's policy decides what to do | [gRPC status codes](https://github.com/grpc/grpc/blob/master/doc/statuscodes.md), [google.rpc.Code](https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto), [Temporal failure proto](https://github.com/temporalio/api/blob/master/temporal/api/failure/v1/message.proto), [Restate errors.ts](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/types/errors.ts) | B | flow-gap-failureclass.md | steal |
| 20 | Engine-made ends cannot be forged: only the engine sets the not-retriable bit, and it outranks the user's policy | [durabletask-dotnet TaskFailureDetails.cs](https://github.com/microsoft/durabletask-dotnet/blob/main/src/Abstractions/TaskFailureDetails.cs) and worker source | B | flow-gap-failureclass.md | steal |
| 21 | Cross-author RPC uses a closed list of 11 error types, each with a default retry class and one boolean override | [Nexus SPEC](https://github.com/nexus-rpc/api/blob/main/SPEC.md) | A | flow-gap-failureclass.md | steal |
| 22 | A deadline error may come back even when the call finished, so `timeout` means unknown outcome | [google.rpc.Code DEADLINE_EXCEEDED](https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto), [Temporal activity timeouts](https://docs.temporal.io/encyclopedia/detecting-activity-failures) | B, D | flow-gap-failureclass.md | steal |
| 23 | `down` fires per life (pid), not per name; a monitor with no live pid gets `noproc` at once; a send is not checked against the target's inputs | [kalfa/program Process.ts and registry.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/registry.ts), one probe | B | flow-programlife.md | steal |
| 24 | A refusal to write the run record must be a defect; as a typed error the hub kept sending with a dead record | scratch hub on @kalfa/program, memory and SQLite Ledgers | B | flow-cutstep.md | steal |
| 25 | Count, time and money run out apart and are named apart (max turns vs max budget; backoff limit vs deadline) | [Claude Agent SDK agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop), [Kubernetes Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/) | D | flow-budgets.md | open |

## What we verified

I picked the three claims the answer rests on most and read each against its source myself.

1. **Exclusive end and empty range (row 1). Held.** LSP 3.17 Range: "the end position is exclusive", and an insert is
   "a range where start === end". rustc JSON: span ends are "(0-based, exclusive)" and "(1-based, exclusive)". SARIF
   2.1.0 3.30.2: "A text region does not include the character specified by endColumn", and "A region of length 0 is
   referred to as an insertion point". LSP also defines `DiagnosticRelatedInformation` (row 4).
2. **Fix safety lives in structure, and the producer is conservative (rows 5, 6). Held.** rustc_lint_defs: "All
   suggestions are marked with an `Applicability`", with `MachineApplicable` meaning "definitely what the user
   intended, or maintains the exact meaning of the code", plus `MaybeIncorrect`, `HasPlaceholders`, `Unspecified`.
   The words "Be conservative when choosing the level" are in the rustc dev guide, not in the source comment; the map's
   short form credits the source comment, but flow-diagplace.md cites the dev guide correctly, so no file needed a
   fix. ESLint's custom rules page: fixes must avoid changes to "the runtime behavior of code", there is a separate
   `suggest` array, and `fix` passes repeat "up to 10 times".
3. **An unrouted failure fails the run, and engine ends cannot be swallowed (row 18). Held.** ASL spec: an unhandled
   error's default "is to fail the whole state machine"; errors are "case-sensitive strings"; other names "MUST NOT
   begin with" `States.`. Step Functions docs: `States.ALL` "cannot catch the States.DataLimitExceeded terminal error
   or Runtime error types", and `States.Runtime` "isn't retriable".

Also checked, because two rules lean on today's code (rows 23 and the amendment to 0088), at commit 0a441d288:

- `kalfa/diagnostics/src/Diagnostic.ts`: `Place` is a union of four kinds (`repo`, `home`, `environment`, `flag`) and
  has no end field. Held.
- `kalfa/program/src/Process.ts`: "The message is not checked against the target's inputs at the call"; `send` fails
  only `NoProcess`; `monitor` "with no live pid, it gets `noproc` at once". Held.

No correction was needed in any source file.

## Conflicts

**Resolved here, with why.**

- **Code prefix (index C44).** `flow/...` in flow-types.md, flow-branchfail.md, flow-budgets.md, flow-patterns.md
  against `fabsh/...` elsewhere. Resolved to `fabsh/`: the settled notes on
  [3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) name `fabsh/unknown-program` and
  the checker as `fabsh/check`. The files using `flow/` predate or missed that ruling. A `layer` column (parse, check,
  run) can say which stage made it, as flow-spec.md leans.
- **Column unit (index C65).** flow-diagplace.md P1 (code points) against flow-parsing.md P8 (UTF-16 offsets). Both
  hold at different layers: UTF-16 inside the parser, converted once to code points at the edge, with the unit written
  in the schema. The specs disagree with each other (row 2), so the one rule that matters is to say the unit once.
- **Hint safety as words or structure.** flow-usability.md P5 rule 7 and flow-types.md (d) put "check before applying"
  in the hint text; flow-diagplace.md moves it to `fix` against `suggest`. Resolved to structure: an agent reads a
  field, and ESLint shows two fields cannot hold two conflicting "safe" fixes (verified). The printed words can be
  made from the field.
- **When `down` is heard (flow-programlife.md P2 against flow-branchfail.md trace 1).** The `down` message is queued
  before the `exited` fact is written, so the flow waits for the `owed` or `ended` fact before it decides. The
  programlife reading comes from source plus a probe, so it wins.
- **Failure in a race (flow-branchfail.md P5 against flow-ledgercursor.md D53).** Lean: a failure never wins a race
  (Effect `raceAll`), and the race ends `broke` only when every racer failed. Grade B, not checked again here.

**Open.**

- **Unrouted declared answer: error or warning (C16, C78, Dec 14).** flow-types.md (d) says error; flow-outputkinds.md
  P2 says a warning for an unmarked case; the pilot found no agent gap and more false `cannot` under error. The settled
  notes leave open whether a program marks progress cases. Owner question 1.
- **One cap answer or three (C48, Dec 58).** Owner question 2. The gap read's gRPC row (one lumped
  `RESOURCE_EXHAUSTED` that needs a caveat) leans three.
- **Place kinds (C62).** flow-diagplace.md P8 (one place as the author wrote it, `typed` or `data`) against
  flow-parsing.md lesson 12 and flow-migratememory.md P3 (a data path plus a front-end span). Lean: diagplace, since
  the settled ruling names "a line typed into fabsh", but a diagnostic about checked data that came from a line may
  want both. 60%.
- **Gate ends (C29, C43).** A reserved answer in a count gate counts toward `unmet` (flow-gates.md) or ends `broke`
  (flow-branchfail.md). The 340 order-dependent flips favor a separate `broke`, but the enumeration was not kept.
- **What `stalled` means (C85).** It feeds the switch-off list in flow-autooff.md, so it must have one meaning before
  that list ships.
- **Temporal sources conflict on `INTERNAL`** retry class (gap file rows 29, 30); the CWL spec states its default two
  ways (row 33). Neither changes this answer.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **One diagnostic per mistake, never a cascade.** The parser never fails; a damaged route is a hole that counts as
   routed. Warnings print only when there are no errors. High (row 9 plus rows 1 to 4 for the shape; the hole rule is
   one prototype run, so the "one per mistake" part is moderate).
2. **Codes are `fabsh/<name>`, stable, and the conformance key.** A test compares code, severity, layer and place
   start; never the message or the end. Moderate (row 8, grade D; matches the settled prefix).
3. **A place has an exclusive end; an empty range is an insertion point; one form, no defaults.** High.
4. **Two new place kinds on `@kalfa/diagnostics`:** `typed` (a line typed into fabsh, line, column, end; the settled
   kind, with an end added) and `data` (a JSON Pointer plus a hash of the flow data it points into). This amends repo
   decision 0088, which is not a settled 3494 ruling. `Place.match` is exhaustive, so two callers in `kalfa/config` must
   change, and `carry` must copy the new fields. Moderate (75 to 85% per piece).
5. **Labels are a list.** One optional `label` on the primary place, then `related: [{ place, label }]`, numbered by
   position. No ids, no links inside the message. Moderate (A sources agree on the idea; the numbering is ours).
6. **`fix` (at most one, safe) and `suggest` (a list, check first).** Safe means applying it leaves the flow data hash
   unchanged. Edits are in the checked text's coordinates, never overlap, and a reply's edits apply as one batch from
   the end back. Moderate on the split (rows 5 to 7); low on how much it helps agents (rows 13 to 15).
7. **Exhaustiveness wording names the missing case and gives the text to add,** as rustc and Elm do. Never the
   TypeScript `never` wording. Moderate (row 10, grade D; pilot row 13 saw 11 of 11 fixed when shown).
8. **Every way a step ends is a named case.** A program's own failures are output cases. The flow adds reserved
   answers: `down` (per life, decided from the facts stream, not the bare message), `timeout` (outcome unknown),
   `limit`, `over` (carries `spent` and `cap`), `error`, `gap`, `drift`, and the gate end `broke`. Moderate.
9. **No failure name is a free string.** `error` carries one kind from a closed list (lean: `busy`, `unreachable`,
   `invalid`, `denied`, `misconfigured`, `bug`), each with a default retry class (`wait`, `input`, `change`), and a free
   `reason` that is shown but never matched by a route. Moderate on closed kinds (75%), low on the six names (55%).
10. **Only the flow mints reserved answers.** The checker refuses a program that declares one, as Azure's engine-only
    bit and gRPC's library-only codes stop forgery. Moderate. The settled notes leave open whether Permissions keep
    runtime messages (`down`, `timeout`) away from programs; this rule fits either answer.
11. **An unrouted reserved answer stops the run `stopped` and names the step and the answer.** Never silent, as BPMN
    allows. A catch-all route, if one ever exists, must not catch `limit` or `over`. High (rows 17, 18, verified).
12. **Blame lands on the writer.** A bad answer is the writer's `error` kind `bug`, reason `bad-answer`, with the
    field and the declaration hash. A refusal at the reader's door is `bad-input` and names both hashes. Needs a
    reply from the reader's door that `Process.send` does not give today. Moderate (row 16 is A, row 23 shows the gap).
13. **A route out of `timeout` or `down` is a safe retry only if the message is keyed.** The timed-out attempt may
    have run. Moderate (row 22).
14. **A refusal to write the run record is a defect, never a typed error.** Write the record entry before the sends.
    Moderate (row 24, one scratch run with 128 tests on two Ledgers).
15. **A late or duplicate answer is dropped with a trace line saying why,** never swallowed. Moderate
    (flow-programlife.md found the output writer drops `IdReused` with no log).

## Decisions only the owner can make

1. **Is a declared answer with no route an error (not a warning), for cases the program marks as answers?**
   Recommend yes. Why: it is a non-exhaustive match by Rust and Elm practice, and the settled bar asks for excellent
   error handling; marking progress cases keeps it from firing on every line. Cost: more false `cannot` from agents
   in the pilot (4 of 11 vs 2 of 12, p = 0.37, too small to trust). How sure: 60%.
2. **Three cap answers (`limit`, `timeout`, `over`) instead of one `limit` with a `which` field?** Recommend yes. Why:
   the way back differs (edit the line, set a new deadline, a person grants money), and gRPC's one lumped code needed a
   caveat in its retry guide. Cost: two more reserved words on page one (C10). How sure: 65%.
3. **Amend decision 0088 so `@kalfa/diagnostics` gets an exclusive end, the `typed` and `data` place kinds, labels,
   and `fix` against `suggest`?** Recommend yes, in that order, ends and the two kinds first. Why: three standards
   agree on the range shape, and the settled ruling already asks for the typed place. Cost: about 620 lines and 17
   agent hours (estimate, not measured); two `kalfa/config` callers change. How sure: 70%.

## What would change this answer

- A measured run of the 28 audited wrong lines in two arms (hint only against hint plus edits) on three model tiers.
  If edits do not raise one-round repairs, the `fix` and `suggest` fields become editor-only and drop in priority.
- A larger pilot on error against warning for unrouted answers. A clear gap either way settles owner question 1.
- A trial where independent authors write programs with the six `error` kinds. If authors reach for kinds that are not
  there, or never use the override, the list or the override changes.
- Building the reader's-door reply in `@kalfa/program`. If it cannot carry a refusal back to the sender, rule 12's
  `bad-input` needs another path.
- An owner ruling on progress cases or on Permissions for runtime messages (both open in the settled notes).

## Limits

- No controlled study (grade C) speaks to a routing language. The two C rows are about mainstream code and novices,
  and they disagree on whether a message should propose a fix.
- Our own evidence is small: one 12-run pilot, one 13-line audit, hand traces, and one scratch enumeration that was not
  kept. The pilot's p-values say nothing either way.
- I checked three claims plus two code facts myself. The other rows are as read by their source files; the BPMN,
  Wadler and Findler, test262 and Nexus rows were not re-read here.
- Docs pages change. Everything was read on 2026-12-08, and the code facts are at commit 0a441d288.
- flow-hardware.md may still be in progress and was not used.
- The `error` kind names, the class names and the line spellings are guesses that only a trial can test.
