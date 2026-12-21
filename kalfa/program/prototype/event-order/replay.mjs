// A small executable model of the choices in race.fab. Only the Ledger is real.
// Fixed child ids and published-turn-only streams keep reads small.
// The local transaction plays the part of the project, not of a remote process.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Ledger } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Option, Result } from "effect";

import { checked } from "./check.mjs";

const scripts = await checked();
const directory = mkdtempSync(join(tmpdir(), "event-order-prototype-"));
let db, ledger, file;
const run = Effect.runPromise;
async function reopen(name = file) {
  db?.close();
  file = name;
  db = new DatabaseSync(join(directory, file + ".sqlite"));
  ledger = await run(Effect.service(Ledger).pipe(Effect.provide(layer(fromNodeSqlite(db)))));
}
const atomic = (fn) => run(ledger.transaction(fn));
const stepId = { change: "p11", ci: "p22", docs: "p33", reviewer: "p44" };
const published = (step) => "turns/" + stepId[step];
const journal = "turns/p7";
const pass = { event: "passed", fields: { head: "c12" } };
const cancel = { event: "canceled", fields: { account: "noor" } };
const publish = (step, id, ...events) =>
  run(ledger.append(published(step), id, { type: "turn", body: { sender: "ada", events } }));
// A check program verifies its own answer. A matching field type alone cannot
// associate a pass with this build. Here the trusted build evidence is a fixture.
function report(request, reply) {
  if (
    request.id !== reply.request ||
    request.fields.head !== reply.head ||
    request.to !== stepId[reply.step] ||
    !reply.verified
  )
    return "unmatched";
  return publish(reply.step, reply.build, { event: "passed", fields: { head: reply.head } });
}
const get = (tx, stream, id) => Option.getOrUndefined(tx.get(stream, id));
function parent(tx) {
  const at = tx.head(journal).revision;
  const last = at ? tx.read(journal, at - 1).entries[0].body : { cursors: {}, end: null };
  return { at, ...last };
}

// after is the revision of the last completely consumed turn in this stream.
// An unfinished turn stays at the front. Next is the ordinal still to be heard.
function first(tx, state, only) {
  const choices = [];
  for (const step of only ? [only] : Object.keys(stepId)) {
    const { after, next } = state.cursors[stepId[step]] ?? { after: 0, next: 0 };
    const stream = published(step);
    const entry = tx.read(stream, after, { limit: 1 }).entries[0];
    if (!entry) {
      assert.equal(next, 0);
      assert.equal(tx.head(stream).revision, after);
      continue;
    }
    assert.equal(entry.revision, after + 1);
    const { events, sender } = entry.body;
    assert.ok(events[next]);
    const cursor =
      next + 1 < events.length ? { after, next: next + 1 } : { after: entry.revision, next: 0 };
    choices.push({
      id: [stepId[step], entry.id, next].join(":"),
      step,
      source: stepId[step],
      revision: entry.revision,
      position: entry.position,
      ordinal: next,
      cursor,
      sender,
      ...events[next],
    });
  }
  return choices.sort((a, b) => a.position - b.position)[0];
}

function decide(state, event, script) {
  const { step, source, cursor, ...evidence } = event;
  const match = scripts[script].find((rule) => rule.from === step && rule.event === event.event);
  assert.ok(match);
  const sends = [],
    emissions = [],
    lines = [];
  for (const target of match.targets) {
    const fields = {};
    for (const [field, key] of Object.entries(target.fields)) {
      assert.ok(Object.hasOwn(event.fields, key));
      fields[field] = event.fields[key];
    }
    const { line, kind } = target;
    lines.push({ line, kind, branch: "normal" });
    if (kind === "send") {
      sends.push({
        id: ["p7", event.id, line].join(":"),
        to: stepId[target.step],
        input: target.input,
        fields,
        sender: event.sender,
        author: "ada",
        line,
      });
    } else {
      assert.ok(kind === "end" || kind === "emit");
      emissions.push({ event: target.name, fields, final: kind === "end", line });
    }
  }
  const ends = emissions.filter((item) => item.final);
  assert.ok(ends.length <= 1);
  return {
    script,
    event: { ...evidence, source, step },
    lines,
    sends,
    emissions,
    cursors: { ...state.cursors, [source]: cursor },
    end: ends[0]?.event ?? null,
  };
}

// Taking a wake from one source only models the rival policy. On restart the
// wake can change. A committed parent choice never changes in either policy.
function route(hint, order = "saved", script = "race", abort = false) {
  return atomic((tx) => {
    const state = parent(tx);
    if (state.end) return;
    if (state.script) assert.equal(state.script, script);
    const event = first(tx, state, order === "wake" ? hint : undefined);
    if (!event) return;
    const row = { type: "choice", body: decide(state, event, script) };
    const placed = tx.append(journal, event.id, row);
    if (Result.isFailure(placed)) throw placed.failure;
    if (abort) throw new Error("simulated loss before commit");
    return row.body;
  });
}

