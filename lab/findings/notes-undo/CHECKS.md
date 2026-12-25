# Why this is the proposed minimum

25 December 2026 · [Short version](./PROGRAM.md) · [Control](./desk.fab) · [Candidate](./v1/desk.fab) · [Installed results](./INSTALLED.md)

## A real checker and two sets of declarations

The [checker](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/fabsh/src/Script.ts#L426-L430) and Program source in this lab snapshot match
main `87c0df7dd` and [the manual draft](https://github.com/kamp-us/tea-fabrika/commit/dc7fd4a346f2c9e6a421872c3e190621f609bb5a) in those source folders.
Node 26.13.0 checked the files directly. No running job, host, model, new syntax or permissions.

- **Control.** The [draft declarations](https://github.com/kamp-us/tea-fabrika/tree/dc7fd4a346f2c9e6a421872c3e190621f609bb5a/.kalfa/packs/first) gave two steps, one input, seven
  events, zero endings, a book role and a commits requirement. Changing the target of `changed` to `heard`
  failed. That input takes notes. The other input takes a path and a change.
- **Candidate.** Declaration stand-ins gave two steps, one input, eight events, zero endings, and requirements
  for `commits.changes` and `book.active`. The candidate against the original pack failed at `scanned`.
  Both prompt lines `desk --branch main with { book: @mine } as today` and `@today scan` passed
  [prompt checking](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/fabsh/src/Check.ts#L384-L409). The positional forms `desk main with { book: @mine } as today`
  and `@mine archive 1` failed on the control.
- **Binding.** The prompt can accept the name before knowing whether the target serves a use.
  [Kalfa OS](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/os/src/Bindings.ts#L136-L158) checks the
  [actual offer](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/fabsh/src/Uses.ts#L167-L196). We called both functions on the inferred use.
  Same script, same alias, five choices for its provider.

| Offer bound to `book`                       | Prompt   | Binding                    |
| ------------------------------------------- | -------- | -------------------------- |
| Example `notes` offering `active` v1        | Accepted | Accepted                   |
| Example `notes3` offering the same contract | Accepted | Accepted                   |
| Unmodified draft Notes                      | Accepted | Refused, missing operation |
| Same operation returning a string           | Accepted | Refused, answer            |
| Same shape, only version 2                  | Accepted | Refused, version           |

The two accepted offers test the type boundary. Neither implements the proposed runtime.
The [replacement lab](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/REPORT.md#notes-replaced) tests behavior under a different harness.

## The runtime contract, with ways to break it

1. **Remember the process behind the alias.** One durable request belongs to a caller and a target record.
   Bind its operation, version and input. Reject conflicting reuse. A fresh Enter gets a new identity.
   Keep a typed success or expected failure with its request. Delivering an old request can recover that
   answer without replaying its writes or events. Recheck authority before disclosing an answer.
   A new job under the same name [revived an archived note](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/test/replace.test.ts#L314-L331).
   Existing [mail](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/.kalfa/decisions/0020-programs-meet-by-mail.md) and
   [receipt design](https://github.com/kamp-us/tea-fabrika/issues/3785) point the same way. A transport sequence alone
   [did not carry that identity across clients](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/construction/examples/7e-upstream-client.test.ts).
2. **Commit one program step.** Stage writes, public events, the request outcome and new work in one process.
   On an uncaught expected failure, discard the writes and new work and retain the failure answer.
   An interrupted, unconfirmed step must recover from its record. Do outside work through saved commands.
   Memory and durable implementations need the same rollback rule. Removing a wrapper let one caller keep a
   note, a pin and a consumed number after failure. The [other caller failed to compile](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/edits/results/wrapper.json).
   The [joined kernel](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/edits/REPORT.md#4a-the-deletion-control) preserved rollback without Undo.
   The [main step record](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/program/src/internal/machine.ts#L148-L175)
   has writes, events and timers but lacks a general typed reply field. That extension is still a proposal.
3. **Give a durable value a stable owner and name.** Combine the process identity and an explicit key.
   Use the name once at construction. Refuse duplicates, orphaned data and incompatible schemas before accepting
   new work. Swaps, insertions and reversed loops [kept their values by name](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/construction/examples/6-order.test.ts#L45-L98).
   A positional counterexample is two integer counters, 1 and 20. Swap their declarations. Both still decode,
   but they trade owners. [Decision 1825](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/.kalfa/decisions/1825-a-programs-state-is-named-states-declared-once.md)
   had already rejected that. A private `TxRef` plus a codec yielded
   [1, 2, **1** after reopen](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/edits/REPORT.md#4b-the-private-counter). Explicit writes yielded 1, 2, 3.
   Reconstructing a value does not tell the store when it changed.
4. **Keep history in the library.** A successful Save that clears a draft can be undone as one edit without
   giving its ID back. A failed Save consumes no ID. Equal screens can require [opposite Undo decisions](./REPORT.md).
   For multi-state Undo, observe all staged changes and allow refusal before commit, or enforce the full set of
   writers in the types. Plain wrappers can silently omit a write. Removing the other Undo command
   [changed who could undo a save](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/edits/REPORT.md#2-the-same-save-with-one-command-taken-away).
   Record the policy locally. The field-selection trial refused edits with more than 64 changed places.
   Do not promise arbitrary Undo across migrations or put a domain-specific Undo primitive in Kalfa.
5. **Separate the retained reply, the event and the current output.** On reopen after archiving milk, the
   [old search](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/construction/examples/7c-output.test.ts) returned milk and bread. A new read saw
   bread. After Undo it saw both. A [new edge starts live](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/.kalfa/guidelines/programs/fabsh.md#L689-L710).
   Resuming an existing edge keeps its place. Replaying the log from zero cannot prove a late connection works.
   [The original pipe](https://github.com/kamp-us/tea-fabrika/commit/58582044dd40c74cdeca5b1ca8165bc373cbc644) and the
   [later ruling](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) explain why replacing an event with its latest
   value loses occurrences.
6. **Read where the result is used.** The [two designs](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/test/replace.test.ts#L98-L202)
   differ when Brief is down. A separate process can save a reading earlier. With Brief as reader, the
   saved reading and announcement are one step. A crash before that may cause two reads and one announcement.
   One [measured scan](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/results/cost.json) cost 8 rows and 989 bytes there, against 12 rows and
   1,494 bytes through the extra process. This is a single workload, with a fake Git source and hand-bound
   role. It measures storage, not latency. Neither path promises a snapshot at Enter.

## What the dependencies buy

The [workspace](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/pnpm-workspace.yaml) pins Effect 4.2.1 and tea 0.40.1. The
[upstream Effect 4.2.2 TxRef](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/TxRef.ts#L1-L40)
and [RpcGroup](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/rpc/RpcGroup.ts) files matched the checked
[upstream head](https://github.com/Effect-TS/effect/blob/ea61d0c6791dfde3b3e5865884aa5b768b757e66/packages/effect/src/TxRef.ts). `Effect.tx` composes local changes. Conflicts
can rerun the work. A read of an external service or emission to another process cannot safely be an
unrecorded side effect there. [The transaction trials](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/upstream/tx/REPORT.md) cover the local boundary.

Kalfa's [journal adapter](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/program/src/internal/journal.ts#L1-L13) uses tea. The
[pinned journal](https://github.com/kamp-us/tea/blob/c9b406a03c17472c0531e1f757deccc3e5246fd1/packages/tea/src/internal/journal/index.ts#L47-L81)
and [upstream journal](https://github.com/kamp-us/tea/blob/ea67da9d7d138b0e0c9595ebdbdd94233ad2d6b5/packages/tea/src/internal/journal/index.ts#L47-L81) agree on all-or-none
append and reopening to read after an uncertain write. A fence checks the expected head. A
[kept answer](https://github.com/kamp-us/tea/blob/ea67da9d7d138b0e0c9595ebdbdd94233ad2d6b5/packages/tea/src/effect/answers.ts#L18-L35) belongs to a delivery and part.
It is useful machinery for a command, separate from an authorized public reply to another program.
A [failed restore](https://github.com/kamp-us/tea/blob/ea67da9d7d138b0e0c9595ebdbdd94233ad2d6b5/packages/tea/src/internal/engine/restore.ts#L9-L33) cannot become a new empty notebook.

The [init condition](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/program/src/internal/machine.ts#L263-L277) distinguishes birth from reopen.
A [startup default](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/os/src/Defaults.ts#L124-L163) selects a project activation answer by program,
version and operation. Two notebooks with the same code and different contents defeat it as a way to get
a live notebook's data. Keep [one-time copying](./INSTALLED.md) explicit.

## Confidence and scope

The [independent review](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/redteam/joined/REPORT.md) found 24 failures despite 1,440 interruption points
without a lost, partial or doubled step. The [newer report](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8055094391)
counts 31 replacement tests and 68 edit tests, all in a lab. The controller and the fake role do not prove
a running pack can serve a read, that a room may receive it, or that a failed upgrade preserves every older
Undo operation. No change in production rights, API, syntax or CI follows from these results.

## Recheck the examples locally

<details>
<summary>Static checks with the repository tools and the original program declarations</summary>

From a checkout of this research revision with its pnpm workspace installed and the draft commit available
locally. Run from the repository root. This only reads the three example modules and inspects declarations.
The temporary directory lets the pack resolve its normal workspace dependency. Remove it after the check.
The structures below are stand-ins at the existing checker boundary. None provides a runtime implementation.

```sh
set -eu
dir=$(mktemp -d "$PWD/kalfa/fabsh/.doc-check-XXXXXX")
git archive dc7fd4a346f2c9e6a421872c3e190621f609bb5a \
  .kalfa/packs/first/notes.fab.ts .kalfa/packs/first/watch.fab.ts .kalfa/packs/first/brief.fab.ts \
  | tar -x -C "$dir" --strip-components=3
cd "$dir"
node --input-type=module <<'NODE'
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { cannotFill } from "../../os/src/Bindings.ts"
import { checkScript } from "../src/index.ts"
import { declaration as notes } from "./notes.fab.ts"
import { declaration as watch } from "./watch.fab.ts"
import { declaration as brief } from "./brief.fab.ts"
const entry = declaration => ({ declaration, version: "1", room: "first", registration: "/packs/first/" + declaration.name })
const check = (source, declarations = [watch, brief], actors=[["book",entry(notes)]], args={branch:"main"}) => checkScript({
  name: "desk", handle: {path: "/packs/first/desk", revision: "doc"}, source,
  programs: new Map(declarations.map(d=>[d.name,entry(d)])), actors: new Map(actors)
},args)
import { Program } from "@kalfa/program"
import { check as promptCheck, serves } from "../src/index.ts"
const { Schema } = Program
const Path = Schema.NonEmptyString
const Batch = Schema.Struct({change:Path,paths:Schema.Array(Path)})
const Note = Schema.Struct({id:Schema.Int, text:Schema.NonEmptyString, archived:Schema.Boolean})
const active = {operation:"active", version:"1",input:Schema.Struct({}),answer:Schema.Array(Note),events:{}}
const contract = {...active,role:"book", path:[]}
class Book extends Program.Service()("lab/Book") {}
const blank = {args:{}, inputs:{}, events:{}, outputs:{}, startup:{actions:[]}, needs:[]}
const withBook = name=>Program.make(name,{...blank,inputs:notes.inputs, provides:[active]})
const book = withBook("notes")
const {changed,...rest} = watch.events
const files = Program.make("watch",{...blank, args:watch.args, inputs:watch.inputs, events:{...rest,scanned:Batch}, needs:watch.needs})
const report = Program.make("brief",{...blank,inputs:{review:Batch.annotate({actions:["review"]})}, events:{...brief.events, unavailable:Schema.Struct({})}, needs:[{service:Book,contract}]})
const start = "desk --branch main with { book: @mine } as today"
const read = file => readFileSync("../../../lab/findings/notes-undo/" + file, "utf8")
const control = read("desk.fab")
const candidate = read("v1/desk.fab")
const first = check(control)
const second = check(candidate, [files, report], [])
assert.equal(first._tag, "Success")
assert.equal(second._tag, "Success")
assert.equal(check(control.replace("@report.changed", "@report.heard"))._tag, "Failure")
assert.equal(check(candidate)._tag, "Failure")
for (const [loaded, provider, count] of [[first, notes, 7], [second, book, 8]]) {
  const { declaration, uses, steps } = loaded.success
  assert.equal(steps.length, 2)
  assert.equal(Object.keys(declaration.events).length, count)
  assert.deepEqual(Object.keys(declaration.inputs), ["scan"])
  const desk = { ...entry(declaration), uses }
  const choices = {
    programs: new Map([["desk",desk],["notes",entry(provider)]]),
    actors: new Map([["mine",entry(provider)],["today",desk]])
  }
  for (const line of [start, "@today scan", '@mine find --text ""', '@mine find --text "wrong cart"', "@mine archive --id 1"])
    assert.equal(promptCheck(line, "prompt", choices)._tag, "Success", line)
  for (const line of ["desk main with { book: @mine } as today", "@mine archive 1"])
    assert.equal(promptCheck(line, "prompt", choices)._tag, "Failure", line)
}
const {uses} = second.success
const need = uses.find(u => u.role === "book")
const bad = Program.make("bad_answer", {...blank, provides: [{...active, answer:Schema.String}]})
const v2 = Program.make("v2", {...blank, provides: [{...active, version:"2"}]})
for (const [target, reason] of [[book,null],[withBook("notes3"),null],[notes,"operation"],[bad,"answer"],[v2,"version"]]) {
  const provider = entry(target)
  const prompt = promptCheck(start, "prompt", {
    programs:new Map([["desk",{...entry(second.success.declaration),uses}]]),
    actors:new Map([["mine",provider]])
  })
  assert.equal(prompt._tag, "Success")
  assert.equal(serves(need,provider).failure ?? null, reason)
  assert.equal(cannotFill({uses},"book","mine",provider) === undefined, reason === null)
  console.log(target.name, reason ?? "accepted")
}
NODE
cd ../../..
printf 'Check finished in %s\n' "$dir"
```

</details>
