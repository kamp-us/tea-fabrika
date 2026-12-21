// A read-only route candidate search on one append-only Ledger. Only the oracle has
// a local transaction; the search needs the existing RemoteLedger.read interface.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Option, Stream } from "effect";

const run = Effect.runPromise;
const earliest = (a, b) => (a === undefined || (b && b.position < a.position) ? b : a);
const label = (entry) => entry && `${entry.stream}/${entry.id}@${entry.position}`;
const noop = async () => {};

async function open(path) {
  const db = new DatabaseSync(path);
  const services = await run(
    Effect.all([Effect.service(RemoteLedger), Effect.service(Ledger)]).pipe(
      Effect.provide(layer(fromNodeSqlite(db))),
    ),
  );
  const [remote, local] = services;
  // No transaction is exposed to the candidate search.
  return { remote: { read: remote.read, append: remote.append }, local, close: () => db.close() };
}

const append = (ledger, stream, id, body, type = "event", options) =>
  run(ledger.append(stream, id, { type, body }, options));

async function scan(ledger, sources, cursors, checkEmpty = true, afterRead = noop) {
  const stats = { reads: 0, rows: 0 };
  async function first(stream) {
    stats.reads += 1;
    const result = await run(
      ledger.read(stream, Revision.make(cursors[stream] ?? 0)).pipe(
        Stream.tap(() =>
          Effect.sync(() => {
            stats.rows += 1;
          }),
        ),
        Stream.filter((entry) => entry.type === "event"),
        Stream.runHead,
      ),
    );
    const event = Option.getOrUndefined(result);
    await afterRead(stats.reads, stream, event);
    return event;
  }
  let candidate;
  const emptyBeforeCandidate = [];
  for (const stream of sources) {
    const event = await first(stream);
    if (event === undefined && candidate === undefined) emptyBeforeCandidate.push(stream);
    candidate = earliest(candidate, event);
  }
  // Any nonempty read already returned that stream's earliest unread occurrence.
  // Empty reads made after the first candidate was witnessed already exclude any
  // earlier occurrence. Recheck only earlier empty reads. A new append after the
  // witness has a greater position, even if the minimum changes on recheck.
  if (checkEmpty && candidate !== undefined) {
    for (const stream of emptyBeforeCandidate) candidate = earliest(candidate, await first(stream));
  }
  return { candidate, ...stats };
}

const oracle = (local, sources, cursors) =>
  run(
    local.transaction((tx) => {
      let candidate;
      for (const stream of sources) {
        let after = Revision.make(cursors[stream] ?? 0);
        for (;;) {
          const page = tx.read(stream, after, { types: ["event"] });
          if (page.entries.length) {
            candidate = earliest(candidate, page.entries[0]);
            break;
          }
          if (Option.isNone(page.next)) break;
          after = page.next.value;
        }
      }
      return candidate;
    }),
  );

async function comparison(checkEmpty) {
  const world = await open(":memory:");
  try {
    const { remote, local } = world;
    await append(remote, "docs", "started", {}, "state");
    const result = await scan(remote, ["docs", "ci"], {}, checkEmpty, async (read) => {
      if (read === 1) {
        await append(remote, "docs", "canceled", { reason: "stopped" });
        await append(remote, "ci", "passed", { head: "abc" });
      }
    });
    const expected = await oracle(local, ["docs", "ci"], {});
    assert.equal(result.candidate.id, checkEmpty ? "canceled" : "passed");
    console.log(
      `${checkEmpty ? "recheck" : "one pass"}: ${label(result.candidate)}, oracle ${label(expected)}, ${result.reads} reads`,
    );
  } finally {
    world.close();
  }
}
await comparison(false);
await comparison(true);

// Every write occurs before a read or just after it, including while checking an
// earlier empty stream. No sleeps or random scheduling. Eight placements for each
// write (including no write), with both orders when they share a point.
let schedules = 0;
let quiet = 0;
let emptyThenWork = 0;
for (const docAt of [0, 1, 2, 3, 4, 5, 6, Infinity]) {
  for (const ciAt of [0, 1, 2, 3, 4, 5, 6, Infinity]) {
    for (const reversed of [false, true]) {
      const world = await open(":memory:");
      try {
        const { remote, local } = world;
        const writes = [
          ["docs", docAt, "canceled"],
          ["ci", ciAt, "passed"],
        ];
        if (reversed) writes.reverse();
        const writeAt = async (point) => {
          for (const [stream, at, name] of writes) {
            if (point === at) await append(remote, stream, name, {});
          }
        };
        await writeAt(0);
        const sources = ["docs", "quiet", "ci"];
        const cursors = {};
        const result = await scan(remote, sources, cursors, true, writeAt);
        const expected = await oracle(local, sources, cursors);
        if (result.candidate) assert.equal(label(result.candidate), label(expected));
        else if (expected) {
          // All three reads were empty, but work arrived after a source's read.
          // This is no decision, not a proof that the streams remain empty.
          emptyThenWork += 1;
          assert.equal(label((await scan(remote, sources, cursors)).candidate), label(expected));
        } else quiet += 1;
        schedules += 1;
      } finally {
        world.close();
      }
    }
  }
}
console.log(
  `${schedules} schedules: every selected occurrence matches the transaction oracle; ${quiet} empty observations, ${emptyThenWork} empty scans need another wake/recheck`,
);

