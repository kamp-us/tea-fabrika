---
summary: Whether the current landing script can supply the older Tracker evidence caller using checked imports, inputs and routes.
---

# Can landing still supply Tracker's checked evidence?

Yes, in the local checker. The [Tracker answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813)
still requires recording checked evidence against a specific criterion and opening. The
[pack answer](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635) keeps ticket completion with
Tracker. Its new [landing script](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/packs/fabrika/land.fab)
gives the caller `done { commit }` or `stopped {}` and accepts `answer` and `fix`.

The [older caller](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/settle/settle_land.fab)
passes the commit to a verifier and then the verifier's checked evidence to a recorder. Its
[checker](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/settle/check.ts)
defines those two programs' types for the trial. Keep those types for comparison. The current caller needs a
planner, both forwarded inputs and an explicit field map from the public commit to that old verifier's `head`.
Use `commit` in new callers. `head` below belongs to the historical fixture.

```fab
@landing: done  -> @check.verify { head: commit }
@check: checked -> @save.record
```

A recorded merge can satisfy one criterion while a screenshot is still missing. The recorder can report
`remaining`, `closed` or `rejected` as before. The real write must still check current permission, the
criterion, its wording version, the opening and the evidence. Reopen the criterion and replay the old
request after losing its reply. The original receipt stands and the new opening stays open.
[Tracker's answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) covers these
rules.

The public room connection is a different caller. A live `@t7: done -> @after.check` can request a check
of the merged commit, as the
[static example](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/etc/check_after_land.fab)
does. It uses the public ending. A newly approved connection starts at its saved position, so a `done` event
saved before the connection needs an explicit request. The external merge can predate the event.
An existing connection catches up while access holds. Recover an interrupted check using the original request id. Adding the evidence caller gives no
reason to issue another CI request or address a private child.
[Live connections](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970) ·
[Event order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900854762)

## Repeat the check

Use Node 26.13.0 with the dependencies installed in a checkout of
[647853a2](https://github.com/kamp-us/tea-fabrika/commit/647853a2c8ffb0b7613acae70e4682cee899877a).
The historical caller must be available to Git at
[8bfa1ebd](https://github.com/kamp-us/tea-fabrika/commit/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941).
If the historical caller is missing, run `git fetch origin 8bfa1ebdbe4eafd083eee6eddac0ac28f5358941`.
Run from the research checkout's root. This reads the real scripts, compiler and catalog. The two temporary
declarations have the old checker types. Their old room names allow comparison with the original caller,
and the adapted caller imports them from a separate trial room. They exist only in the Node process.

```sh
node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { compile } from "./kalfa/fabsh/prototype/fabrika/compile.mjs";
import { declarations } from "./kalfa/fabsh/prototype/fabrika/catalog.mjs";
import { sources } from "./kalfa/fabsh/prototype/fabrika/sources.mjs";
import { createProject, execute } from "./kalfa/fabsh/prototype/fabrika/lab.mjs";

const old = execFileSync("git", ["show",
  "8bfa1ebdbe4eafd083eee6eddac0ac28f5358941:kalfa/program/prototype/flow-run/calls/ordinary/settle/settle_land.fab"], { encoding: "utf8" });
const args = { ticket: "ticket", criterion: "criterion-id", opening: "opening-id" };
const evidence = { evidence: "checked-evidence" };
const rejected = { why: "text" };
const verify = { args, inputs: { verify: { head: "commit" } },
  events: { checked: evidence, rejected } };
const record = { args, inputs: { record: evidence }, events: {
  closed: { close: "ticket-close" }, remaining: { remaining: "remaining-criteria" }, rejected } };
const fixture = { ...declarations, "@github": {},
  "/packs/fabrika/verify_landing": verify, "/packs/fabrika/record_evidence": record,
  "/trial/verify_landing": verify, "/trial/record_evidence": record };
const check = (script) => compile("/etc/settle_land",
  { ...sources, "/etc/settle_land": script }, fixture);
function fail(label, script, error) {
  assert.throws(() => check(script), (e) => {
    console.log(label, e.message);
    return error.test(e.message);
  });
}

fail("old", old, /planner/);
const planned = old.replace("use land, verify_landing, record_evidence\nuse @github",
  "use land\nfrom /trial use verify_landing, record_evidence")
  .replace("--builder land.builder", "--planner land.planner\n       --builder land.builder")
  .replace("land --ticket $ticket --builder", "land --ticket $ticket --planner $planner --builder");
fail("old field", planned, /Missing field head/);
const routed = planned.replace("@check.verify", "@check.verify { head: commit }")
  .replace("inputs fix landing.fix", "inputs answer landing.answer\n       fix landing.fix");
const current = check(routed);
assert.deepEqual(current.inputs.answer, { choice: "text" });
assert.deepEqual(current.inputs.fix, { notes: "text" });
assert.equal(current.steps.landing.name, "/packs/fabrika/land");
assert.equal(current.edges["check.checked"].to.name, "save.record");
assert.equal(Object.keys(current.edges).length, 7);
console.log("adapted", Object.keys(current.outputs).join(" "), "7 routes");

fail("bare", routed.replace("@check.verify { head: commit }", "@save.record { evidence: commit }"), /needs checked-evidence/);
fail("missed", routed.replace(/^@save: rejected.*$/m, ""), /Unhandled event/);
fail("answer", routed.replace("inputs answer landing.answer\n       fix", "inputs fix"), /answer/);
fail("fix", routed.replace(/\n       fix landing.fix/, ""), /fix/);

const merged = execute(createProject(), "t7").ending;
assert.deepEqual(merged, { event: "done", data: { commit: "m1" } });
const head = merged.data[current.edges["landing.done"].to.map.head];
assert.equal(head, "m1");
console.log("real lab final", merged, "verifier input", { head });
NODE
```

## Results from December 21, 2026

| Trial                                                                | Result                                                    |
| -------------------------------------------------------------------- | --------------------------------------------------------- |
| Old caller                                                           | Missing required `--planner` for landing                  |
| Add planner and explicit imports                                     | Missing field `head` for `check.verify`                   |
| Adapt both public inputs and the field map                           | Compiled. Seven routes, four endings                      |
| Pass commit as evidence                                              | `save.record.evidence needs checked-evidence, got commit` |
| Drop the recorder's rejection route                                  | `Unhandled event @save: rejected`                         |
| Drop answer or fix forwarding                                        | No public input answers the respective question           |
| Run the actual local landing rehearsal and project its public result | `done { commit: "m1" }` maps to `{ head: "m1" }`          |

The [compiler](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/kalfa/fabsh/prototype/fabrika/compile.mjs)
checked the routes and types, including the checked-evidence route. The
[landing rehearsal](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/kalfa/fabsh/prototype/fabrika/lab.mjs)
returned the simulated merged commit separately. The trial did not execute the verifier or recorder,
prove evidence authenticity, test a live room connection or write to a provider. It leaves their
production implementation and real acceptance runs to the build. External cost was $0.

## Does a restart refill the automatic fixes?

The [adopted script](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/packs/fabrika/land.fab) limits four routes. A confirmed
builder interruption uses one automatic retry in this example. Three rounds of CI failures use nine fixes. Two requests
for changes and a failed delivery use three more. A third request for changes must wait. The same ticket
and the same words can mean a retry of one answer or a new job. Check both.

Run this second block from the same checkout. It uses the published example scripts unchanged.
The budget and charges are simulated. Only the project's saved JSON crosses the restart.

```sh
node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { createProject, execute } from "./kalfa/fabsh/prototype/fabrika/lab.mjs";

const round = ["failed", "failed", "failed", "passed"];
const db = createProject();
db.budgetCents = 5000;
const first = execute(db, "t7", {
  stuckOnce: true,
  ci: [...round, ...round, ...round, "passed"],
  reviews: ["changes", "changes", "approved", "changes"],
  deliveryFailed: true,
});
const fixes = (project) =>
  Object.values(project.turns).filter(t => t.role === "builder" && t.input === "fix").length;
assert.equal(first.question.input, "fix");
assert.equal(fixes(db), 13);
assert.equal(first.spent, 1840);
const resumed = JSON.parse(JSON.stringify(db));
const wait = execute(resumed, "t7");
assert.deepEqual(wait.question, first.question);
assert.deepEqual(resumed.turns, db.turns);
assert.equal(wait.spent, first.spent);
const answer = { ...wait.question, data: { notes: "Keep the shortcut" } };
const end = execute(resumed, "t7", { answer });
assert.deepEqual(end.ending, { event: "done", data: { commit: "m1" } });
assert.equal(end.spent, 1990);
assert.equal(fixes(resumed), 14);
const tracked = ["turns", "turnEnds", "pushes", "builds", "checkResults",
  "reviews", "reviewVerdicts", "merges"];
const work = (project) => Object.fromEntries(tracked.map(key => [key, project[key]]));
const saved = structuredClone(resumed);
const retry = execute(resumed, "t7", { answer });
assert.deepEqual(retry.ending, end.ending);
assert.deepEqual(work(resumed), work(saved));
assert.deepEqual(resumed.receipts, saved.receipts);
assert.deepEqual(resumed.jobs.t7.messages, [answer]);
const changed = execute(resumed, "t7", { answer: { ...answer, data: { notes: "Remove it" } } });
assert.equal(changed.status, "held");
assert.match(changed.reason, /different contents/);
assert.deepEqual(resumed.jobs.t7.messages, [answer]);
const again = execute(resumed, "again");
assert.deepEqual(again.ending, end.ending);
assert.deepEqual(work(resumed), work(saved));
assert.equal(Object.keys(resumed.receipts).length - Object.keys(saved.receipts).length, 15);
assert.deepEqual(Object.values(resumed.merges).map(m => m.status), ["failed", "merged"]);
console.log("13 automatic fixes, same question, one authorized fix, one merge.");
NODE
```

The run waited after 13 automatic fixes at an illustrative $18.40. Restoring the same question added
no turn. Answering it bought one fix and one review, reaching $19.90. The first delivery had failed.
The next merged as `m1`. Retrying the answer and starting a new job against the same ticket each
returned `m1`. The retry added no receipts. Reusing its id with different notes failed. The fresh job
added 15 receipts for its own setup and checks. It added no paid turns, pushes, builds,
reviews or deliveries.

This is one reachable sequence. It establishes neither a general maximum for every caller nor a limit on cost.
The [checker must consider nested routes and shared processes](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675).
A caller that cannot prove a finite bound must show it as unknown. Real outage recovery and billing
remain part of the two acceptance runs.
