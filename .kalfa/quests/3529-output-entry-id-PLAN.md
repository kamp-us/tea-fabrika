# Plan: @kalfa/program, each step's output entry goes under one id, `end:<delivery id>` (ticket 3529)

Ticket https://github.com/kamp-us/tea-fabrika/issues/3529. It also fixes
https://github.com/kamp-us/tea-fabrika/issues/3360, and the pull request closes both. Version: the kalfa packages
(`kalfa/program`), neither the frozen version nor `fabrika/`. Read against `origin/main` at `3c52702a1`. One pull
request.

The decision: https://github.com/kamp-us/tea-fabrika/issues/3482#issuecomment-7474186775 (one id per step, option 2).
This plan replaces the id rule of call C3 in [runner-outputs-PLAN.md](./runner-outputs-PLAN.md) (`child("shown" |
"refused", deliveryId)`); C4's catch-up stays as it is, only the id its `shown` goes under changes.

## The answer

One line of product code changes: `append` in `kalfa/program/src/cloudflare/internal/outputs.ts` names every entry
`child("end", deliveryId)` instead of `child(entry._tag, deliveryId)`. The Ledger `type` and the body keep the tag.

Why that is the whole fix: the Ledger answers an append under a used id with another type or body as `IdReused`
(`decide` in `kalfa/ledger/src/internal/checks.ts`, step 1 of decision
[0078](../decisions/0078-admissions-join-as-a-list-and-run-on-every-entry.md)), and `append` already counts `IdReused`
as written. A `refused` and a `shown` always differ in `type`, so the catch-up's `shown` for a step whose `refused`
landed is always `IdReused`, never a second entry. The row is then put, and the next wake has no gap.

```ts
// Before (outputs.ts, `append`):
ledger.append(stream, child(EntryName.make(entry._tag), EntryId.make(answers)), {
  type: entry._tag,
  body,
});
// After (sketch):
const END = EntryName.make("end");
ledger.append(stream, child(END, EntryId.make(answers)), { type: entry._tag, body });
```

The rest is laws and words: the laws read the new ids, law `O3 pinned` flips to the `refused` alone, and five docs plus
the glossary drop the "may be followed by a `shown`" caveat.

## Doubts, at the top (under 80%)

1. **The release note's bump is `patch` (70%).** `@kalfa/program` is published at 0.1.1, and `docs/reference/view.md`
   and `streams.md` name the old ids, so a reader keyed on `shown:<id>` would break. But every doc tells a page to read
   the body with `decodeEntry`, never the id; `src/view.ts` and `ViewPage.ts` read only the body; and nothing deployed
   writes output streams. A `minor` bump (0.x's breaking signal) is the other pick. The lead can call it; no owner
   question.

## Calls at 80% or more

- **K1. The name is the constant `"end"`, built once at module level (90%).** The decision names it `end:<delivery id>`.
  A module constant `END = EntryName.make("end")` means no code path can rebuild the per-tag id.
- **K2. The catch-up's `shown` goes under `end:<the last of the gap>`, as today's rule with the new name (90%).** The
  ticket says so. A gap is one step in practice, since the row is put after each step's ends (`written` in
  `lifeOnce`, `runner.ts`).
- **K3. The cut case needs no new seam in the test world (85%).** 3360 names two ways in: a `refused` kept with its
  answer lost, and a wake cut between the `refused` append and the row put. Both leave the same state: `end:<id>` on
  the stream and the row's cursor before that step. The world's `lose` trouble reaches it; no output append sits
  between the `refused` and the row put, so a `hold` cannot cut there, and a new cut point would be test-only code for
  a state `lose` already makes.
- **K4. `runner.ts` and `hosted.ts` do not change (90%).** Their comments name the catch-up and the row's cursor, not
  the ids.
- **K5. The integration law C9 gets one id assertion (80%).** It runs in CI only (workerd), and proves the id crosses a
  real object call. Four lines; drop it if the lead wants the PR to touch no integration file.
- **K6. A `refused` the Ledger never kept still turns into "done" after the catch-up (95%).** Only a kept one stays
  "refused". The docs say both, plainly (the `view.md` and `about-the-cloudflare-runner.md` rows below).

## Look first: what was read

