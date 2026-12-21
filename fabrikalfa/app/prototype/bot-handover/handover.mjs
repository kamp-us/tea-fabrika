// Real RemoteLedger + on-disk SQLite. The gate, permission changes and host
// below are proposed trusted fixtures, not implementations of those services.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { defaults, RemoteLedger, Revision } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Stream } from "effect";

const run = Effect.runPromise;
const directory = await mkdtemp(join(tmpdir(), "bot-handover-"));
const path = join(directory, "ledger.sqlite");
const stream = "test/bot-writes";
let db;
let ledger;

async function reopen() {
  db?.close();
  db = new DatabaseSync(path);
  ledger = await run(
    Effect.service(RemoteLedger).pipe(Effect.provide(layer(fromNodeSqlite(db), defaults))),
  );
}

const append = (id, type, body, revision) =>
  run(ledger.append(stream, id, { type, body }, { expectedRevision: Revision.make(revision) }));

async function snapshot() {
  const rows = await run(Stream.runCollect(ledger.read(stream, Revision.make(0))));
  const selection = rows.findLast((row) => row.type === "writer");
  const started = rows.findLast((row) => row.type === "switch-started");
  return {
    revision: rows.at(-1)?.revision ?? 0,
    generation: selection?.body.generation,
    pendingSwitch: started?.revision > selection?.revision ? started.body : undefined,
    allowed: new Map(
      rows.filter((row) => row.type === "permission").map(({ body }) => [body.asker, body.allowed]),
    ),
    claims: rows.filter((row) => row.type === "admitted").map(({ body }) => body),
    results: new Map(
      rows.filter((row) => row.type === "settled").map(({ body }) => [body.claimant, body]),
    ),
  };
}

async function beginSwitch(generation, view, persist = append) {
  assert.equal(view.pendingSwitch, undefined);
  const change = { id: "switch:" + generation, from: view.generation, to: generation };
  await persist(change.id, "switch-started", change, view.revision);
  return change;
}

// A matching installer readiness report is an explicit fixture. The real
// installer must establish it before selection changes. A failed preparation
// after recording switch-started leaves affected writes paused.
async function finishSwitch(view, proof) {
  const change = view.pendingSwitch;
  if (
    !change ||
    proof.kind !== "ready" ||
    proof.id !== change.id ||
    proof.from !== change.from ||
    proof.to !== change.to
  )
    return false;
  await append(
    "selected:" + change.id,
    "writer",
    { generation: change.to, switchId: change.id },
    view.revision,
  );
  return true;
}

async function install(generation, view) {
  const change = await beginSwitch(generation, view);
  assert.equal(await finishSwitch(await snapshot(), { ...change, kind: "ready" }), true);
}
const permit = (asker, allowed, view) =>
  append(randomUUID(), "permission", { asker, allowed }, view.revision);

// Trusted program identity is separate from deployment generation and the
// asker's broad permission grant. The real binding must come from the runner
// or old route itself. These labels are fixture identities, not caller input.
const jobs = new Map([
  ["old-close", "close"],
  ["delivery", "queue"],
]);

function admissible(view, request) {
  if (view.pendingSwitch) return "installation pending";
  if (view.generation !== request.generation) return "stale writer";
  if (!view.allowed.get(request.asker)) return "permission refused";
  if (jobs.get(request.program) !== request.operation) return "job refused";
  if (view.claims.some((claim) => claim.attempt === request.attempt))
    return "attempt already admitted";
  if (
    view.claims.some(
      (claim) => claim.target === request.target && !view.results.has(claim.claimant),
    )
  ) {
    return "target pending";
  }
  return "fresh";
}

// A different process invocation always generates a different claimant, even for
// the same logical ask/attempt. Only the live continuation of its first append
// may call the host. A transport retry/recovered successful reply never grants
// dispatch. On any ambiguous append result, do not send.
async function admit(view, request, send, persist = append) {
  const verdict = admissible(view, request);
  if (verdict !== "fresh") return verdict;
  const claim = { ...request, claimant: randomUUID() };
  let placed;
  try {
    placed = await persist(claim.claimant, "admitted", claim, view.revision);
  } catch (error) {
    if (error._tag === "RevisionConflict") return "stale view";
    throw error;
  }
  await send(claim, placed);
  return "admitted";
}

// Only trusted evidence about this exact attempt can finish it. Read-only
// observations of the PR are deliberately insufficient. A result never changes
// the writer generation, even if recorded by someone after the switch.
async function settle(evidence) {
  const view = await snapshot();
  const claim = view.claims.find((entry) => entry.claimant === evidence.claimant);
  if (
    !claim ||
    claim.generation !== evidence.generation ||
    claim.attempt !== evidence.attempt ||
    claim.target !== evidence.target ||
    claim.asker !== evidence.asker ||
    claim.operation !== evidence.operation ||
    claim.program !== evidence.program ||
    evidence.kind !== "definitive host result"
  )
    return false;
  if (view.results.has(claim.claimant)) return false;
  await append("result:" + claim.claimant, "settled", evidence, view.revision);
  return true;
}