// Compare release schedules, not payment. handoff.mjs exercises the later checks.
// A saved send already has a fixed boundary: the position of its parent turn.
// A sibling saved after that row cannot push the boundary away on restart.
function release(id, wait) {
  return atomic((tx) => {
    const state = parent(tx);
    const turn = get(tx, journal, id);
    assert.ok(turn.body.sends.some((send) => send.to === stepId.reviewer));
    if (state.end) return "ended";
    const pending = first(tx, state);
    return wait && pending && pending.position < turn.position ? "wait" : "eligible";
  });
}

try {
  await reopen("matched");
  await publish("change", "ticket7", { event: "ready", fields: { head: "c12" } });
  const start = await route("change");
  assert.deepEqual(
    start.sends.map((s) => s.to),
    [stepId.ci, stepId.docs],
  );
  const request = start.sends[0];
  const reply = { request: request.id, step: "ci", head: "c12", verified: true, build: "build81" };
  for (const delta of [
    { head: "c11" },
    { request: "prior" },
    { step: "docs" },
    { verified: false },
  ])
    assert.equal(report(request, { ...reply, ...delta }), "unmatched");
  assert.equal(await route("ci"), undefined);
  const verified = await report(request, reply);
  assert.equal((await report(request, reply)).position, verified.position);
  const intended = (await route("ci")).sends[0];
  assert.equal(intended.to, stepId.reviewer);
  assert.equal(intended.fields.head, "c12");
  assert.equal(await route("ci"), undefined);
  console.log(
    "one change, two checks: wrong head, ask, child and missing evidence held out. One verified pass, one send.",
  );

  for (const order of ["wake", "saved"]) {
    for (const cut of ["before", "after"]) {
      await reopen(order + cut);
      const docs = await publish("docs", "d1", cancel);
      const ci = await publish("ci", "c1", pass);
      const seen = await atomic((tx) => first(tx, parent(tx), order === "wake" ? "ci" : undefined));
      if (cut === "before") {
        await assert.rejects(route("ci", order, "race", true), /simulated loss before commit/);
      } else await route("ci", order);
      await reopen();
      assert.equal((await atomic(parent)).at, cut === "after" ? 1 : 0);
      const chosen = cut === "after" ? await atomic(parent) : await route("docs", order);
      const name = chosen.event.step;
      assert.equal(name, order === "wake" && cut === "after" ? "ci" : "docs");
      if (cut === "after") assert.equal(chosen.event.id, seen.id);
      assert.equal((await publish("ci", "c1", pass)).position, ci.position);
      if (name === "ci") assert.equal((await route("docs", order)).end, "stopped");
      assert.equal(await route("ci", order), undefined);
      assert.equal((await atomic(parent)).at, name === "ci" ? 2 : 1);
      assert.equal(
        (await atomic((tx) => get(tx, published("docs"), "d1"))).position,
        docs.position,
      );
      assert.equal((await atomic((tx) => get(tx, published("ci"), "c1"))).position, ci.position);
      console.log(
        order,
        "crash",
        cut,
        "choice: proposed",
        seen.step,
        "kept",
        name,
        "planned reviews",
        chosen.sends.length,
        "both sources retained",
      );
    }
  }
  await reopen("mid-turn");
  const ci = await publish("ci", "c1", pass, pass);
  const a = await route("docs");
  await reopen();
  assert.equal((await publish("ci", "c1", pass, pass)).position, ci.position);
  const b = await route("ci");
  assert.equal(await route("ci"), undefined);
  await publish("ci", "c2", pass);
  const c = await route("docs");
  assert.equal(new Set([a, b, c].map((x) => x.sends[0].id)).size, 3);
  assert.deepEqual([a.event.ordinal, b.event.ordinal, c.event.ordinal], [0, 1, 0]);
  console.log(
    "two emissions, exact retry, equal new save:",
    [a, b, c].map((x) => x.sends[0].id),
  );

  await reopen("same");
  await publish("ci", "c1", pass);
  const together = await route("ci", "saved", "same");
  assert.deepEqual(
    together.lines.map((line) => line.kind),
    ["send", "end"],
  );
  assert.deepEqual(together.emissions[0].fields, pass.fields);
  assert.equal(together.end, "done");
  await reopen();
  assert.equal(await release(together.event.id, false), "ended");
  console.log(
    "same occurrence:",
    together.lines,
    "planned",
    together.sends[0].id,
    "ended",
    together.end,
  );

  for (const when of ["already saved", "quiet", "later", "notice"]) {
    await reopen(when);
    const script = when === "notice" ? "advisory" : "race";
    await publish("ci", "c1", pass);
    if (when === "already saved" || when === "notice") await publish("docs", "d1", cancel);
    const send = await route("docs", "saved", script);
    if (when === "later") await publish("docs", "d1", cancel);
    await reopen();
    const id = send.event.id;
    const now = await release(id, false);
    const wait = await release(id, true);
    assert.equal(now, "eligible");
    assert.equal(wait, when === "later" || when === "quiet" ? "eligible" : "wait");
    const next = await route("ci", "saved", script);
    const then = await release(id, true);
    assert.equal(then, when === "quiet" || when === "notice" ? "eligible" : "ended");
    if (when === "notice") assert.equal(next.emissions[0].event, "skipped");
    console.log(
      "CI first, docs",
      when,
      "| immediate",
      now,
      "| through saved results",
      wait,
      "| after next route",
      then,
    );
  }
} finally {
  db?.close();
  rmSync(directory, { recursive: true, force: true });
}