- `AGENTS.md`, the plan skill, [designing](../guidelines/practice/designing.md).
- Tickets 3529, 3360 (body and its note), 3482 (question and the resolution comment). 3411 and 3412 are out of scope.
- [runner-outputs-PLAN.md](./runner-outputs-PLAN.md), the sketch, doubts, C3, C4 and the append table.
- Code at `3c52702a1`: `kalfa/program/src/cloudflare/internal/outputs.ts` (all 122 lines), `internal/runner.ts`
  (`lifeOnce`, lines 190 to 242), `Runner.outputs.test.ts` (all 702 lines), `outputs.test.ts`, `Outputs.types.test.ts`,
  `Runner.test-support.ts` (the `Outputs` trouble, `arm` resets the output count to 0), `Runner.integration.test.ts`
  (C9), `internal/process.ts:481` (timer delivery ids are `timer:<ref>`), `ViewAdmission.ts:82`.
- `@kalfa/ledger` at the same commit: `internal/checks.ts` (`decide`: same type and equal body is a resend, anything
  else under a used id is `IdReused`), `EntryId.ts` (`child` is `<name>:<parent>` up to 255 characters, else hashed),
  `Errors.ts`.
- Docs: `kalfa/program/docs/reference/view.md`, `streams.md`, `cloudflare.md`; `explanation/about-views.md`,
  `about-the-cloudflare-runner.md`; `how-to/run-a-page-loop.md`, `run-programs-on-cloudflare.md`;
  `kalfa/program/GLOSSARY.md`; `.changeset/README.md`.