const close = {
  generation: 1,
  program: "old-close",
  operation: "close",
  target: "repo/pr/7",
  attempt: "old-ask",
  asker: "old-caller",
};
const queue = {
  generation: 2,
  program: "delivery",
  operation: "queue",
  target: close.target,
  attempt: "delivery-ask",
  asker: "delivery",
};
const sends = [];
const send = (claim) => {
  sends.push(claim);
};
// The host can apply a call arbitrarily late. It may also be changed by a person.
const host = new Map([[close.target, "open"]]);

try {
  await reopen();
  await append("initial", "writer", { generation: 1 }, 0);
  await permit(close.asker, true, await snapshot());
  await permit(queue.asker, true, await snapshot());

  // Installation wins after old caller has already checked permission.
  const staleOld = await snapshot();
  // An installer that fails before starting its switch leaves the old route
  // selected and still eligible. Here the subsequent switch succeeds.
  const beforeSwitch = new Error("simulated failure before switch commit");
  await assert.rejects(
    beginSwitch(2, staleOld, () => {
      throw beforeSwitch;
    }),
    beforeSwitch,
  );
  assert.deepEqual(await snapshot(), staleOld);
  assert.equal(admissible(await snapshot(), close), "fresh");
  await install(2, staleOld);
  assert.equal(await admit(staleOld, close, send), "stale view");
  assert.equal(await admit(await snapshot(), close, send), "stale writer");
  assert.equal(sends.length, 0);
  console.log("install first: old authorization cannot admit a late close");

  // Another deployment gives the old route a fresh generation. Close wins this
  // time, and installing from the same stale view must fail and reread.
  await install(3, await snapshot());
  const old = { ...close, generation: 3, attempt: "close-7" };
  const oldView = await snapshot();
  let firstPlacement;
  assert.equal(
    await admit(oldView, old, (claim, placed) => {
      send(claim);
      firstPlacement = placed;
    }),
    "admitted",
  );
  const original = sends[0];
  await assert.rejects(beginSwitch(4, oldView), { _tag: "RevisionConflict" });

  // Ledger answers an EXACT repeated append with the original placement, even
  // at the old expectedRevision. Treating that answer as a fresh grant would
  // send twice. This raw append is a counterexample, never a send.
  const repeated = await append(original.claimant, "admitted", original, oldView.revision);
  assert.deepEqual(repeated, firstPlacement);
  await assert.rejects(
    append(original.claimant, "admitted", { ...original, operation: "queue" }, oldView.revision),
    { _tag: "IdReused" },
  );
  assert.equal((await snapshot()).claims.length, 1);
  assert.equal(sends.length, 1);
  console.log("close first: exact append replay returns original success, grants no new send");

  // Starting an installation pauses affected writes. It fails after recording
  // its intent. The prior generation remains the last valid selection, but
  // neither writer can use it until the same switch is repaired.
  const delivery = { ...queue, generation: 4 };
  const change = await beginSwitch(4, await snapshot());
  const failedPreparation = { ...change, kind: "failed" };
  assert.equal(await finishSwitch(await snapshot(), failedPreparation), false);
  await reopen();
  const failedInstall = await snapshot();
  assert.equal(failedInstall.generation, 3);
  assert.deepEqual(failedInstall.pendingSwitch, change);
  assert.deepEqual(failedInstall.claims, [original]);
  assert.equal(await admit(failedInstall, old, send), "installation pending");
  assert.equal(await admit(failedInstall, delivery, send), "installation pending");
  assert.equal(
    await finishSwitch(failedInstall, { ...change, id: "wrong-switch", kind: "ready" }),
    false,
  );
  assert.equal(await finishSwitch(failedInstall, { ...change, kind: "ready" }), true);
  assert.equal((await snapshot()).pendingSwitch, undefined);
  assert.equal(host.get(close.target), "open");
  assert.equal(await admit(await snapshot(), delivery, send), "target pending");
  assert.equal(await admit(await snapshot(), old, send), "stale writer");

  // A person closes and reopens the PR while the old host call remains pending.
  host.set(close.target, "closed");
  assert.equal(await admit(await snapshot(), delivery, send), "target pending");
  host.set(close.target, "open");
  assert.equal(await admit(await snapshot(), delivery, send), "target pending");
  assert.equal(
    await admit(
      await snapshot(),
      {
        ...delivery,
        target: "repo/pr/8",
        attempt: "queue-8",
      },
      send,
    ),
    "admitted",
  );
  assert.equal(sends.length, 2);
  console.log("repair: pending switch and PR 7 survive restart, matching repair lets PR 8 proceed");

  // Permission changes must join the same order if they can race admission.
  // Here the permission record is a fixture for the final trusted decision.
  const stalePermission = await snapshot();
  await permit(queue.asker, false, stalePermission);
  const queue9 = { ...delivery, target: "repo/pr/9", attempt: "queue-9" };
  assert.equal(await admit(stalePermission, queue9, send), "stale view");
  assert.equal(await admit(await snapshot(), queue9, send), "permission refused");
  await permit(queue.asker, true, await snapshot());
  // Even though permission is allowed again, an authorization from before
  // the revoke/regrant pair cannot commit its stale decision.
  assert.equal(await admit(stalePermission, queue9, send), "stale view");

  // The late close now applies. Its observed effect could equally have been an
  // outside close, so it cannot be credited to the original asker on its own.
  host.set(close.target, "closed");
  const evidence = { ...original, kind: "definitive host result", result: "closed" };
  assert.equal(await settle({ ...evidence, kind: "observed closed" }), false);
  assert.equal(await settle({ ...evidence, generation: 4 }), false);
  assert.equal(await settle({ ...evidence, program: "delivery" }), false);
  assert.equal(await settle({ ...evidence, asker: "delivery" }), false);
  assert.equal(await settle({ ...evidence, attempt: "queue-8" }), false);
  assert.equal(await settle({ ...evidence, target: "repo/pr/8" }), false);
  assert.equal(await admit(await snapshot(), delivery, send), "target pending");
  assert.equal(await settle(evidence), true);
  assert.equal(await settle(evidence), false);
  await reopen();
  const settled = await snapshot();
  assert.equal(settled.results.get(original.claimant).asker, old.asker);
  assert.equal(settled.results.size, 1);
  assert.equal(settled.generation, 4);
  assert.equal(await admit(settled, { ...old, generation: 4 }, send), "attempt already admitted");
  assert.equal(sends.length, 2);
  // Host eligibility remains a separate check: reopening permits delivery to
  // submit a new attempt after the old one is conclusively settled.
  host.set(close.target, "open");
  assert.equal(await admit(await snapshot(), delivery, send), "admitted");
  assert.equal(sends.length, 3);
  console.log("late exact result settles the original caller only, no replayed sends");

  // Lose the append reply itself before the caller can reach the host. The
  // orphaned claim could also represent a send whose reply was lost. A
  // restarted invocation cannot tell the difference and cannot replay it.
  const replyLost = new Error("simulated crash before append reply");
  const persistThenCrash = async (...args) => {
    await append(...args);
    throw replyLost;
  };
  await assert.rejects(admit(await snapshot(), queue9, send, persistThenCrash), replyLost);
  await reopen();
  const orphaned = await snapshot();
  assert.ok(orphaned.claims.some((claim) => claim.attempt === queue9.attempt));
  assert.equal(await admit(orphaned, queue9, send), "attempt already admitted");
  assert.equal(
    await admit(orphaned, { ...queue9, attempt: "new-queue-9" }, send),
    "target pending",
  );
  assert.equal(sends.length, 3);
  console.log("lost admission reply: restart finds a pending claim and sends nothing");

  // The selected build can contain the old close handler and new Delivery.
  // They have the same generation, but each is bound to its own job. Here the
  // earlier Delivery queue on PR 7 is still pending and wins over a new close.
  const sameBuildClose = { ...close, generation: 4, attempt: "new-close-7" };
  const sameBuild = await snapshot();
  assert.equal(sameBuild.generation, sameBuildClose.generation);
  assert.equal(sameBuild.generation, delivery.generation);
  assert.equal(sameBuild.allowed.get(sameBuildClose.asker), true);
  assert.equal(sameBuild.allowed.get(delivery.asker), true);
  assert.equal(await admit(sameBuild, sameBuildClose, send), "target pending");

  const free = { target: "repo/pr/10", attempt: "free-10" };
  assert.equal(
    await admit(sameBuild, { ...sameBuildClose, ...free, operation: "queue" }, send),
    "job refused",
  );
  assert.equal(
    await admit(sameBuild, { ...delivery, ...free, operation: "close" }, send),
    "job refused",
  );
  assert.equal(await admit(sameBuild, { ...sameBuildClose, ...free }, send), "admitted");
  assert.equal(sends.length, 4);
  console.log(
    "same build: distinct jobs cannot swap, pending queue holds a new close, unrelated close proceeds",
  );
} finally {
  db?.close();
  await rm(directory, { recursive: true, force: true });
}

// Limits: this exercises serialized compare-and-append and disk recovery. It
// assumes all affected host writers use this protected stream, caller/writer
// identities and evidence are authenticated outside this model, and the actual
// host boundary performs no automatic resend. An admitted-but-never-sent call
// is conservatively pending too. GitHub's ability to supply exact late evidence,
// active installation routing, and atomic permission checks are not proved.
