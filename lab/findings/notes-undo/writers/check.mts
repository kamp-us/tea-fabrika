import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Effect, Exit } from "effect";
import { open } from "./Notes.mts";

const makeCases = Effect.gen(function* () {
  const notebook = yield* open();
  yield* notebook.type({ text: "milk" });
  const id = (yield* notebook.saveFromScratchpad()).id;
  assert.equal(id, 7);
  const afterSave = yield* notebook.snapshot;
  assert.deepEqual(yield* notebook.undoDraft, { use: "edits" });
  assert.equal(yield* notebook.snapshot, afterSave);
  yield* notebook.type({ text: "bread" });
  const afterTyping = yield* notebook.snapshot;
  assert.deepEqual(yield* notebook.undo, { blockedBy: "draft" });
  assert.equal(yield* notebook.snapshot, afterTyping);

  const a = yield* open(afterTyping);
  const b = yield* open(afterTyping);
  assert.equal(yield* a.undoDraft, "ok");
  yield* b.clear();
  assert.deepEqual(yield* a.active, yield* b.active);
  assert.equal(yield* a.text, "");
  assert.equal(yield* b.text, "");
  return { a: yield* a.snapshot, b: yield* b.snapshot };
});

const check = Effect.fnUntraced(function* (cases: { a: string; b: string }) {
  const a = yield* open(cases.a);
  const b = yield* open(cases.b);
  assert.deepEqual(yield* a.active, yield* b.active);
  assert.equal(yield* a.text, yield* b.text);
  assert.deepEqual(
    (yield* a.active).map((n) => n.text),
    ["milk"],
  );
  assert.equal(yield* a.text, "");

  const resultA = yield* a.undo;
  const resultB = yield* b.undo;
  assert.equal(resultA, "ok");
  assert.deepEqual(resultB, { blockedBy: "draft" });
  assert.equal(yield* b.snapshot, cases.b);
  const afterUndo = yield* a.snapshot;
  assert.deepEqual(JSON.parse(afterUndo).book, { notes: [], pins: [], nextId: 8 });
  assert.equal(yield* a.text, "milk");
  console.log(
    "Same screen on reopen. Undo after typing + Undo",
    resultA,
    " / after typing + Clear",
    resultB,
  );
  assert.equal(yield* b.undoDraft, "ok");
  assert.equal(yield* b.text, "bread");
  assert.equal(yield* b.undoDraft, "ok");
  assert.equal(yield* b.undo, "ok");
  assert.equal(yield* b.text, "milk");
  assert.deepEqual(yield* b.active, []);

  // The shared redo has precedence over the next draft redo.
  const c = yield* open(afterUndo);
  assert.deepEqual(yield* c.redoDraft, { use: "edits" });
  assert.equal(yield* c.text, "milk");
  assert.equal(yield* c.redo, "ok");
  assert.equal((yield* c.active)[0]?.id, 7);
  assert.equal(yield* c.text, "");
  assert.equal(yield* c.redoDraft, "ok");
  assert.equal(yield* c.text, "bread");
  assert.equal(JSON.parse(yield* c.snapshot).book.nextId, 8);
  console.log("Redo restored note 7, then draft bread. ID counter stayed at 8.");

  // A new edit destroys the joint redo, including subsequent typing based on it.
  const d = yield* open(afterUndo);
  assert.equal((yield* d.save({ text: "coffee" })).id, 8);
  assert.equal(yield* d.redo, "empty");
  assert.equal(yield* d.redoDraft, "empty");
  assert.equal(yield* d.text, "milk");

  // An unrelated edit must neither block undo nor clobber a pending redo.
  const e = yield* open();
  yield* e.save({ text: "tea" });
  yield* e.type({ text: "sugar" });
  yield* e.archive({ id: 7 });
  assert.equal(yield* e.undoDraft, "ok");
  assert.deepEqual(yield* e.active, []);
  assert.equal(yield* e.undo, "ok");
  assert.deepEqual(JSON.parse(yield* e.snapshot).book.pins, [7]);
  assert.deepEqual(
    (yield* e.find({ text: "TE" })).map((n) => n.id),
    [7],
  );
  yield* e.save({ text: "coffee" });
  assert.equal(yield* e.redoDraft, "ok");
  assert.equal(yield* e.text, "sugar");
  console.log("New work dropped dependent redo and kept independent redo.");

  // Failure after the nested operation recorded its edit rolls back the outer transaction.
  const f = yield* open();
  yield* f.type({ text: "water" });
  const original = yield* f.snapshot;
  assert.equal(
    yield* Effect.isFailure(
      Effect.tx(Effect.andThen(f.saveFromScratchpad(), Effect.fail("reject"))),
    ),
    true,
  );
  assert.equal(yield* f.snapshot, original);
  assert.equal((yield* f.saveFromScratchpad()).id, 7);
  const oneSave = yield* f.snapshot;
  assert.equal(JSON.parse(oneSave).history.past.length, 2);
  assert.equal(yield* Effect.isFailure(f.saveFromScratchpad()), true);
  yield* f.clear();
  yield* f.find({ text: "water" });
  assert.equal(yield* f.snapshot, oneSave);
  console.log(
    "Rollback restored the draft, history, notes and next ID. No-op and read left no edits.",
  );

  const obsolete = JSON.parse(oneSave);
  obsolete.history.past[1].changes[0].before.unreadable = "v0";
  assert.ok(Exit.isFailure(yield* Effect.exit(open(JSON.stringify(obsolete)))));
  const stale = JSON.parse(oneSave);
  stale.scratchpad = "untracked";
  const g = yield* open(JSON.stringify(stale));
  assert.deepEqual(yield* g.undo, { changed: "draft" });
  assert.equal(yield* g.text, "untracked");
  assert.equal((yield* g.active)[0]?.id, 7);
  console.log("Rejected an unreadable old history value and refused a visibly stale inverse.");
  // Same draft read, different writes. Only a move needs the scratchpad writer.
  const copy = yield* open();
  yield* copy.type({ text: "milk" });
  const copied = yield* copy.copyFromScratchpad();
  assert.equal(copied.id, 7);
  assert.equal(yield* copy.text, "milk");
  yield* copy.clear();
  yield* copy.type({ text: "bread" });
  const resumed = yield* open(yield* copy.snapshot);
  assert.equal(yield* resumed.undo, "ok");
  assert.equal(yield* resumed.text, "bread");
  assert.deepEqual(yield* resumed.active, []);
  assert.equal(yield* resumed.redo, "ok");
  assert.deepEqual(
    (yield* resumed.active).map((n) => [n.id, n.text]),
    [[7, "milk"]],
  );
  assert.equal(yield* resumed.text, "bread");
  assert.equal(JSON.parse(yield* resumed.snapshot).book.nextId, 8);
  console.log("Undo and redo of Copy preserved a newer draft. Redo kept the original text and ID.");

  const one = yield* open();
  yield* one.type({ text: "tea" });
  const missing = yield* Effect.exit(one.save({ text: " " }));
  assert.ok(Exit.isFailure(missing));
  const untouched = yield* Effect.tx(
    Effect.gen(function* () {
      yield* one.type({ text: "!" });
      const tx = yield* Effect.Transaction;
      return Array.from(tx.journal.keys()).filter(
        (r) => typeof r.value === "object" && r.value !== null && Object.hasOwn(r.value, "notes"),
      ).length;
    }),
  );
  assert.equal(untouched, 0);
  console.log("A draft-only edit kept the notebook out of the transaction journal.");
});

if (process.argv[2] === "make") {
  console.log(JSON.stringify(await Effect.runPromise(makeCases)));
} else if (process.argv[2] === "check") {
  await Effect.runPromise(check(JSON.parse(readFileSync(0, "utf8"))));
} else {
  // The producer exits before the consumer starts. Only JSON crosses the boundary.
  function run(mode: string, input = "") {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), mode], {
      input,
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  process.stdout.write(run("check", run("make")));
}
