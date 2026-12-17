// Throwaway. Compare the existing output projection with one optional script declaration.
import { readFileSync } from "node:fs";
import { Effect, Schema, Stream } from "effect";
import { Journal, Program, State } from "../../../../src/index.ts";
import { first, handle, answer } from "../../data.ts";
import { declare, F } from "../../declare.ts";
import { expose, programs } from "../outcomes/check.mjs";

const load = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const args = { ticket: "7", builder: "@forge", reviewer: "@scout" };
const news = declare("announce", {
  args: {},
  inputs: programs.announce.inputs,
  events: { published: {}, failed: { why: F.text } },
});
const followup = declare("remind", {
  args: {},
  inputs: { request: { ticket: F.ticket, count: F.count } },
  events: { sent: {}, failed: { why: F.text } },
});
const pack = { ...programs, announce: news, remind: followup };
// A domain type, defined once. The two cases stay distinct when only one is possible.
const recorded = Schema.TaggedStruct("closed", { closure: pack.close.events.closed.closure.schema });
const outstanding = Schema.TaggedStruct("remaining", { ticket: F.ticket.schema, count: F.count.schema });
const decision = { kind: "tracker.decision", schema: Schema.Union([recorded, outstanding]) };
const closedCase = { kind: "tracker.closed", schema: recorded, parent: decision };
const remainingCase = { kind: "tracker.remaining", schema: outstanding, parent: decision };
const success = (edge) => edge.target.ending === "done" || edge.cap?.then.ending === "done";
function compile(name, text, registry = pack, supplied = args) {
  const names = [];
  const source = text.replace(/^outputs (.+)$/m, (_, list) => {
    names.push(...list.split(", "));
    return "";
  });
  const file = expose(name, source.replace("-> land_finished", "-> land_finished {}"), registry, supplied);
  const done = {};
  const exits = file.data.edges.filter(success);
  for (const edge of exits) {
    const program = file.data.steps.find((s) => s.name === edge.from).program;
    const fields = registry[program].events[edge.event];
    for (const field of names) {
      if (!fields?.[field]) file.diagnostics.push(edge.text + " cannot supply " + field);
      else if (done[field]?.parent && done[field].parent === fields[field].parent && done[field] !== fields[field])
        done[field] = done[field].parent;
      else if (done[field] && done[field] === fields[field].parent) continue;
      else if (done[field] && done[field].kind !== fields[field].kind)
        file.diagnostics.push(edge.text + " supplies a different type of " + field);
      else done[field] = fields[field];
    }
  }
  if (names.length && !exits.length) file.diagnostics.push("no success to supply the output");
  file.visible.events.done = done;
  return file;
}
const report = (label, f) => console.log(label, f.diagnostics.join(" / ") || "accepted");
const land = compile("land", load("land"));
const finish = compile("finish", load("finish"));
const ticket7 = compile("ticket7", load("ticket7"), { ...pack, land: land.visible }, {});
const publisher = (child) => compile("publish", load("publish"), { ...pack, finish: child.visible }, {});
const publish = publisher(finish);
for (const f of [land, finish, ticket7, publish]) {
  report(f.visible.name, f);
  if (f.diagnostics.length) throw Error("Bad example");
}
console.log("\nTry to break the promise");
report("No output declaration", publisher(compile("finish", load("finish").replace("outputs closure", ""))));
report(
  "Allow a partial close",
  compile("finish", load("finish").replace("remaining  -> stopped!", "remaining  -> done!")),
);
report(
  "Accept a merge alone",
  compile("finish", load("finish").replace("landed     -> @evidence.check", "landed     -> done!")),
);
report("Success after the retry cap", compile("finish", load("finish").replace("then -> stopped!", "then -> done!")));
report(
  "Connect flexible done to publish",
  compile(
    "ticket7",
    load("ticket7").replace("-> land_finished", "-> @news.publish"),
    { ...pack, land: land.visible },
    {},
  ),
);
const wrong = { ...pack, close: { ...pack.close, events: { ...pack.close.events, closed: { closure: F.commit } } } };
report("Call a commit a closure", publisher(compile("finish", load("finish"), wrong)));
const omission = compile("land", load("land").replace(/^@closer: remaining +-> remaining .*$/m, ""));
report("Delete the remaining event, check land by itself", omission);
report("Check its caller too", compile("ticket7", load("ticket7"), { ...pack, land: omission.visible }, {}));

