---
summary: How a flow's steps start, restart and end, why the flow runner sits on @kalfa/program and not Effect's Workflow engine, and how the language is specified for other hosts, from 16 earlier flow files, one gap read on the Cloudflare runner, and three claims re-checked against source on 2026-12-08.
---

# q12: step life, what the runner sits on, and a spec other hosts can implement

## Question

How do steps live (start, setup, restart, supervision, ending), what does the flow runner sit on, and how is the
language specified so other hosts can implement it?

## Answer

Certainty: **moderate.** The runtime half rests on two independent grade B sources that agree (Effect's source and
our Program source, plus small runs), and I re-checked three load-bearing lines. The spec half rests on standards (A)
and docs (D), but nothing in it ran, and four conflicts below are still open for the owner.

1. **The runner sits on `@kalfa/program`, not Effect's Workflow engine.** Effect's engine reruns the whole workflow
   body from the top on each wake, its workflows are code, not data, and a child is call and return. Our steps are
   long-lived and get many messages (fix rounds), and the flow is data.
2. **A step is a long-lived named process the flow monitors, never links to.** The settled three-layer ruling already
   says the step's process is long-lived. Setup may only read args and services, whether it runs per wake (Effect) or
   per message (the prototype).
3. **`down` means the name ended, decided from the facts stream.** A `down` message is per life, so the flow waits for
   the restart policy's verdict (`owed` or `ended`) before it acts. A step that dies and passes on rerun can restart
   for ever, so every wait needs its own deadline.
4. **The run record is written before the sends, sends are keyed, and every refusal at the record is a defect.** A
   deadline is one instant minted once through Program's durable timer.
5. **The Cloudflare runner has no restarts today.** A defect ends the name at once; a cut step reruns silently with no
   fact. The reading rule still works for ended names, but a cut or hung step is only caught by the flow's deadline.
6. **The spec has five parts:** numbered rules with stable ids, an ABNF grammar, JSON Schemas for the tree and flow
   data, a diagnostic code registry, and JSON cases that compare a diagnostic's code, severity and place, never its
   message. Hosts claim levels (read, check, check-all, run). Every document names its language version. The pin is
   sha256 over RFC 8785 bytes.
7. **The acceptance test is a second implementation.** Nobody has built one yet, so the spec side is untested.

