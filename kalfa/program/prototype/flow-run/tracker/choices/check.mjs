// Throwaway. The prototype's checker and flow handler, with draft program declarations.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { first, handle, answer, open } from "../../data.ts";
import { declare, F } from "../../declare.ts";
import { alternate, compile } from "../outputs/compile.mjs";

const load = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const report = (title, file, ok = true) => {
  console.log(title, file.diagnostics.join(" / ") || "accepted");
  assert.equal(!file.diagnostics.length, ok, title);
  return file;
};
const source = load("land");
const caller = load("settle");
const child = (text) => compile("land", text, alternate);
const land = report("land", child(source));
const outer = (file, text = caller) => compile("settle", text, { ...alternate, land: file.visible });
const settle = report("settle", outer(land));
console.log("Successful outputs", land.visible.events.done.head.kind, "then", settle.visible.events.done.decision.kind);
report("Remove outputs head, check the caller", outer(child(source.replace("outputs head", ""))), false);
report(
  "Succeed when the PR was withdrawn",
  child(source.replace("withdrawn  -> stopped!", "withdrawn  -> done!")),
  false,
);
report("Succeed when the CI retry limit is hit", child(source.replace("then -> stopped!", "then -> done!")), false);
report(
  "Call the commit evidence",
  outer(land, caller.replace("@evidence.check", "@closer.close { evidence: head }")),
  false,
);
report("Forget the caller's stopped case", outer(land, caller.replace(/^@t7: stopped.*$/m, "")), false);
report(
  "End on a replacement commit before it lands",
  child(source.replace(/replaced +-> @ci.check max 3\s+then -> stopped!/, "replaced -> done!")),
);
report(
  "Land ticket 8 but verify for ticket 7",
  outer(land, caller.replace("land --ticket $ticket", "land --ticket 8")),
);
console.log("A commit still has the right type. Checking the ticket, its opening and the merge needs live facts.");
const reservation = { kind: "reservation", schema: Schema.String };
const reserve = declare("reserve", {
  args: { ticket: F.ticket, work: F.text },
  inputs: {},
  events: { held: { reservation }, busy: { why: F.text }, failed: { why: F.text } },
});
const gated = {
  ...alternate,
  reserve,
  build: { ...alternate.build, inputs: { ...alternate.build.inputs, start: { reservation } } },
};
const draft = load("reserved");
report("Reserve with the original builder", compile("reserved", draft, { ...alternate, reserve }), false);
const reserved = report("Reserve with an explicit start", compile("reserved", draft, gated));
report("Use that version with the same caller", outer(compile("land", draft, gated)));
const pair = { ...alternate.match.events.pair, price: F.count, expires: F.text, judge: F.text };
const meteor = report(
  "meteor",
  compile(
    "meteor",
    load("meteor"),
    { ...alternate, match: { ...alternate.match, events: { ...alternate.match.events, pair } } },
    { ticket: "42", judge: "@noor" },
  ),
);

const at = (from, event, fields, seq = 1) => ({ from, event, fields, seq });
const send = (actions) => actions.filter((a) => a._tag === "send");
const reply = (file, state, name, fields, by = "ada") =>
  answer(file.data, state, { name, fields, line: name, by: { kind: "person", name: by } }).replies[0];
const fix = (notes) => reply(reserved, first, "fix", { notes });
console.log("\nSimulate an early input, a restart and an old message.");
const early = fix("Restore the footer.");
assert.equal(early.input, "fix");
console.log("Before held, the existing flow forwards", early.to + "." + early.input);
// Simulated worker. A single in-memory step checks who can still act AND records the turn.
// This does not test an external worker, concurrent requests or atomicity across processes.
let owner = "k41/1";
let saved = { started: null, turns: [] };
function work(message, turn) {
  const permit = message.input === "start" ? message.fields.reservation : saved.started;
  const result = !permit || permit !== owner ? "refused" : saved.turns.includes(turn) ? "repeat" : "took turn";
  if (result === "took turn") saved = { started: permit, turns: [...saved.turns, turn] };
  console.log(message.input, turn, result, "holder", owner, "simulated spend", saved.turns.length * 2);
  return result;
}
assert.equal(work(early, "early"), "refused");
const start = at("slot", "held", { reservation: "k41/1" });
const ready = handle(reserved.data, first, start);
const firstMessage = send(ready.actions)[0];
assert.equal(firstMessage.input, "start");
assert.equal(work(firstMessage, "build-1"), "took turn");
const restart = structuredClone(ready.state);
saved = structuredClone(saved);
assert.equal(send(handle(reserved.data, restart, start).actions).length, 0);
assert.equal(work(firstMessage, "build-1"), "repeat");
const busy = handle(reserved.data, first, at("slot", "busy", { why: "Already landing in k41" }));
console.log("Other run", busy.state.ended.ending, send(busy.actions).length, "builder sends");
assert.equal(busy.state.ended.ending, "stopped");
assert.equal(send(busy.actions).length, 0);
const change = fix("Keep the accessible name.");
assert.equal(work(change, "fix-1"), "took turn");
owner = "k44/3";
assert.equal(work(firstMessage, "build-1"), "refused");
assert.equal(work(change, "late-fix"), "refused");

console.log("\nFeed the two proposed replies through the existing public inputs.");
let state = first;
for (let i = 1; i <= 3; i++) {
  const heard = handle(land.data, state, at("reviewer", "changes", { head: "c" + (8 + i), notes: "Footer target" }, i));
  state = heard.state;
  console.log("review", i, "automatic fixes sent", send(heard.actions).length, "questions", open(state).length);
}
assert.equal(open(state).length, 1);
const notes = "Keep the label Help and link it to /support. Add a mobile screenshot.";
const input = reply(settle, first, "fix", { notes });
const forwarded = reply(land, state, input.input, input.fields);
console.log("q57", input.to + "." + input.input, "->", forwarded.to + "." + forwarded.input, forwarded.fields);
assert.deepEqual(forwarded.fields, { notes });
const waiting = handle(
  meteor.data,
  first,
  at("sky", "pair", { meteor: "M17", west: "w", east: "e", price: 8, expires: "02:15", judge: "@noor" }),
);
const pick = reply(meteor, waiting.state, "pick", { side: "east" }, "noor");
console.log("q42", pick.to + "." + pick.input, pick.fields);
assert.deepEqual(pick.fields, { side: "east" });
console.log("This part checks the sends only. The old handler does not settle a direct question by id.");