// Can a field be inferred from the events a flow publishes alongside its successful ending?
// A second event on the same trigger is legal. The script may also publish none.
function companions(file) {
  return file.data.edges
    .filter(success)
    .map((edge) =>
      file.data.edges
        .filter((other) => other.from === edge.from && other.event === edge.event && other.target.to === "observer")
        .map((other) => other.target.input),
    );
}
const extra = compile(
  "land",
  load("land").replace("@closer: closed     -> done!", "@closer: closed -> logged {}\n@closer: closed -> done!"),
);
console.log("Companion events on each success", JSON.stringify(companions(land)));
console.log("An extra audit event", JSON.stringify(companions(extra)));
console.log("An omitted event", JSON.stringify(companions(omission)));
// Instead of a second language construct, try a single field whose type already
// describes both cases. This variant changes the illustrative close event payload.
const alternate = {
  ...pack,
  close: {
    ...pack.close,
    events: { ...pack.close.events, closed: { decision: closedCase }, remaining: { decision: remainingCase } },
  },
  notify: declare("notify", { args: {}, inputs: { send: { decision } }, events: followup.events }),
};
const decide = compile("decide", load("decide"), alternate);
const notify = compile("notify", load("notify"), { ...alternate, decide: decide.visible }, {});
for (const f of [decide, notify]) {
  report(f.visible.name, f);
  if (f.diagnostics.length) throw Error("Bad alternative");
}
const missed = {
  ...alternate,
  close: { ...alternate.close, events: { ...alternate.close.events, remaining: pack.close.events.remaining } },
};
report("Remaining provides only count and ticket", compile("decide", load("decide"), missed));
report(
  "Remove the remaining line entirely",
  compile("decide", load("decide").replace(/^@closer: remaining.*$/m, ""), alternate),
);
const onlyClosed = { ...alternate.notify, inputs: { send: { decision: closedCase } } };
const exact = compile("decide", load("decide").replace("remaining  -> done!", "remaining  -> stopped!"), alternate);
const onlyRemaining = { ...alternate.notify, inputs: { send: { decision: remainingCase } } };
console.log("\nWhich callers can handle every successful output?");
for (const [source, destination, accepts] of [
  [decide, alternate.notify, true],
  [decide, onlyClosed, false],
  [exact, alternate.notify, true],
  [exact, onlyClosed, true],
  [exact, onlyRemaining, false],
]) {
  const caller = compile("notify", load("notify"), { ...alternate, decide: source.visible, notify: destination }, {});
  const label = source.visible.events.done.decision.kind + " -> " + destination.inputs.send.decision.kind;
  console.log(label, caller.diagnostics.length ? "rejected" : "accepted");
  if (source.diagnostics.length || accepts !== (caller.diagnostics.length === 0)) throw Error(label);
}

// The old prototype carries only string and number fields. Extend the event
// envelope locally to allow the one structured field in this alternative.
const Input = Schema.TaggedStruct("heard", {
  from: Schema.String,
  seq: Schema.Finite,
  event: Schema.String,
  fields: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, decision.schema])),
});

