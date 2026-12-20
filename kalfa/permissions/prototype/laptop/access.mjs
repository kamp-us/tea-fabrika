// From the repository root: node kalfa/permissions/prototype/laptop/access.mjs
// Experiment only. The package checks individual relationships and unions. This
// file composes those checks; it does not add arrows, intersections or a history
// API to Permissions. Two imaginary computers are represented by local state.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Effect, ManagedRuntime, Stream } from "effect";

import { EntryId, Ledger, Revision } from "../../../ledger/src/index.ts";
import * as Sqlite from "../../../ledger/src/SqliteLedger.ts";
import { Model, Permission, Relation } from "../../src/index.ts";
import * as Memory from "../../src/MemoryStore.ts";

const model = Model.make("laptop")
  .type("caller", {})
  .type("role", {
    relations: { holder: Relation.many(["caller"]) },
    permissions: { hold: (r) => r.union("holder") },
  })
  .type("project", {
    relations: { member: Relation.many(["caller"]), editor: Relation.many(["role"]) },
    permissions: { join: (r) => r.union("member"), edit: (r) => r.union("editor") },
  })
  .type("room", {
    relations: { parent: Relation.one(["project"]), editor: Relation.many(["caller"]) },
    permissions: { inherit: (r) => r.union("parent"), edit: (r) => r.union("editor") },
  })
  .type("localRoom", {
    relations: { reader: Relation.many(["caller"]), writer: Relation.many(["caller"]) },
    permissions: { read: (r) => r.union("reader"), write: (r) => r.union("writer") },
  });

class HoldRole extends Permission()("laptop/HoldRole", { model, on: "role", permission: "hold" }) {}
class JoinProject extends Permission()("laptop/JoinProject", {
  model,
  on: "project",
  permission: "join",
}) {}
class EditProject extends Permission()("laptop/EditProject", {
  model,
  on: "project",
  permission: "edit",
}) {}
class Inherit extends Permission()("laptop/Inherit", {
  model,
  on: "room",
  permission: "inherit",
}) {}
class EditRoom extends Permission()("laptop/EditRoom", { model, on: "room", permission: "edit" }) {}
class ReadRoom extends Permission()("laptop/ReadRoom", {
  model,
  on: "localRoom",
  permission: "read",
}) {}
class WriteRoom extends Permission()("laptop/WriteRoom", {
  model,
  on: "localRoom",
  permission: "write",
}) {}

const ada = "caller:ada";
const scout = "caller:scout";
const noor = "caller:noor";
const role = "role:maintainer";
const project = "project:team";
const room = "room:land";
// Illustrative local permissions on the owning rooms of land.fab and profile.fab.
const bin = "localRoom:b41";
const home = "localRoom:h17";
const localRooms = [bin, home];
const chain = [ada, scout];
const delegated = [...chain, noor];
const link = (subject, relation, object) => ({ subject, relation, object });
const local = localRooms.flatMap((room) =>
  chain.flatMap((caller) => [link(caller, "reader", room), link(caller, "writer", room)]),
);
const initial = [
  ...delegated.map((caller) => link(caller, "member", project)),
  ...chain.map((caller) => link(caller, "holder", role)),
  link(role, "editor", project),
  link(project, "parent", room),
  link(noor, "editor", room),
];

function checks(facts) {
  const layer = Memory.layer(model, facts);
  return (permission, subject, object) =>
    Effect.runSync(
      permission.check(subject, object).pipe(
        Effect.as(true),
        Effect.catchTag("Denied", () => Effect.succeed(false)),
        Effect.provide(layer),
      ),
    );
}

// Each branch asks the actual Permissions checker for each fact. Identity,
// grant administration, and verified source discovery are outside this trial.
function teamAllows(facts, callers = chain) {
  const check = checks(facts);
  return callers.every(
    (caller) =>
      check(JoinProject, caller, project) &&
      (check(EditRoom, caller, room) ||
        (check(HoldRole, caller, role) &&
          check(EditProject, role, project) &&
          check(Inherit, project, room))),
  );
}

function laptopAllows(facts, callers, permission) {
  const check = checks(facts);
  return callers.every((caller) => localRooms.every((room) => check(permission, caller, room)));
}

const folder = mkdtempSync(join(tmpdir(), "laptop-access-"));
const path = join(folder, "project.db");
let db;
let runtime;
function open() {
  db = new DatabaseSync(path);
  runtime = ManagedRuntime.make(Sqlite.layer(Sqlite.fromNodeSqlite(db)));
}
async function close() {
  await runtime.dispose();
  db.close();
  runtime = undefined;
  db = undefined;
}

// Every row is an authoritative committed snapshot in this small fixture. A
// real application needs a complete authoritative history, model versions and
// an atomic association of changes with their revisions. Raw file text is absent.
const stream = "project/permissions";
let revision = 0;
async function append(label, facts) {
  const previous = revision;
  const entry = await runtime.runPromise(
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      return yield* ledger.append(
        stream,
        EntryId.make(`change-${previous + 1}`),
        {
          type: "RelationshipsChanged",
          body: { label, facts },
        },
        { expectedRevision: Revision.make(previous) },
      );
    }),
  );
  revision = entry.revision;
}
async function read() {
  return runtime.runPromise(
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const entries = yield* Stream.runCollect(ledger.read(stream, Revision.make(0)));
      return Array.from(entries, (entry) => ({ revision: entry.revision, ...entry.body }));
    }),
  );
}