## Evidence

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | Effect's Workflow engine reruns the body on every wake; side effects before a suspension can repeat | [effect 4.2.1 WorkflowEngine.ts and Activity.ts](https://github.com/Effect-TS/effect/tree/effect@4.2.1/packages/effect/src/workflow) (installed copy) | B | effect-workflow.md | avoid |
| 2 | A Workflow is code given to toLayer; a child is call and return; the durable engine needs Sharding and MessageStorage | [effect 4.2.1 Workflow.ts, ClusterWorkflowEngine.ts](https://github.com/Effect-TS/effect/tree/effect@4.2.1/packages/effect/src/workflow) | B | effect-workflow.md | avoid |
| 3 | Effect builds an entity's handlers once per activation, and again after a defect restart or passivation | [effect 4.2.1 cluster entityManager.ts, entityReaper.ts](https://github.com/Effect-TS/effect/tree/effect@4.2.1/packages/effect/src/cluster/internal) | B | effect-workflow.md | steal |
| 4 | Durable "once per life" in Effect is a saved message under a fixed key; a second execute joins the first | [effect 4.2.1 ClusterWorkflowEngine.ts](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/cluster/ClusterWorkflowEngine.ts) | B | effect-workflow.md | steal |
| 5 | A monitor's `down` fires per life (pid), not per name; only the facts stream tells "restart owed" from "ended" | [kalfa/program registry.ts, facts.ts](https://github.com/kamp-us/tea-fabrika/tree/0a441d288/kalfa/program/src/internal); [Erlang processes reference](https://www.erlang.org/doc/system/ref_man_processes.html) | B | flow-programlife.md | steal |
| 6 | `down` is queued before `exited` is appended; `owed` or `ended` comes after, so the flow must wait for the verdict | [kalfa/program registry.ts, ledgerInbox.ts](https://github.com/kamp-us/tea-fabrika/tree/0a441d288/kalfa/program/src/internal); probe P2 | B | flow-programlife.md | avoid |
| 7 | The restart count resets once a restarted process gets past its rerun step, so a flapping step restarts for ever | [kalfa/program supervise.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/supervise.ts) | B | flow-programlife.md | open |
| 8 | On the Cloudflare runner a defect writes one `exited` fact, no `down`, and deletes the row; no restart | [cloudflare runner.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts); run S2 | B | flow-gap-cfsupervise.md | steal |
| 9 | A step cut by eviction reruns at the next wake on the same journal and leaves no fact | runner.ts; run S1 | B | flow-gap-cfsupervise.md | open |
| 10 | The facts fold maps `taken_over` to `gone`, the same as an end, though the process goes on elsewhere | [facts.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/facts.ts); [Program glossary](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/GLOSSARY.md); run S4 | B | flow-gap-cfsupervise.md | avoid |
| 11 | A timer set before an eviction fires once, late, with its set-for instant, even when the alarm rings twice | run S3; [Program timers.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/timers.ts) | B | flow-gap-cfsupervise.md, flow-timers.md | steal |
| 12 | Durable Object alarms are at-least-once; eviction discards memory with no shutdown hook | [Cloudflare Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/); [Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) | D | flow-gap-cfsupervise.md | steal |
| 13 | Record first, then sends, then confirm holds across 52 crash cuts on two Ledgers; sends-first mixed old and new text | [kalfa/program recovery.test.ts, JournalLedger.ts](https://github.com/kamp-us/tea-fabrika/tree/0a441d288/kalfa/program/src) | B | flow-cutstep.md | steal |
| 14 | A typed refusal at the record confirms the step as dropped and the hub keeps sending; refusals must be defects | kalfa/program machine.ts, step.ts; scratch run | B | flow-cutstep.md | avoid |
| 15 | Init cannot use a Tool (a defect) but may append plainly, so `started` can be an init append under a fixed id | kalfa/program Tool.test.ts, internal/tool.ts; scratch run I2 | B | flow-cutstep.md | steal |
| 16 | In SCXML leaving a state MUST cancel its invoked child; XState stops an invoked actor on exit | [SCXML 3.13, 6.4](https://www.w3.org/TR/scxml/); [XState invoke](https://stately.ai/docs/invoke) | A | flow-line-prior-art.md | avoid (we chose long-lived) |
| 17 | No child outlives its parent by default: Temporal's parent close policy is Terminate; structured scopes cancel and wait | [Temporal parent close policy](https://docs.temporal.io/parent-close-policy); [JEP 505](https://openjdk.org/jeps/505) | D | flow-gates.md | steal |
| 18 | A wait's end is one absolute instant minted once; a callee gets time left, since clocks differ | [gRPC deadlines](https://grpc.io/docs/guides/deadlines/); effect ClusterWorkflowEngine.ts | B | flow-timers.md | steal |
| 19 | Pin the flow data hard, each declaration softly; a misfit holds the step, never kills the run | [Temporal worker versioning](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/worker-versioning/index.mdx); [Restate versioning](https://github.com/restatedev/documentation/blob/main/docs/operate/versioning.mdx) | D | flow-versioning.md | steal |
| 20 | A spec in five parts, with examples that double as tests and rules with stable ids | [CommonMark spec](https://github.com/commonmark/commonmark-spec/blob/master/spec.txt); [SCXML implementation report](https://www.w3.org/Voice/2013/scxml-irp/); [test262 CONTRIBUTING](https://github.com/tc39/test262/blob/main/CONTRIBUTING.md) | D | flow-spec.md | steal |
| 21 | Conformance compares a diagnostic's code, severity and place, never its message | [test262 INTERPRETING](https://github.com/tc39/test262/blob/main/INTERPRETING.md); [WebAssembly interpreter README](https://github.com/WebAssembly/spec/blob/main/interpreter/README.md) | D | flow-spec.md | steal |
| 22 | Hosts claim levels; a host with a detailed output MUST also offer the flag level | [JSON Schema 2020-12 core, section 12](https://json-schema.org/draft/2020-12/json-schema-core); [CEL conformance](https://github.com/cel-expr/cel-conformance/blob/main/doc/conformance.md) | A | flow-spec.md | steal |
| 23 | Two independent implementations before a language is done | [WebAssembly phases](https://github.com/WebAssembly/meetings/blob/main/process/phases.md); SCXML implementation report | D | flow-spec.md | open (untested) |
| 24 | The pin is sha256 over RFC 8785 bytes; reordered routes and 2,600 shuffles gave one hash | [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.txt); prototype run | A | flow-normalform.md | steal |
| 25 | Every document names its language version; an older document never gets newer behavior | [CWL 1.2 Workflow](https://www.commonwl.org/v1.2/Workflow.html); [WDL 1.3 spec](https://github.com/openwdl/wdl/blob/wdl-1.3/SPEC.md) | A | flow-cwl.md | steal |

Distinct primary sources in the table: 25 (effect source; Program in-process source and glossary; the Cloudflare runner
source; our scratch runs; Erlang; Cloudflare Alarms; Cloudflare lifecycle; SCXML; XState; Temporal close policy; JEP
505; gRPC; Temporal versioning; Restate; CommonMark; SCXML report; test262 CONTRIBUTING; test262 INTERPRETING;
WebAssembly interpreter; JSON Schema; CEL; WebAssembly phases; RFC 8785; CWL; WDL).

## What we verified

I picked the three claims the runtime half rests on most and read each line myself in the installed copies at
tea-fabrika commit `0a441d288`. All three held. No file needed a correction.

| Claim | Held | Source checked |
| --- | --- | --- |
| Effect's engine reruns the body on resume, and only completed activity results are memoized, so side effects before a suspension can repeat | Yes | `node_modules/.pnpm/effect@4.2.1/.../src/workflow/WorkflowEngine.ts` near line 828 (a fresh `WorkflowInstance.initial` then `state.execute(state.payload, ...)`), and `Activity.ts` near line 134, the "Gotchas" note, word for word |
| The restart count goes back to zero once a restarted process gets past its rerun step | Yes | [supervise.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/supervise.ts) lines 120 to 122: `if (watch.started >= 2) { step = ...; restarts = 0; }` |
| On the Cloudflare runner a defect writes one `exited` fact with no `down` and deletes the row | Yes | [runner.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts) line 284 calls `endWith({ _tag: "exited", ... reason: defect })`; `endWith` (line 259) appends the fact and then `rows.delete`; no `down` appears in the file |

## Conflicts

**Resolved**

- **Who owns a step's life.** flow-line-prior-art.md called the long-lived model "only reasoning, about 65%" against
  SCXML and XState, where leaving a state ends the child. The settled three-layer ruling already says a step's process
  is long-lived and the chart sends it messages. Resolved by that ruling.
- **Setup per wake or per message.** effect-workflow.md reads Effect as once per activation; the prototype runs setup
  before each message. Both lead to the same rule: setup may only read args and services. The rule holds either way;
  which one Program does stays an owner item (it is on the settled notes' open list).
- **When `owed` is there.** flow-branchfail.md trace 1 assumes `owed` is present when the flow hears a life end.
  flow-programlife.md probe P2 shows it may not be. The probe ran, so programlife wins: wait for the verdict.
- **Record before or after the sends.** flow-cutstep.md writes the record first with no clock or result in it;
  flow-recordtxn.md and flow-provenance.md write after, or carry results. Cutstep ran 52 cuts; it wins.
- **Stamp an answer by pid or start id.** The start id stays the same across restarts, so it cannot tell lives apart.
  Pid wins (flow-programlife.md P8 over flow-versioning.md P4).
- **Enforcement tiers.** flow-closing.md ran macOS and reserves `lease`; flow-hostgrant.md ships three tiers. Closing
  ran it; two tiers for now.

**Open (owner only)**

- **How `started` happens.** The settled notes' open list says init becomes a `started` message the runtime sends once
  through the inbox, where a Tool works. flow-cutstep.md ran it: init cannot use a Tool today, only a plain append.
  Two mechanisms, one fact. Owner decision 1.
- **The entry step by position.** flow-normalform.md shows the first statement is the entry step (13 of 13 lines
  changed `start` when reversed). This touches the settled "everything is named and nothing goes by position". Not
  overruled here; listed for the owner.
- **Hear every answer or the newest.** flow-delivery.md P1 hears every answer through a cursor; the ruling in 3507
  (newer output replaces one not taken) and 0121 say newest wins. A settled ruling; the settled notes also list the
  missed-answer bug as open. Owner only.
- **Memory as States or a fold of the record.** flow-spec.md P6 assumes one pure step function; flow-cutstep.md leaves
  memory open. The settled notes lean "memory is States", not ruled. Owner only.
- **Time left on a rerun.** On the Cloudflare runner a cut reruns the same message, so a `left` written at send is
  frozen, and a restart can stretch the real deadline. flow-gap-cfsupervise.md leans to "`left` is advisory, the flow's
  own timer enforces" (70%).
- **Answers stamped before a timeout.** flow-timers.md P4 drains answers stamped before due; it bends Program's "due
  timers first" and flow-gates.md "late names a closed round". No source behind P4.
- **Diagnostic place.** flow-spec.md P4 compares a place at its start; the diagnostics notes want an exclusive end;
  flow-cwl.md P8 wants one case file, spec P4 many. Not settled.

## Rules for @kalfa/flow

Every spelling below is a placeholder.

1. **The flow runner is a `@kalfa/program` program; it never uses Effect's Workflow engine.** High: two independent B
   sources, the engine lines re-read.
2. **A step is a long-lived named process; one name is one process for the run; `as <name>` starts a new one.** High
   for long-lived (settled); the "one name, one process" part is a lean in the settled notes, not ruled.
3. **The flow monitors its steps and never links to them.** Moderate: Erlang and Program source agree, but only the
   in-process runner has monitors.
4. **When the flow reaches `done` or `stopped`, it ends every step it started (shutdown, then kill after a set time).**
   Moderate: Temporal's default and structured scopes (D) agree; nothing ran. Who re-adopts steps after the hub itself
   restarts was not researched (the `stepowner` gap is unread).
5. **Setup may only read args and services; it writes no State and uses no Tool, enforced by type.** High: holds under
   both readings of when setup runs.
6. **`down` means the name ended, read from the facts stream after the restart verdict; a newest pid with nothing
   after `started` means wait.** High on the in-process runner (B code plus probe); `taken_over` is its own tag
   (placeholder `moved`), never read through the fold that maps it to `gone`.
7. **Every wait has a deadline; on a host with no restarts a missing deadline is an error, not a hint**
   (placeholder code `flow/gate-no-deadline`). High: a flapping step never says `down` (verified), and a cut step on
   Cloudflare leaves no fact.
8. **A deadline is one UTC instant minted once through Program's durable timer; its firing carries that instant.**
   High: Program and Effect source agree, run S3 confirms on Cloudflare.
9. **The run record is written first, then the keyed sends, then confirm; any refusal at the record is a defect
   (steps typed `E = never`); a drift stops the run and is not retried.** Moderate: one ran source family (ours).
10. **Retry is a route (`-> b.fix as b2`), not a hidden restart.** Moderate: fits the language and every host; costs
    one route per step that wants it.
11. **The spec has five parts: rules with stable ids, ABNF, JSON Schemas, a code registry, JSON cases naming the rules
    they test.** Moderate: several D sources agree; nothing built.
12. **Cases compare diagnostic code, severity and place, never the message.** Moderate: test262, WebAssembly and CEL
    agree (D).
13. **Hosts claim levels: read, check, check-all, run (placeholder names).** Moderate: JSON Schema (A) and CEL (D).
14. **Every flow document carries its language version; an older document never gets newer behavior.** High: CWL and
    WDL specs (A) agree.
15. **The pin is sha256 over RFC 8785 bytes of checked flow data; names ASCII, numbers integers.** High: a standard
    (A) and a 2,600-shuffle run (B).
16. **v1 is done when a second, independent host passes the cases.** Low: D sources only, and no trial yet.

## Decisions only the owner can make

1. **Is `started` an init append under a fixed id, instead of a message the runtime sends through the inbox?**
   Recommend yes. Why: it already works with today's Program (scratch run I2), and a fixed key gives "once per life"
   the way Effect does. Cost: init still cannot use a Tool, so a step that must send on start does it in its first
   real message. About 65% sure; it touches an item on the settled notes' open list.
2. **When the flow ends (`done` or `stopped`), does it end every step it started?** Recommend yes. Why: no child
   outlives its parent in Temporal's default or in structured scopes, and leftover steps cost money and hold names.
   Cost: a step another flow wants to reuse must be started outside this flow. About 70% sure.
3. **Before any flow runs on Cloudflare, does the runner get a cap on cuts in a row that ends the name as a defect,
   instead of waiting for full supervision (issue https://github.com/kamp-us/tea-fabrika/issues/3343)?** Recommend
   yes. Why: without it a poison step is rerun every 10 seconds for ever (about 8,640 wakes a day), and the flow only
   sees an ordinary `down` once the cap fires. Cost: about 40 lines plus 80 of tests, 3 agent hours; full supervision
   is 16 to 24 hours. About 75% sure.

## What would change this answer

- A second host (or an agent from the spec and cases alone) failing to build a checker would weaken rules 11 to 16.
- A hub-restart cut run (the unread `stepowner` gap) showing steps cannot be found again by name would change rule 4.
- Program changing setup to run once per message for good, or Effect changing activation, would only change wording;
  rule 5 holds either way.
- The owner ruling `started` as an inbox message would require Program to make Tools work there.
- Real workerd behaving unlike the memory world in runs S1 and S3 would change rules 7 and 8 for Cloudflare.

## Limits

- The runtime rules are proved on the in-process runner. Cloudflare was run only in the memory world through the
  runner's test helpers, never on real workerd.
- Two of the three gaps were not read: who owns steps after the hub restarts (`stepowner`) and which workflow-as-data
  standards run on independent hosts (`secondhost`). Rules 4 and 16 rest on docs.
- The spec side ran nothing except the RFC 8785 pin. Sizes in the earlier files are estimates.
- Most B evidence is our own code and our own small runs, one source family; Effect's source is the one independent
  B source.
- I verified three claims; the rest are taken from the files as written.
- Hardware and PLC gates are out of scope.
