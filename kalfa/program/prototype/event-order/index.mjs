// Optional comparison: a trusted append admission writes one private owner
// reference for each child's publishing turn, in the same SQLite transaction.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { defaults, RemoteLedger, Revision } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Context, Effect, Layer, Option, Result, Stream } from "effect";

const run = Effect.runPromise;
const ownerId = "t7";
const referenceStream = `owner/${ownerId}/refs`;
const sources = Array.from({ length: 128 }, (_, i) => `step-${i}`);
// Stand-ins for stable ownership and a runner-authenticated publication path.
// Never derive either from the publisher's claimed owner or message body.
const ownerOf = new Map(sources.map((step) => [`child/${step}`, { step, owner: ownerId }]));
const Index = Context.Service("experiment/OwnerReferences");
const Last = Context.Service("experiment/LastAdmission");
const rules = Layer.merge(
  Layer.succeed(Index, {
    admit(entry, tx) {
      if (entry.stream.startsWith("owner/")) return Result.fail("private reference stream");
      if (entry.type !== "turn") return Result.void;
      const binding = ownerOf.get(entry.stream);
      if (!binding || entry.body.owner !== binding.owner) return Result.fail("not an owned child");
      if (!entry.body.events.length) return Result.void;
      const reference = {
        step: binding.step,
        turn: entry.id,
        before: tx.head(entry.stream).revision,
      };
      const inserted = tx.append(referenceStream, `ref:${binding.step}:${entry.id}`, {
        type: "reference",
        body: reference,
      });
      return Result.isSuccess(inserted) ? Result.void : Result.fail("reference refused");
    },
  }),
  Layer.succeed(Last, {
    admit(entry, tx) {
      if (entry.body.denied !== true) return Result.void;
      const binding = ownerOf.get(entry.stream);
      assert.ok(Option.isSome(tx.get(referenceStream, `ref:${binding.step}:${entry.id}`)));
      return Result.fail("later admission refused");
    },
  }),
);
const db = new DatabaseSync(":memory:");
try {
  const remote = await run(
    Effect.service(RemoteLedger).pipe(
      Effect.provide(layer(fromNodeSqlite(db), defaults, [Index, Last]).pipe(Layer.provide(rules))),
    ),
  );
  const publish = (step, turn, events, more = {}) =>
    run(
      remote.append(`child/${step}`, turn, {
        type: "turn",
        body: { owner: ownerId, events, ...more },
      }),
    );
  const contents = (stream) => run(Stream.runCollect(remote.read(stream, Revision.make(0))));
  const count = { calls: 0, rows: 0 };
  async function first(stream, after) {
    count.calls += 1;
    const result = await run(
      remote.read(stream, Revision.make(after)).pipe(
        Stream.tap(() =>
          Effect.sync(() => {
            count.rows += 1;
          }),
        ),
        Stream.runHead,
      ),
    );
    return Option.getOrUndefined(result);
  }
  async function original(reference) {
    const { step, turn, before } = reference.body;
    const entry = await first(`child/${step}`, before);
    assert.equal(ownerOf.get(`child/${step}`)?.owner, ownerId);
    assert.equal(entry?.revision, before + 1);
    assert.equal(entry.id, turn);
    assert.equal(entry.type, "turn");
    assert.ok(entry.body.events.length > 0);
    return entry;
  }
  // A parent would save this cursor and the intended route in its durable turn.
  // Keeping the ordinal permits a crash between two events saved by one child.
  async function next(cursor) {
    const reference = await first(referenceStream, cursor.completed);
    if (!reference) return undefined;
    const row = await original(reference);
    const event = row.body.events[cursor.ordinal];
    assert.ok(event);
    const following =
      cursor.ordinal + 1 === row.body.events.length
        ? { completed: reference.revision, ordinal: 0 }
        : { completed: cursor.completed, ordinal: cursor.ordinal + 1 };
    return { id: `${reference.body.step}/${row.id}/${cursor.ordinal}`, event, cursor: following };
  }
  // Silent turns, state history and sends have no event for this parent.
  await publish(sources[0], "silent", [], { sends: [{ to: "other" }] });
  await run(remote.append(`child/${sources[0]}`, "state", { type: "state", body: {} }));
  assert.equal((await contents(referenceStream)).length, 0);
  const cancel = { name: "canceled" };
  const pass = { name: "passed", head: "abc" };
  const childA = sources.at(-1),
    childB = sources[0];
  const a = await publish(childA, "cancel", [cancel]);
  const b = await publish(childB, "pass", [pass, pass]);
  const retry = await publish(childA, "cancel", [cancel]);
  assert.equal(retry.position, a.position);
  assert.ok(b.position > a.position);
  assert.equal((await contents(referenceStream)).length, 2);
  assert.equal((await contents(`child/${childA}`)).length, 1);

  // This admission runs AFTER the pointer was provisionally inserted.
  await assert.rejects(publish(childB, "denied", [pass], { denied: true }), {
    _tag: "AdmissionRefused",
    reason: "later admission refused",
  });
  assert.equal((await contents(referenceStream)).length, 2);
  assert.equal((await contents(`child/${childB}`)).length, 3);
  await assert.rejects(publish("unknown", "foreign", [pass]), {
    _tag: "AdmissionRefused",
    reason: "not an owned child",
  });
  await assert.rejects(publish(childA, "wrong-owner", [pass], { owner: "t8" }), {
    _tag: "AdmissionRefused",
    reason: "not an owned child",
  });
  await assert.rejects(
    run(
      remote.append(referenceStream, "forged", {
        type: "reference",
        body: { step: childA, turn: "cancel", before: 0 },
      }),
    ),
    { _tag: "AdmissionRefused", reason: "private reference stream" },
  );
  console.log(
    "private reference rejected, wrong owners rejected, later refusal rolls back both rows, exact retry adds neither row",
  );

  // Wakeups are only hints. Their order neither adds nor selects an entry.
  const reversedWakes = [childB, childB, childA];
  let cursor = { completed: 0, ordinal: 0 };
  const chosen = [];
  for (const _wake of reversedWakes) {
    const selected = await next(cursor);
    chosen.push(selected.id);
    cursor = selected.cursor;
  }
  assert.deepEqual(chosen, [`${childA}/cancel/0`, `${childB}/pass/0`, `${childB}/pass/1`]);
  assert.equal(count.calls, 6);
  assert.equal(count.rows, 6);
  console.log(
    `128 possible sources, reversed wakes: ${chosen.join(", ")}; ${count.calls} reads, ${count.rows} rows for three choices`,
  );
  // Simulate loss of reply before saving the parent's second ordinal, and loss
  // of wake when no source has any other report. The saved position is enough.
  const beforeSecond = { completed: 1, ordinal: 1 };
  assert.deepEqual(await next(beforeSecond), await next(beforeSecond));
  assert.equal(await next(cursor), undefined);
  const refs = await contents(referenceStream);
  const childRows =
    (await contents(`child/${childA}`)).length + (await contents(`child/${childB}`)).length;
  console.log(
    `${refs.length} reference rows for ${childRows} saved child rows, two public publishing-turn appends create four rows total; reference stream + original turn = two reads for one event`,
  );
  assert.equal(refs[1].body.before, 2); // original journal includes the silent and state rows
  await assert.rejects(original({ body: { step: childA, turn: "fake", before: 0 } }));
  console.log("reference without matching original row fails verification");
} finally {
  db.close();
}

// This exercises real LedgerAdmission and SQLite, but the identity and owner
// bindings above are trusted fixtures, not an authorization implementation.
// Admission tx.append bypasses admissions; only a trusted writer may generate
// a pointer. It cannot deliver untrusted inbox sends or grant access. Existing
// identical ids may return an old placement before admission, but create no row.
// The pointer is placed before the original row within one atomic transaction;
// it orders publishing turns by the Ledger's serialized commits. Two emissions
// from one turn use recorded ordinals. A production reader also checks access,
// continuity and original event identity, and saves its cursor with routing.
// Costs above count logical append/read calls and rows, not storage or network
// latency. An ordinary remote read need not materialize every row of a stream.
