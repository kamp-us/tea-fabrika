// Throwaway. Compare two shapes of -> ? in the old prototype, then try two answers on a memory Ledger.
import { readFileSync } from "node:fs";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Effect, Stream } from "effect";
import { answer, check, first, handle, open } from "../../data.ts";
import { declare, F } from "../../declare.ts";
import { parse, resolve } from "../../parse.ts";
import { declarations } from "../demo.mjs";

// The old checker works with its own declarations. The observatory supplies these fields for this example.
const match = declare("match", {
  args: { order: F.ticket, judge: F.text },
  inputs: { ...declarations.match.inputs, pick: { side: F.text } },
  events: {
    ...declarations.match.events,
    pair: { ...declarations.match.events.pair, price: F.count, expires: F.text, judge: F.text },
    picked: { clip: F.text, order: F.text },
    declined: { why: F.text },
    expired: { why: F.text },
  },
});
const programs = { ...declarations, match };
function read(name, args) {
  const text = readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
  // Translate only for the older parser. It wants quotes around paths and no @ in an inputs declaration.
  const script = parse(text.replace(/^from (\S+) use /gm, 'from "$1" use ').replace(/^inputs (\w+) @/gm, "inputs $1 "));
  const used = script.uses.flatMap((x) => x.names);
  const data = resolve(script, args, programs);
  console.log(
    name,
    "missing imports",
    data.steps.map((x) => x.program).filter((x) => !used.includes(x)),
    "diagnostics",
    check(data, programs, { file: true }),
  );
  return data;
}
const land = read("land", { ticket: "7", builder: "@forge", reviewer: "@scout" });
const meteor = read("meteor", { ticket: "42", judge: "@noor" });
const action = (a) => (a._tag === "send" ? a.to + "." + a.input : a._tag);
function send(flow, state, from, event, seq, fields) {
  const r = handle(flow, state, { from, event, fields, seq });
  console.log(from, event, seq, r.actions.map(action));
  return r.state;
}
function submit(flow, state, by, name, fields, line) {
  const r = answer(flow, state, { name, by: { kind: "person", name: by }, fields, line });
  console.log(line, r.replies.map(action), "questions waiting", open(r.state).length);
  return r.state;
}
let state = first;
for (let i = 1; i <= 3; i++) state = send(land, state, "reviewer", "changes", i, { head: "c" + i, notes: "fix" });
submit(land, state, "ada", "fix", { notes: "change the flag" }, '@t7 fix --notes "change the flag"');
state = send(meteor, first, "sky", "pair", 1, {
  west: "w",
  east: "e",
  meteor: "M17",
  price: 8,
  expires: "02:15",
  judge: "@noor",
});
state = submit(meteor, state, "noor", "pick", { side: "east" }, "@night pick --side east");
submit(meteor, state, "noor", "pick", { side: "west" }, "@night pick --side west");

// Separate experiment. Both senders have already been checked in this example.
// A stream for one exact question makes the race visible. This is not a proposed storage layout.
function race(reverse) {
  return Effect.gen(function* () {
    const ledger = yield* Ledger;
    const stream = "example/k41/q42";
    const opened = yield* ledger.append(stream, EntryId.make("q42"), {
      type: "Opened",
      body: { price: 8, meteor: "M17" },
    });
    const pick = ({ id, ...body }) =>
      ledger.append(stream, EntryId.make(id), { type: "Picked", body }, { expectedRevision: opened.revision }).pipe(
        Effect.catchTag("RevisionConflict", () => Effect.succeed({ _tag: "RevisionConflict" })),
        Effect.catchTag("IdReused", () => Effect.succeed({ _tag: "IdReused" })),
      );
    const replies = [
      { id: "msg1", by: "noor", source: "GitHub", side: "east" },
      { id: "msg2", by: "noor", source: "fabsh", side: "west" },
    ];
    if (reverse) replies.reverse();
    const results = yield* Effect.all(replies.map(pick), { concurrency: "unbounded" });
    console.log(
      "race",
      results.map((r, i) => replies[i].source + " " + r._tag),
    );
    const i = results.findIndex((r) => r._tag === "Placed");
    const next = "example/k41/q43";
    yield* ledger.append(next, EntryId.make("q43"), { type: "Opened", body: { price: 8, meteor: "M18" } });
    const late = yield* pick({ ...replies[1 - i], id: "msg3" });
    const newer = yield* Stream.runCollect(ledger.read(next, Revision.make(0), { types: ["Picked"] }));
    console.log("late reply to q42", late._tag, "picks saved on q43", newer.length);
    const retry = yield* pick(replies[i]);
    const altered = yield* pick({ ...replies[i], side: replies[1 - i].side });
    console.log(
      "first placement",
      results[i].position,
      "retry",
      retry.position,
      "changed pick under the same id",
      altered._tag,
    );
    const kept = yield* Stream.runCollect(ledger.read(stream, Revision.make(0), { types: ["Picked"] }));
    console.log("saved picks", kept.length, kept[0].body);
  }).pipe(Effect.provide(Memory.layer()));
}
await Effect.runPromise(race(false));
await Effect.runPromise(race(true));
