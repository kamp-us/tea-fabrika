// Counterexample only. Simulated room creation, authority, saved runs and delivery;
// readFab is real prototype code. @guide is hypothetical and already present,
// taking mentions. No summon, paid run, new syntax, or product execution.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { readFab } from "./reader.mjs";

// Compare the two files using the same reader. No process starts here.
const projectFile = (path) =>
  readFab(readFileSync(new URL("project/.kalfa" + path, import.meta.url), "utf8"));
const startup = projectFile("/etc/start.fab");
const lesson = projectFile("/etc/onboarding.fab");
assert.deepEqual(startup.errors, []);
assert.deepEqual(lesson.errors, []);
const names = startup.nodes.filter((n) => n.kind === "summon").map((n) => n.step.alias.value);
assert.deepEqual(names, ["github", "board", "tracker"]);
assert.equal(lesson.nodes.filter((n) => n.kind === "edge" && n.to.kind === "question").length, 2);
const [adopt] = readFab("from /etc use onboarding", "prompt").nodes;
const [call] = readFab("onboarding as practice", "prompt").nodes;
assert.equal(adopt.room, "/etc");
assert.equal(adopt.name.value, call.program.value);
assert.equal(call.alias.value, "practice");
console.log(
  "Project starts:",
  names,
  "| learner chooses:",
  call.program.value,
  "as",
  call.alias.value,
);

const load = (name) => readFileSync(new URL("flows/" + name + ".fab", import.meta.url), "utf8");
const ready = load("ready_for_me");
const handsOff = load("hands_off");
const broken = ready.replace("       release merger.ready\n", "");
function inspect(source) {
  const { errors, nodes } = readFab(source);
  return {
    errors,
    approvals: nodes.some(
      (n) => n.kind === "edge" && n.to?.kind === "question" && n.to.input.value === "@merger.ready",
    ),
  };
}
assert.deepEqual(inspect(ready), { errors: [], approvals: true });
assert.deepEqual(inspect(handsOff), { errors: [], approvals: false });
assert.ok(inspect(broken).errors.some((e) => e.code === "question-without-answer"));

const post = "# @guide I want to land my first change";
const parsed = readFab(post);
assert.equal(parsed.nodes[0].kind, "post");
assert.equal(parsed.nodes[0].body.value, post);

for (const mode of ["shared", "following", "own"]) {
  let state = {
    template: "ready",
    rooms: {
      lobby: { path: "/public/onboarding", access: ["owner", "ada", "noor"], runs: {}, files: [] },
    },
    intent: {},
    posts: [],
    privateReplies: {},
  };
  // Owner of the room creates each child with its selected access in one operation.
  // Assumes an owner can create such rooms: that UI/API is not designed here.
  function ask(person) {
    state.posts.push({ person, post }); // Every new post stays, including repeats.
    if (state.intent[person]) return state.intent[person];
    const room = mode === "shared" ? "lobby" : person;
    state.rooms[room] ??= {
      path: "/public/onboarding/" + person,
      access: mode === "own" ? ["owner", person] : null,
      runs: {},
      files: [],
    };
    const destination = state.rooms[room];
    if (destination.runs.t7) {
      return (state.intent[person] = { room, conflict: true });
    }
    // Snapshot the owner-selected script for this start; no hot edit.
    destination.runs.t7 = { person, template: state.template };
    return (state.intent[person] = { room, name: "t7" });
  }
  function canRead(person, room) {
    return (state.rooms[room].access ?? state.rooms.lobby.access).includes(person);
  }
  const first = ask("ada");
  state.template = "handsOff"; // Owner changes the template between starts.
  const second = ask("noor");
  assert.equal(state.rooms[first.room].runs.t7.template, "ready");
  assert.equal(Boolean(second.conflict), mode === "shared");
  if (!second.conflict) {
    assert.equal(state.rooms[second.room].runs.t7.template, "handsOff");
    assert.equal(inspect(ready).approvals, true);
    assert.equal(inspect(handsOff).approvals, false);
  }
  // A bad save leaves the practice file visible to readers. The refusal is
  // private to Ada even if the file itself is shared.
  state.rooms[first.room].files.push(broken);
  const error = inspect(broken).errors[0].message;
  state.privateReplies.ada = [error];
  const canSeeDraft = canRead("noor", first.room) && state.rooms[first.room].files.includes(broken);
  assert.equal(canSeeDraft, mode !== "own");
  assert.equal(state.privateReplies.noor, undefined);
  assert.ok(!JSON.stringify(state.rooms).includes(error));
  assert.ok(state.posts.every((p) => p.post === post));

  // Restart. A new request is a new post. Reuse the same work, including
  // the original version, even though the project has since changed it.
  const savedRooms = JSON.stringify(state.rooms);
  state = JSON.parse(JSON.stringify(state));
  assert.deepEqual(ask("ada"), first);
  assert.deepEqual(ask("noor"), second);
  assert.equal(state.posts.length, 4);
  assert.equal(JSON.stringify(state.rooms), savedRooms);
  assert.ok(!JSON.stringify(state.posts).includes(error));

  // A subsequent lobby access change is inherited by a following child only.
  state.rooms.lobby.access.push("guest");
  assert.equal(canRead("guest", first.room), mode !== "own");
  console.log(
    mode,
    "| Ada:",
    first.room + "/t7",
    "waits for release",
    "| Noor:",
    second.conflict ? "name conflict" : second.room + "/t7 delivers without release question",
    "| Noor sees Ada draft:",
    canSeeDraft,
    "| refusal stays with Ada",
    "| new guest reads Ada room:",
    canRead("guest", first.room),
    "| repeat/reconnect reuses work",
  );
}
