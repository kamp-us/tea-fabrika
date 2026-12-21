// Deterministic schedule on one real SQLite Ledger. No scheduler, provider,
// process signals, or timing claims. Rounds stand for opportunities to run.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Ledger, Revision } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Option, Result, Stream } from "effect";

const run = Effect.runPromise;
const input = (flow) => `accepted/${flow}`;
const decisions = (flow) => `decisions/${flow}`;
const controls = (flow) => `controls/${flow}`;
const reader = "reader/t8";
const budget = 4;
const rounds = 8;
const slowCount = rounds;

async function open(path) {
  const db = new DatabaseSync(path);
  const ledger = await run(Effect.service(Ledger).pipe(Effect.provide(layer(fromNodeSqlite(db)))));
  return { ledger, close: () => db.close() };
}

const append = (ledger, stream, id, type, body) => run(ledger.append(stream, id, { type, body }));
const rows = (ledger, stream) => run(Stream.runCollect(ledger.read(stream, Revision.make(0))));

function checkpoint(tx, stream) {
  const head = tx.head(stream).revision;
  if (head === 0) return 0;
  const page = tx.read(stream, Revision.make(head - 1));
  assert.equal(page.entries.length, 1);
  return page.entries[0].body.through;
}

function keep(tx, stream, id, type, body) {
  const result = tx.append(stream, id, { type, body });
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
}

// One bounded unit. A prior read of the work is not authority. Recheck the
// stop and the cursor in the same local commit that records its disposition.
function take(ledger, flow, offered) {
  return run(
    ledger.transaction((tx) => {
      const through = checkpoint(tx, decisions(flow));
      const candidate = tx.read(input(flow), Revision.make(through), { limit: 1 }).entries[0];
      if (!candidate) return false;
      if (offered) assert.equal(candidate.id, offered.id);
      const stopped = Option.isSome(tx.get(controls(flow), "stop"));
      keep(tx, decisions(flow), candidate.id, stopped ? "history" : "route", {
        through: candidate.revision,
        sourcePosition: candidate.position,
        outcome: stopped ? "ended" : "routed",
      });
      return true;
    }),
  );
}

async function flood(ledger, round) {
  for (let item = 0; item < budget; item++) {
    await append(ledger, input("t7"), `r${round}-${item}`, "accepted", { round, item });
  }
}

async function start(ledger) {
  await flood(ledger, 0);
  for (let n = 1; n <= slowCount; n++) {
    await append(ledger, input("t8"), `s${n}`, "accepted", { n });
  }
}

// A wrong scheduler always drains the hot flow first. Its backlog grows or
// stays nonempty at every round, so a separate ready flow never gets a turn.
async function naive(path) {
  const world = await open(path);
  try {
    const { ledger } = world;
    await start(ledger);
    for (let round = 1; round <= rounds; round++) {
      await flood(ledger, round);
      for (let slot = 0; slot < budget; slot++) {
        if (!(await take(ledger, "t7"))) await take(ledger, "t8");
      }
    }
    const hot = (await rows(ledger, decisions("t7"))).length;
    const slow = (await rows(ledger, decisions("t8"))).length;
    assert.equal(hot, rounds * budget);
    assert.equal(slow, 0);
    assert.equal((await rows(ledger, input("t8"))).length, slowCount);
    console.log(
      `hot-first: ${hot} hot decisions, ${slow}/${slowCount} slow decisions in ${rounds} rounds`,
    );
  } finally {
    world.close();
  }
}

// A behind reader commits its observed row and its own resume position
// together. Lost notifications do not advance the bookmark.
function observe(ledger) {
  return run(
    ledger.transaction((tx) => {
      const through = checkpoint(tx, reader);
      const entry = tx.read(decisions("t8"), Revision.make(through), { limit: 1 }).entries[0];
      if (!entry) return false;
      keep(tx, reader, entry.id, "observed", {
        through: entry.revision,
        outcome: entry.body.outcome,
      });
      return true;
    }),
  );
}

async function fair(path) {
  let world = await open(path);
  try {
    let { ledger } = world;
    await start(ledger);
    // Work that the slow flow has already accepted, but has not yet routed.
    let candidate;
    let stop;
    for (let round = 1; round <= rounds; round++) {
      await flood(ledger, round);
      // One slot for the independent flow, however full the hot flow is.
      await take(ledger, "t8", round === 2 ? candidate : undefined);
      if (round === 2) {
        const rejected = (await rows(ledger, decisions("t8")))[1];
        assert.equal(rejected.type, "history");
        assert.ok(rejected.position > stop.position);
      }
      for (let slot = 1; slot < budget; slot++) await take(ledger, "t7");
      if (round === 1) {
        assert.ok(await observe(ledger));
        // A stale candidate already read by the slow flow before the stop.
        candidate = (await rows(ledger, input("t8")))[1];
        stop = await append(ledger, controls("t8"), "stop", "stop", { flow: "t8" });
        assert.ok(candidate.position < stop.position);
        // The writer's wake is deliberately ignored from here until reopen.
      }
    }
    const hot = (await rows(ledger, decisions("t7"))).length;
    const slow = await rows(ledger, decisions("t8"));
    assert.equal(hot, rounds * (budget - 1));
    assert.equal(slow.length, slowCount);
    assert.deepEqual(
      slow.map((entry) => entry.type),
      ["route", ...Array(slowCount - 1).fill("history")],
    );
    assert.equal((await rows(ledger, reader)).length, 1);
    assert.deepEqual(
      slow.map((entry) => entry.id),
      (await rows(ledger, input("t8"))).map((entry) => entry.id),
    );
    console.log(
      `bounded: ${hot} hot decisions (${(await rows(ledger, input("t7"))).length - hot} hot still pending), all ${slow.length} slow decisions; stop allows ${slow.filter((entry) => entry.type === "route").length} route, keeps ${slow.filter((entry) => entry.type === "history").length} accepted items as history`,
    );

    world.close();
    world = await open(path);
    ledger = world.ledger;
    // Poll the saved place on reopen without relying on a notification.
    let recovered = 0;
    while (await observe(ledger)) recovered++;
    const observed = await rows(ledger, reader);
    assert.equal(recovered, slowCount - 1);
    assert.deepEqual(
      observed.map((entry) => entry.id),
      slow.map((entry) => entry.id),
    );
    assert.equal(await observe(ledger), false);
    console.log(
      `reader reopen: ${recovered} unseen decisions recovered, ${observed.length} total, none repeated or skipped`,
    );
  } finally {
    world.close();
  }
}

const scratch = mkdtempSync(join(tmpdir(), "fab-event-order-busy-"));
try {
  await naive(join(scratch, "naive.sqlite"));
  await fair(join(scratch, "fair.sqlite"));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