// The offer remembers its checked revision, exact required subjects and checks.
// A successful history check only proves through the last received revision.
const offer = { revision: 1, callers: chain };
function compare(offer, rows, end) {
  const current = end >= offer.revision && rows.find((row) => row.revision === end);
  const required = rows.filter((row) => row.revision >= offer.revision && row.revision <= end);
  const complete =
    end >= offer.revision &&
    required.length === end - offer.revision + 1 &&
    required.every((row, i) => row.revision === offer.revision + i);
  const currentYes = current ? teamAllows(current.facts, offer.callers) : undefined;
  return {
    current: currentYes === undefined ? "wait" : currentYes ? "keep" : "retire",
    anyChange: !current ? "wait" : end === offer.revision ? "keep" : "retire",
    history: required.some((row) => !teamAllows(row.facts, offer.callers))
      ? "retire"
      : complete
        ? "keep"
        : "wait",
  };
}

async function expect(label, expected, rows, end = revision) {
  const answers = compare(offer, rows ?? (await read()), end);
  assert.deepEqual(Object.values(answers), expected, label);
  console.log(
    `${label}: current=${answers.current} any-change=${answers.anyChange} history=${answers.history}`,
  );
}

try {
  open();
  await append("offer prepared", initial);
  assert.equal(teamAllows(initial), true);
  assert.equal(teamAllows(initial, delegated), true);
  assert.equal(laptopAllows(local, chain, ReadRoom), true);
  assert.equal(laptopAllows(local, [ada], ReadRoom), true);
  assert.equal(laptopAllows(local, delegated, ReadRoom), false);
  assert.equal(laptopAllows(local, delegated, WriteRoom), false);
  console.log(
    "All three pass the team check. Ada and Scout pass the personal checks. Adding Noor fails both.",
  );
  await expect("Initial offer", ["keep", "keep", "keep"]);
  const cached = await read();
  await append("duplicate/no-op", [...initial, initial[0]]);
  await expect("Duplicate fact", ["keep", "retire", "keep"]);
  const unrelated = [...initial, link(noor, "editor", "room:unrelated")];
  await append("unrelated room change", unrelated);
  await expect("Unrelated change", ["keep", "retire", "keep"]);
  const alternate = [...unrelated, link(scout, "editor", room)];
  await append("independent direct permission", alternate);
  const without = alternate.filter(
    (fact) => !(fact.subject === scout && fact.relation === "holder"),
  );
  await append("remove indirect role, alternate remains", without);
  await expect("Alternate path", ["keep", "retire", "keep"]);
  const revoked = without.filter((fact) => !(fact.subject === scout && fact.object === room));
  await append("remove last path for Scout", revoked);
  await expect("Effective permission lost", ["retire", "retire", "retire"]);
  await expect(
    "Known denial with missing interval",
    ["retire", "retire", "retire"],
    (await read()).slice(-1),
  );
  assert.equal(teamAllows(revoked, [ada]), true);
  assert.equal(teamAllows(revoked, [scout]), false);
  assert.equal(compare(offer, cached, offer.revision).current, "keep");
  console.log("Trusting the last known yes offline keeps an offer which the project now denies.");
  await append("restore inherited role", unrelated);
  await expect("Regrant before reconnect", ["keep", "retire", "retire"]);
  assert.equal(laptopAllows(local, chain, WriteRoom), true);
  console.log(
    "The wholly local pair still passes offline. The team-dependent offer waits for fresh evidence.",
  );
  // A new local change must still be checked locally. A read permission does
  // not also grant a write, and losing access prevents fresh disclosure.
  const readOnly = local.filter((fact) => !(fact.subject === scout && fact.relation === "writer"));
  assert.equal(laptopAllows(readOnly, chain, ReadRoom), true);
  assert.equal(laptopAllows(readOnly, chain, WriteRoom), false);
  // Scout's local write stays intact while losing the independent read on one
  // owning room, so a review of the pair still fails.
  const hidden = local.filter(
    (fact) => !(fact.subject === scout && fact.relation === "reader" && fact.object === bin),
  );
  assert.equal(laptopAllows(hidden, chain, ReadRoom), false);
  assert.equal(laptopAllows(hidden, chain, WriteRoom), true);
  assert.equal(laptopAllows(hidden, [ada], ReadRoom), true);
  console.log(
    "With read alone Scout can view. With write alone Scout cannot see the script. Ada can still read it.",
  );
  await close();
  open();
  const restarted = await read();
  await expect("Restart with durable history", ["keep", "retire", "retire"], restarted);
  await expect(
    "Restart with only latest snapshot",
    ["keep", "retire", "wait"],
    restarted.slice(-1),
  );
  // Check a fresh offer after regrant, then lose the next notice until after a
  // last remote check. Even the replay strategy cannot know the unseen revision.
  const fresh = { ...offer, revision };
  const known = await read();
  const stale = compare(fresh, known.slice(0, -1), revision - 1);
  assert.deepEqual(Object.values(stale), ["wait", "wait", "wait"]);
  console.log("A reply predating the offer proves nothing for that offer. All three wait.");
  const noParent = unrelated.filter((fact) => fact.relation !== "parent");
  const noMember = unrelated.filter(
    (fact) => !(fact.subject === ada && fact.relation === "member"),
  );
  assert.equal(teamAllows(noParent), false);
  assert.equal(teamAllows(noMember), false);
  console.log(
    "Removing the inherited parent source or project membership independently breaks the effective chain.",
  );
  assert.equal(compare(fresh, known, revision).history, "keep");
  const latest = revision;
  await append(
    "remove project default itself",
    unrelated.filter((fact) => fact.relation !== "editor" || fact.object !== project),
  );
  assert.equal(compare(fresh, known, latest).history, "keep");
  assert.equal(compare(fresh, await read(), revision).history, "retire");
  console.log(
    `The last remote check passed through ${latest}. Revision ${revision} denies, unseen locally until later. There is no atomic two-computer save here.`,
  );
} finally {
  if (runtime) await close();
  rmSync(folder, { recursive: true, force: true });
}
