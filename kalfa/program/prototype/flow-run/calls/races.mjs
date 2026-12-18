// Only storage, matching and routing are simulated. The scripts are compiled
// above the fixture. IDs and authenticated origins stand in for kernel facts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { compile } from "../compile.ts";
import { landArgs } from "../landing/programs.ts";
import { project, registry, source } from "./fixtures.ts";
import { Root, complete, forward } from "./route.ts";

const child = compile("read_ticket", source("read_ticket"), registry, { ticket: "7" }, project);
const apps = { ...registry, read_ticket: child.visible };
const land = compile("land", source("land"), apps, landArgs, project);
const inspect = compile("inspect", source("inspect"), apps, { ticket: "7" }, project);
const call = child.data.calls[0];
const root = new Root();
assert.throws(() => root.start(land), /no start line for @tracker/);
assert.equal(root.starts.length, 0);
root.configure(call.process);
const first = root.start(land).get(call.process);
assert.equal(root.start(inspect).get(call.process), first);
assert.equal(root.starts.length, 1);

const dir = mkdtempSync(join(tmpdir(), "fab-replies-"));
const file = join(dir, "state.db");
let db = new DatabaseSync(file);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const write = (sql, ...args) => db.prepare(sql).run(...args);
const transaction = (run) => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
};
try {
  db.exec(`
    CREATE TABLE waits (
      id TEXT PRIMARY KEY, caller TEXT, flow TEXT, name TEXT, source TEXT,
      ticket INTEGER, state TEXT DEFAULT 'waiting'
    );
    CREATE TABLE replies (id TEXT PRIMARY KEY, source TEXT, event TEXT, payload TEXT);
    CREATE TABLE latest (ticket INTEGER PRIMARY KEY, payload TEXT);
    CREATE TABLE deliveries (id TEXT PRIMARY KEY, caller TEXT, saved TEXT, action TEXT);
    CREATE TABLE allowed (caller TEXT PRIMARY KEY);
  `);
  const open = (id, caller, parent, origin = first) => {
    write("INSERT OR IGNORE INTO allowed VALUES (?)", caller);
    write(
      "INSERT INTO waits (id,caller,flow,name,source,ticket) VALUES (?,?,?,?,?,?)",
      id,
      caller,
      parent.visible.name,
      call.name,
      origin,
      Number(call.args.ticket),
    );
  };
  function answer(id, origin, event, payload) {
    return transaction(() => {
      const w = get("SELECT * FROM waits WHERE id=?", id);
      if (!w || w.source !== origin || w.state !== "waiting") return false;
      if (get("SELECT id FROM replies WHERE id=?", id)) return false;
      if (event === "found" && payload.brief?.ticket !== w.ticket) return false;
      if (!Object.hasOwn(project[call.process][call.input].replies, event)) return false;
      write("INSERT INTO replies VALUES (?,?,?,?)", id, origin, event, JSON.stringify(payload));
      if (event === "found")
        write(
          "INSERT OR REPLACE INTO latest VALUES (?,?)",
          w.ticket,
          JSON.stringify(payload.brief),
        );
      return true;
    });
  }
  const receive = (id, caller, origin) =>
    transaction(() => {
      const w = get("SELECT * FROM waits WHERE id=?", id);
      const r = get("SELECT * FROM replies WHERE id=?", id);
      if (
        w?.state !== "waiting" ||
        w.caller !== caller ||
        w.source !== origin ||
        r?.source !== origin
      )
        return false;
      if (!get("SELECT caller FROM allowed WHERE caller=?", caller)) return false;
      const parent = w.flow === land.visible.name ? land : inspect;
      const step = parent.data.steps.find((x) => x.program === child.visible.name);
      const saved = complete(child, w.name, r.event, JSON.parse(r.payload));
      const action = forward(parent, step.name, saved);
      write("UPDATE waits SET state='received' WHERE id=?", id);
      write(
        "INSERT INTO deliveries VALUES (?,?,?,?)",
        id,
        caller,
        JSON.stringify(saved),
        JSON.stringify(action),
      );
      return true;
    });
  const delivered = (id) => JSON.parse(get("SELECT action FROM deliveries WHERE id=?", id).action);
  const makeBrief = (revision, criterion) => ({
    ticket: 7,
    revision,
    title: "Help text",
    criteria: ["Keep --help", criterion],
  });
  const one = makeBrief(1, "Use one example");
  const two = makeBrief(2, "Show both spellings");
  open("a", "t7", land);
  assert(!answer("a", "impostor", "found", { brief: one }));
  assert(!answer("a", first, "found", { brief: { ...one, ticket: 8 } }));
  assert(answer("a", first, "found", { brief: one }));
  open("b", "audit-7", inspect);
  assert(answer("b", first, "found", { brief: two }));
  assert(!answer("a", first, "found", { brief: two }));
  const latest = JSON.parse(get("SELECT payload FROM latest WHERE ticket=7").payload);
  assert.deepEqual(latest, two);
  assert(!receive("b", "t7", first));
  assert(receive("b", "audit-7", first));
  db.close();
  db = new DatabaseSync(file);
  assert(!receive("a", "t7", "impostor"));
  assert(receive("a", "t7", first));
  assert(!receive("a", "t7", first));
  assert.deepEqual(delivered("a"), { to: "builder", input: "write", payload: { brief: one } });
  assert.deepEqual(delivered("b"), { to: "inspector", input: "check", payload: { brief: two } });
  open("c", "t7-again", land);
  assert(answer("c", first, "found", { brief: two }));
  write("UPDATE waits SET state='stopped' WHERE id='c'");
  root.stop(call.process);
  assert.equal(root.starts.length, 1);
  const fresh = root.start(land).get(call.process);
  assert.notEqual(fresh, first);
  assert.equal(root.starts.length, 2);
  assert.equal(root.start(land).get(call.process), fresh);
  open("d", "t7-new", land, fresh);
  assert(!receive("c", "t7-again", first));
  assert(!answer("d", first, "missing", { why: "wrong source" }));
  assert(answer("d", fresh, "missing", { why: "no such ticket" }));
  assert(receive("d", "t7-new", fresh));
  assert.deepEqual(delivered("d"), { ending: "stopped", why: "no such ticket" });
  open("e", "t8", land, fresh);
  assert(answer("e", fresh, "found", { brief: two }));
  write("DELETE FROM allowed WHERE caller='t8'");
  assert(!receive("e", "t8", fresh));
  assert.deepEqual(
    db
      .prepare("SELECT id FROM deliveries ORDER BY id")
      .all()
      .map((row) => row.id),
    ["a", "b", "d"],
  );
  console.log(
    JSON.stringify(
      {
        latestDuringDelay: latest.revision,
        auditReceived: delivered("b").payload.brief.revision,
        landReceivedAfterReopen: delivered("a").payload.brief.revision,
        missing: delivered("d"),
        starts: root.starts,
        extraDeliveries: 0,
        simulation: "SQLite with sample caller IDs, permissions and Tracker replies",
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