const interrupted = await open(":memory:");
try {
  const { remote } = interrupted;
  let docsReads = 0;
  const unavailable = {
    ...remote,
    read: (stream, revision) =>
      stream === "docs" && ++docsReads === 2
        ? Stream.fail("unavailable")
        : remote.read(stream, revision),
  };
  await assert.rejects(
    scan(unavailable, ["docs", "ci"], {}, true, async (read) => {
      if (read === 1) {
        await append(remote, "docs", "canceled", {});
        await append(remote, "ci", "passed", {});
      }
    }),
  );
  assert.equal((await scan(remote, ["docs", "ci"], {})).candidate.id, "canceled");
  console.log(
    "failure on second read of an initially quiet stream: observed pass cannot authorize a choice",
  );
} finally {
  interrupted.close();
}

const scratch = mkdtempSync(join(tmpdir(), "kalfa-event-scan-"));
const path = join(scratch, "ledger.sqlite");
let world = await open(path);
try {
  const sources = ["docs", "ci"];
  // A durable parent turn would save cursor and routing choice together. This
  // stand-in records both on one parent entry, using CAS for competing choices.
  const save = (entry, cursors, parentRevision) =>
    append(
      world.remote,
      "parent",
      `route:${entry.stream}:${entry.id}`,
      { chosen: label(entry), cursors: { ...cursors, [entry.stream]: entry.revision } },
      "choice",
      { expectedRevision: Revision.make(parentRevision) },
    );
  const reload = async () => {
    const history = await run(Stream.runCollect(world.remote.read("parent", Revision.make(0))));
    return { cursors: history.at(-1)?.body.cursors ?? {}, revision: history.at(-1)?.revision ?? 0 };
  };
  const restart = async () => {
    world.close();
    world = await open(path);
  };
  await append(world.remote, "ci", "pass1", { head: "abc" });
  await append(world.remote, "ci", "pass1", { head: "abc" }); // Lost reply, exact retry.
  await append(world.remote, "docs", "note", {}, "state");
  const first = (await scan(world.remote, sources, {})).candidate;
  await restart(); // Cut before choice.
  assert.equal(label((await scan(world.remote, sources, {})).candidate), label(first));
  const saved = await save(first, {}, 0);
  await restart(); // Cut after choice, before its reply.
  assert.equal((await save(first, {}, 0)).position, saved.position);
  let current = await reload();
  assert.equal(current.revision, 1);
  assert.equal((await scan(world.remote, sources, current.cursors)).candidate, undefined);
  await append(world.remote, "ci", "pass2", { head: "abc" }); // Equal contents, fresh occurrence.
  await append(world.remote, "docs", "cancel", {}); // Another source was quiet until now.
  const second = (await scan(world.remote, sources, current.cursors)).candidate;
  assert.equal(second.id, "pass2");
  await save(second, current.cursors, current.revision);
  current = await reload();
  assert.equal((await scan(world.remote, sources, current.cursors)).candidate.id, "cancel");
  console.log(
    "restart before/after choice: same first occurrence, one receipt; duplicate keeps one choice, equal new event is selected, quiet source becomes active",
  );

  // A failed read does not prove an empty stream. Refuse a selection until the
  // evidence can be read. This wrapper injects a failed connectivity read.
  const unavailable = {
    ...world.remote,
    read: (stream, revision) =>
      stream === "docs" ? Stream.fail("unavailable") : world.remote.read(stream, revision),
  };
  await assert.rejects(scan(unavailable, sources, current.cursors));
  assert.equal((await reload()).revision, 2);
  assert.equal((await scan(world.remote, sources, current.cursors)).candidate.id, "cancel");
  console.log("unavailable source: no choice recorded until evidence returns; no guess");
} finally {
  world.close();
  rmSync(scratch, { recursive: true, force: true });
}

for (const count of [2, 32, 128]) {
  const world = await open(":memory:");
  try {
    const { remote, local } = world;
    const streams = Array.from({ length: count }, (_, i) => `step-${i}`);
    await append(remote, streams.at(-1), "one", {});
    const selected = await scan(remote, streams, {});
    assert.equal(label(selected.candidate), label(await oracle(local, streams, {})));
    const late = await scan(remote, streams, {});
    assert.equal(late.reads, 2 * count - 1);
    console.log(
      `${count} sources, last has event: ${selected.reads} read calls, ${selected.rows} observed rows; oracle uses one transaction with ${count} stream reads`,
    );
  } finally {
    world.close();
  }
}

const backlog = await open(":memory:");
try {
  for (let index = 1; index <= 257; index++)
    await append(backlog.remote, "docs", `state${index}`, {}, "state");
  await append(backlog.remote, "ci", "passed", {});
  const result = await scan(backlog.remote, ["docs", "ci"], {});
  assert.equal(result.candidate.id, "passed");
  assert.equal(result.rows, 515); // The 257 non-event rows were scanned twice.
  console.log(
    `unfiltered mixed journal: ${result.reads} read calls expose ${result.rows} rows, including the same 257 non-event rows twice`,
  );
} finally {
  backlog.close();
}

// Boundaries: the source set/cursors and allowed event types must be saved,
// stable, authorized and complete for the parent decision. A changed graph or
// competing parent choice requires a fresh check. Every append must share one
// Ledger and positions must be immutable, strictly increasing in commit order.
// No cross-computer clock, global feed, or durable producer index. A read error
// is not empty; a provider that silently omits known history violates the
// premise, and a missing source with no evidence cannot be distinguished from
// an honestly quiet source here. A wake may be lost; timer rechecks must resume
// the search. Counts are logical RemoteLedger.read calls/rows observed, not
// network calls, storage pages, CPU, billing, or authorization cost. The actual
// hosted transport, stopping a paid turn, fairness of multiple parents and
// bounded inspection through arbitrary amounts of non-event history are untested.