// The flow stores its own finish in the step which handles the triggering event.
// Program.outputs reads only that state. The stand-in for event delivery below takes
// the same fields at this step. It never reads a child or a ticket after the fact.
const now = State.make("flow.current", { schema: Schema.Any, defaultValue: () => first });
const show = (state) => {
  if (!state.ended) return { _tag: "running" };
  if (state.ended.ending === "stopped") return { _tag: "stopped", why: state.ended.why };
  return { _tag: "done", ...state.finished };
};
const at = (from, event, fields, seq = 1) => Input.make({ from, event, fields, seq });
const simulate = async (flow, last) => {
  const outbox = [];
  const done = flow.visible.events.done;
  const fields = Object.fromEntries(Object.entries(done).map(([k, v]) => [k, v.schema]));
  const output = Schema.Union([
    Schema.TaggedStruct("running", {}),
    Schema.TaggedStruct("done", fields),
    Schema.TaggedStruct("stopped", { why: Schema.String }),
  ]);
  const run = Program.make(flow.visible.name).pipe(
    Program.inputs(Input, function* (message) {
      const previous = yield* now;
      const { state, actions } = handle(flow.data, previous, message);
      if (!actions.some((a) => a._tag === "end")) return yield* now.set(state);
      const finished =
        state.ended.ending === "done" ? Object.fromEntries(Object.keys(done).map((k) => [k, message.fields[k]])) : {};
      const terminal = { ...state, finished };
      // Capture what would be emitted here. No send is performed by the projection.
      const sent = actions.filter((a) => a.to === "observer").map((a) => [a.input, a.fields]);
      const { _tag, ...payload } = show(terminal);
      yield* now.set(terminal);
      outbox.push(...sent, [_tag, payload]);
    }),
    Program.outputs(output, function* () {
      return show(yield* now);
    }),
  );
  const path =
    flow.visible.name === "resolve"
      ? [last]
      : [
          at("builder", "pushed", { head: "c11" }),
          at("ci", "passed", { head: "c11" }),
          at("reviewer", "approved", { head: "c11" }),
          at("merger", "landed", { head: "c11" }),
          at("evidence", "verified", { evidence: "ticket/7/merge/c11" }),
          last,
        ];
  const frames = await Effect.runPromise(
    Stream.fromIterable(path).pipe(run(), Stream.runCollect, Effect.provide(Journal.layerMemory)),
  );
  const snapshots = Array.from(frames, (frame) => Schema.decodeUnknownSync(output)(frame));
  console.log(
    flow.visible.name,
    last.event,
    "outputs",
    ...(snapshots.length > 1 ? [JSON.stringify(snapshots[0]), "->"] : []),
    JSON.stringify(snapshots.at(-1)),
  );
  return { output: snapshots.at(-1), outbox };
};
function receive(file, child) {
  let parent = first;
  let seq = 0;
  for (const [name, fields] of child.outbox) {
    const message = at("t7", name, fields, ++seq);
    const firstTime = handle(file.data, parent, message);
    // Restore just the parent's saved state. Redeliver the identical event.
    const again = handle(file.data, JSON.parse(JSON.stringify(firstTime.state)), message);
    const sends = (actions) =>
      actions.filter((a) => a._tag === "send" && a.to !== "observer").map((a) => [a.input, a.fields]);
    console.log(
      " ",
      name,
      "->",
      JSON.stringify(sends(firstTime.actions)),
      "repeat",
      JSON.stringify(sends(again.actions)),
    );
    parent = again.state;
  }
}
console.log("\nReal Program.outputs and simulated event delivery");
const partial = at("closer", "remaining", { ticket: "7", count: 1 });
const closed = at("closer", "closed", { closure: "ticket/7/entry/26" });
const stale = at("closer", "changed", { why: "reopened during the merge" });
for (const last of [partial, closed, stale]) receive(ticket7, await simulate(land, last));
for (const last of [partial, stale]) receive(publish, await simulate(finish, last));
const saved = await simulate(finish, closed);
console.log("Before the caller runs, the ticket is reopened, then closed again.");
const status = State.make("tracker.status", { schema: Schema.Any, defaultValue: () => ({ _tag: "open" }) });
const tracker = Program.make("ticket").pipe(
  Program.inputs(Input, function* (m) {
    yield* status.set({ _tag: m.event, ...m.fields });
  }),
  Program.outputs(
    Schema.Union([Schema.TaggedStruct("open", {}), Schema.TaggedStruct("closed", { closure: Schema.String })]),
    function* () {
      return yield* status;
    },
  ),
);
const ticket = await Effect.runPromise(
  Stream.fromIterable([
    closed,
    at("closer", "open", {}, 2),
    at("closer", "closed", { closure: "ticket/7/entry/28" }, 3),
  ]).pipe(tracker(), Stream.runCollect, Effect.provide(Journal.layerMemory)),
);
console.log("Current ticket over time", JSON.stringify(Array.from(ticket)));
console.log("Run still shows", JSON.stringify(saved.output));
console.log("Deliver the old done event twice");
receive(publish, saved);

console.log("\nOne field with two possible values");
for (const message of [partial, closed]) {
  const value = { _tag: message.event, ...message.fields };
  const verified = Schema.decodeUnknownSync(message.event === "closed" ? recorded : outstanding)(value);
  const heard = at("closer", message.event, { decision: verified });
  receive(notify, await simulate(decide, heard));
  console.log("With just the remaining ending changed");
  const closeOnly = compile("notify", load("notify"), { ...alternate, decide: exact.visible, notify: onlyClosed }, {});
  const result = await simulate(exact, heard);
  receive(closeOnly, result);
  const either = compile("notify", load("notify"), { ...alternate, decide: exact.visible }, {});
  console.log("The same close-only run with a receiver that accepts both cases");
  receive(either, result);
}

console.log("\nThe same two decisions with just the end of land in its own flow");
const resolve = compile("resolve", load("resolve"), alternate, { ticket: "7" });
const update = compile("update", load("update"), { ...alternate, resolve: resolve.visible }, {});
const strict = compile("resolve", load("resolve").replace("remaining -> done!", "remaining -> stopped!"), alternate, {
  ticket: "7",
});
const updateFor = (child) =>
  compile("update", load("update"), { ...alternate, resolve: child.visible, notify: onlyClosed }, {});
for (const f of [resolve, update, strict, updateFor(strict)]) {
  report(f.visible.name + " " + (f.visible.events.done.decision?.kind ?? "caller"), f);
  if (f.diagnostics.length) throw Error("Bad short example");
}
report("A caller that needs a close", updateFor(resolve));
let submission = { name: "submit", fields: { evidence: "ticket/7/merge/c11" }, by: { kind: "person", name: "owner" } };
for (const flow of [update, resolve]) {
  const { replies } = answer(flow.data, first, submission);
  const sent = replies.find((r) => r._tag === "send");
  if (!sent) throw Error(JSON.stringify(replies));
  console.log(flow.visible.name, submission.name, "->", sent.to, sent.input, sent.fields.evidence);
  submission = { ...submission, name: sent.input, fields: sent.fields };
}
for (const event of [partial, closed]) {
  const evidence = at("closer", event.event, { decision: { _tag: event.event, ...event.fields } });
  receive(update, await simulate(resolve, evidence));
  receive(updateFor(strict), await simulate(strict, evidence));
}