- Settled search over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`: "output stream|outputs/" and
  "shown entr|refused entr" (no hits); "IdReused|reused id|idempot" and "entry id" (0052, 0076, 0078, 0081, 0105;
  0078 step 1 is the one that rules here).
- Repo search for other writers or readers of the ids (`EntryName.make("shown")`, `shown:${`, `outputStream(`): only
  `outputs.ts`, its laws and the docs. `fabrika/` hits named `refused:` are unrelated test ids.
- No new dependency or API: `child`, `EntryName` and `IdReused` are already imported.

## How others do it

- **Erlang/OTP.** `gen_server:call` tags the request with a ref, and the server sends exactly one reply under that ref,
  whether it is `{ok, ...}` or `{error, ...}`. The tag names the request, not the outcome. `end:<delivery id>` is that
  ref; `shown` and `refused` are the outcomes inside it. (OTP design principles, gen_server, recalled.)
- **Elm.** An `Http` request gives one `Msg` carrying `Result Http.Error a`: one answer per request, success or failure
  inside it, never two messages. (Elm guide, "HTTP", recalled.)
- **Phoenix channels.** A push gets one `phx_reply` under its ref, with `status: "ok"` or `"error"` in the payload.
  (Phoenix JS client docs, recalled.)
- **Idempotency keys.** Stripe keys a request, not its result: a retry under the same key gets the first result, and the
  same key with other parameters is refused. EventStoreDB dedups appends by event id the same way. Our Ledger is that
  rule (0078), so keying the entry by the step alone makes the Ledger itself hold "one entry per step". (Stripe API
  docs, "Idempotent requests"; EventStoreDB docs, "Idempotence"; both recalled.)
- Option 1 of 3482 (check the stream has not moved) is the optimistic-concurrency way; the owner turned it down because
  it makes the runner track the stream's position, a fourth place that records progress.

## The shape

### `outputs.ts` (the one code change)

```ts
// Sketch, against outputs.ts at 3c52702a1.

/** The name every output entry's id takes: `end:<the delivery id it answers>`, a `shown` or a `refused` alike. */
const END = EntryName.make("end");

/** One entry, under the delivery id it answers, by the rule of the module's comment. */
const append = (entry: typeof OutputEntry.Type, answers: DeliveryId) =>
  Effect.gen(function* () {
    const body = yield* Effect.orDie(encodeEntry(entry));

    yield* ledger
      .append(stream, child(END, EntryId.make(answers)), { type: entry._tag, body })
      .pipe(/* as today */);
  });
```

`END` lives inside `outputsOn`'s module, not exported. The module comment's id sentence becomes:

> An entry's id is `child("end", delivery id)`, the same for a `shown` and a `refused`, and its Ledger `type` is its
> tag, appended with no expected revision. So a step has one id: a resend of the same body gets the first answer, and
> any other entry for that step, the catch-up's `shown` after a kept `refused` among them, is `IdReused`. `IdReused`
> counts as written, since the appends go in order and a failed one ends the life, so an entry under that id means
> every end before it was written too.

The `Outputs` docs: `write` "appends each end in order, under `end:<id>`"; `catchUp` "under `end:<the last of them>`".

### How one append ends (the old plan's table, one row changed)

| Ledger answers                                               | The writer                                           |
| ------------------------------------------------------------ | ---------------------------------------------------- |
| `Placed`                                                     | goes on                                              |
| `IdReused`                                                   | goes on: the step's entry is there, whatever its tag |
| `Unreachable`, `StorageFailed`                               | fails `ProgramUnavailable`, as today                 |
| `BadRow`                                                     | fails `ProgramUnavailable` with it, as today         |
| `AdmissionRefused`, `TooBig`, `BadEntry`, `RevisionConflict` | dies with the refusal, as today                      |

## One value, traced

Pane `p:0` runs the shower. Its row is `{ cursor: 3, floor: 0 }`. A page mints `failed` and appends `fail` to
`inbox/p:0` under it (revision 4).

1. Wake 1. `lifeOnce` boots; nothing recovered; the gap `(3, 3]` is empty. `handle` runs `failed`: the step fails
   typed, the journal keeps it (cursor 4), and `write` appends to `outputs/p:0`: id `end:failed`, type `refused`, body
   `{ _tag: "refused", answers: "failed", error: "Refused" }`.
2. The Ledger keeps it at revision 1 and the answer is lost: `Unreachable`. `append` fails `ProgramUnavailable`, the
   life ends, `written` never runs, so the row keeps cursor 3. The alarm is `retry` ahead.
3. Wake 2. Boot: the journal's cursor is 4, nothing recovered. `catchUp(3, life, {})` reads inbox `(3, 4]`: the gap is
   `[failed]`. `present` gives the Model's output `v`. `shown` appends id `end:failed`, type `shown`, body
   `{ _tag: "shown", answers: ["failed"], value: v }`.
4. The Ledger finds `end:failed` with type `refused`: not a resend, so `IdReused`. `append` counts it written.
   `fireDue`, then `written` puts the row at cursor 4.
5. Wake 3 and on: the gap `(4, 4]` is empty. The stream holds one entry, the `refused`. A page that sent `failed` hears
   it, keeps the refusal, and waits on nothing.

Today, step 3 appends under `shown:failed`, which is a new id: `Placed`, and the stream holds two entries for one step.

## Laws

Every law runs the runner's core in Node over `Runner.test-support.ts`'s world with Effect's TestClock, as today, except
C9 (workerd, CI only, already a `*.integration.test.ts`). The laws name the id as text through their own helper,
`idOf(id) = child(EntryName.make("end"), EntryId.make(id))`, never `outputs.ts`'s constant, so a wrong name in product
code turns them red.

| Law                                  | Kind                 | Inputs                    | What it holds                                                                                                                                                                                                                                                                                                           | Plant (red)                                                                                                                                                                                                                                  |
| ------------------------------------ | -------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1 property (changed)                | test                 | generated: (a), (d)       | as today, but each entry's id is `idOf(id)` whatever its tag                                                                                                                                                                                                                                                            | per-tag ids `child(EntryName.make(entry._tag), ...)` (red every run with a press); join `end:${id}` as text (red on (d)'s 252+ lengths)                                                                                                      |
| O1 pinned, fail then hold (changed)  | test                 | fixed, rare draw          | the stream's ids are `[idOf("failed"), idOf("held")]`                                                                                                                                                                                                                                                                   | per-tag ids                                                                                                                                                                                                                                  |
| O1 pinned, two holds (changed)       | test                 | fixed, rare draw          | the stream's ids are `[idOf("first"), idOf("second")]`                                                                                                                                                                                                                                                                  | per-tag ids; its own plants stay (drop the `answered` filter; drop the row put after boot)                                                                                                                                                   |
| O2 property (one clause added)       | test                 | generated: (a), (b), (r)  | as today, and after the final drain no delivery id is named by two entries, and each entry's id is `idOf` of the last id it names                                                                                                                                                                                       | per-tag ids (red on (r): a kept `refused` gets a second `shown`)                                                                                                                                                                             |
| O3 pinned (rewritten)                | test                 | fixed: the 3360 case      | a `refused` kept with its answer lost: after two full drains the stream holds `[idOf("failed")]` alone, of type `refused`; the world's output log for `idOf("failed")` is exactly `["lost", "IdReused"]`; the process is still live and still hosted; a page that sent the press keeps the refusal and waits on nothing | per-tag ids (two entries, red on the ids); treat `IdReused` as a defect (red: an `exited` fact); treat `IdReused` as `ProgramUnavailable` (red: the row never moves, so each wake tries again and the log grows past `["lost", "IdReused"]`) |
| O3 scenario (ids moved)              | test                 | fixed, two cases          | as today with `idOf("press")`                                                                                                                                                                                                                                                                                           | as today                                                                                                                                                                                                                                     |
| O4 property (ids moved)              | test                 | generated: kind, `before` | as today, the kept entries are `idOf("fine-<n>")`                                                                                                                                                                                                                                                                       | as today                                                                                                                                                                                                                                     |
| O5, O6, O7, O9                       | test, type           | as today                  | unchanged: none reads an id                                                                                                                                                                                                                                                                                             | as today                                                                                                                                                                                                                                     |
| C9 integration (one assertion added) | integration test, CI | fixed, workerd            | the three entries' ids are `end:press-1`, `end:press-2`, `end:press-3`, as text                                                                                                                                                                                                                                         | per-tag ids                                                                                                                                                                                                                                  |
| Docs                                 | lint                 |                           | `pnpm lint-prose` over the changed Markdown                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                                              |

Why `O3 pinned` is a fixed case and not a property: it is the one shape 3360 names, and O2's property with (r) draws
the general case. Its name: "O3 pinned: a refused kept with its answer lost stays the step's one entry after any
number of wakes; the catch-up's shown is IdReused; a page that sent the press keeps the refusal and waits on nothing".
Its comment says it replaces the old bound, and links 3360.

O2's new clause reads each entry's names from its decoded body (`answers` of a `refused`, every id in `answers` of a
`shown`), counts each delivery id across the stream, and checks each count is at most 1. Timer ids (`timer:<ref>`) are
counted too.

## Generators

- **(a)** O1's scripts, as today (`scripts`, `troubled`).
- **(b)** one trouble on the output stream or any Ledger call, as today.
- **(d)** delivery ids, 1 to 255 characters. The edges drawn often move from `1, 249, 250, 255` (the edges of `shown:`)
  to `1, 251, 252, 255`: `end:` plus 251 characters is 255 and stays plain text, plus 252 is 256 and `child` hashes it.
  Named in O1's plant "join `end:${id}` as text".
- **(r)** new, a move added to `troubled`'s list: a lost refusal. It arms `{ _tag: "Outputs", at: 0, how: "lose" }`,
  appends a `Fail` to one drawn process under a drawn id (d), and delivers under `guarded`, so the next output append,
  most often that press's `refused`, is kept with its answer lost. It passes every earlier check (the id is fresh, the
  body fits the inbox admission, the append is kept) and reaches the one guard that matters, the Ledger's same-id check.
  Named in O2's plant. A boot that fires a due timer first takes the `lose` instead; that run is still a valid draw.
  The builder plants per-tag ids and checks O2 goes red on its own seeds at `check(60)`; if it does not, `troubled`
  draws (r) more often.

## Files

| File                                                            | What changes                                                                                                                                                                                                                                     | Product lines expected  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `kalfa/program/src/cloudflare/internal/outputs.ts`              | `END` constant; `append` uses it; module comment and `Outputs` docs                                                                                                                                                                              | about 10 (1 of logic)   |
| `kalfa/program/src/cloudflare/Runner.outputs.test.ts`           | header comment, `idOf`, (d)'s edges, (r), O1 and O1 pinned ids, O2 clause, O3 pinned rewrite, O3 scenario and O4 ids                                                                                                                             | 0 (about 60 test lines) |
| `kalfa/program/src/cloudflare/Runner.integration.test.ts`       | C9: one id assertion (K5)                                                                                                                                                                                                                        | 0 (about 4 test lines)  |
| `kalfa/program/docs/reference/view.md`                          | the two id bullets say `end:<delivery id>`, the type keeps the tag; the catch-up bullet says a `refused` the Ledger never kept is answered by the `shown`, and one it kept stays; drop the "is followed by one `shown`" bullet and its 3360 link | 0 (docs)                |
| `kalfa/program/docs/reference/streams.md`                       | the `outputs/` row: drop the caveat and link; ids `end:<delivery id>`, type `shown` or `refused`                                                                                                                                                 | 0 (docs)                |
| `kalfa/program/docs/explanation/about-views.md`                 | drop "but a `refused` whose answer was lost may be followed by a `shown`"                                                                                                                                                                        | 0 (docs)                |
| `kalfa/program/docs/explanation/about-the-cloudflare-runner.md` | "Why an output is caught up": each step has one id, `end:<delivery id>`, so a step whose entry landed, `shown` or `refused`, gets `IdReused`; only a `refused` the Ledger never kept reads as answered                                           | 0 (docs)                |
| `kalfa/program/docs/how-to/run-a-page-loop.md`                  | drop the parenthesis about the extra `shown`                                                                                                                                                                                                     | 0 (docs)                |
| `kalfa/program/GLOSSARY.md`                                     | **Output stream**: drop the last sentence; add "each under the id `end:<delivery id>`"                                                                                                                                                           | 0 (docs)                |
| `.changeset/program-output-entry-id.md`                         | new release note, `"@kalfa/program": patch` (doubt 1): each step's output entry is kept under one id, `end:<delivery id>`, so a `refused` whose answer was lost is no longer followed by a `shown`                                               | 0                       |

The ticket names three docs; `about-views.md`, `about-the-cloudflare-runner.md` and `run-a-page-loop.md` say the same
caveat or the old rule, so they change too. `docs/reference/cloudflare.md` and `how-to/run-programs-on-cloudflare.md`
name no ids and stay.

## Size

1. **One slice, one commit pair, as the laws-and-build skill runs it:** the laws first (red on main for O1, O1 pinned,
   O2 with (r), O3 pinned, O3 scenario, O4, C9), then `outputs.ts`, the docs, the glossary and the release note.
   About 1 file of code (10 lines), 2 test files (about 65 lines), 6 Markdown files, 1 release note. 1 to 2 agent
   hours. It cannot split: the id change without the laws turns them red, and the laws without the id change are red.

Checks: `nice -n 15 pnpm exec vitest run kalfa/program/src/cloudflare/Runner.outputs.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm lint`, `pnpm lint-prose`, `pnpm check`. C9 runs in CI.

## Words

No new domain word. `end` is the id's name only: the entries stay **Shown entry** and **Refused entry**. Do not coin
"end entry"; a doc that needs the id says "the step's id, `end:<delivery id>`". **Output stream** in
`kalfa/program/GLOSSARY.md` changes as in the files table; its `_Avoid_` line stays.

## What this plan cannot tell us

- Whether (r) draws the kept-`refused` case often enough at `check(60)`: nothing was run. The builder checks it with the
  plant (Generators, (r)).
- The cut-between-append-and-row-put path is reached only through the state it leaves, not by a real cut at that point
  (K3).
- The Stripe, EventStoreDB, OTP, Elm and Phoenix notes are recalled, not re-read for this plan.

## Findings

1. **A press id may start with `timer:` and share a timer's delivery id.** Timer steps use the delivery id
   `timer:<ref>` (`kalfa/program/src/internal/process.ts:481`). Inbox ids are any Ledger entry id, and the inbox
   admission refuses a `timeout` body but not a `timer:` id (`ViewAdmission.ts:82`). A press minted as `timer:<a real
   ref>` would share that timer step's delivery id: its tool keys, its span attribute and, before and after this
   change, its output id (`shown:timer:<ref>` today, `end:timer:<ref>` after). Refs are random UUIDs a page does not
   see, so it is unlikely, and it predates this ticket. Not fixed here.

## Open questions

None for the owner. For the lead: release-note bump, `patch` or `minor` (doubt 1)?
