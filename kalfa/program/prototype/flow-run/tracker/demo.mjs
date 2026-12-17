// Throwaway in-memory rehearsal. All external work, identities and prices are simulated.
import { readFileSync } from "node:fs";
import { Effect, Layer } from "effect";
import { Journal, Process } from "../../../src/index.ts";
import { SupervisorMemory } from "../../../src/SupervisorMemory.ts";
import { check, worstCase, handle, spend, first } from "../data.ts";
import { declare, F, program, resetFaults, say, Started, trace } from "../declare.ts";
import { agentsLayer, Build, build, Ci, ci, Deliver, deliver, planLayer, Review, restarted, review } from "../fakes.ts";
import { makeFlow } from "../flow.ts";
import { parse, resolve } from "../parse.ts";
import {
  initial,
  capture,
  ask,
  comment,
  pick,
  press,
  lookup,
  closeTicket,
  readClose,
  startAgain,
  setStatus,
} from "./model.mjs";

const why = { why: F.text };
const frame = { meteor: F.text, clip: F.text };
const pair = { meteor: F.text, west: F.text, east: F.text };
const order = { order: F.text };
const Close = declare("close", {
  args: { ticket: F.ticket },
  inputs: { close: {} },
  events: { closed: { ticket: F.ticket }, changed: why, overwrote: why, failed: why },
});
const Camera = declare("camera", { args: { roof: F.text }, inputs: {}, events: { captured: frame, missed: why } });
const Match = declare("match", { args: {}, inputs: { west: frame, east: frame }, events: { pair, mismatch: why } });
const note = { key: F.text, body: F.text };
const posted = { key: F.text };
const Comment = declare("comment", {
  args: { ticket: F.ticket },
  inputs: { comment: note },
  events: { posted, failed: why },
});
const Choose = declare("choose", {
  args: { ticket: F.ticket, judge: F.text },
  inputs: { ask: pair, published: posted },
  events: { offered: note, picked: { ...order, clip: F.text }, expired: why, declined: why },
});
const Print = declare("print", {
  args: {},
  inputs: { print: { ...order, clip: F.text } },
  events: { printed: order, uncertain: order, failed: why },
});
const Receipt = declare("receipt", { args: {}, inputs: { lookup: order }, events: { printed: order, unknown: why } });
const defs = [Build, Ci, Review, Deliver, Close, Comment, Camera, Match, Choose, Print, Receipt];
export const declarations = Object.fromEntries(defs.map((d) => [d.name, d]));
export const scripts = Object.fromEntries(
  ["land", "meteor"].map((k) => [k, readFileSync(new URL(k + ".fab", import.meta.url), "utf8")]),
);
export const starts = {
  land: { ticket: "7", builder: "forge", reviewer: "scout" },
  meteor: { ticket: "42", judge: "noor" },
};
const load = (key, ticket = starts[key].ticket) =>
  resolve(parse(scripts[key]), { ...starts[key], ticket }, declarations);
const report = (name, d, ds = declarations) => {
  const result = check(d, ds, { file: true });
  console.log(
    name,
    result.length ? result.map((x) => x.message).join(" / ") : "all edges fit",
    "· cap total",
    worstCase(d).total,
  );
};
function scene(key, options, s = initial(options.provider)) {
  const ticketId = options.ticket ?? starts[key].ticket;
  const tickets = new Map([[ticketId, s]]);
  if (options.together) {
    const other = initial();
    setStatus(other, "done");
    setStatus(other, "open");
    tickets.set("8", other);
  }
  if (options.before) setStatus(s, options.before);
  const emitResult = (emit, r) => (r ? emit(...r) : Effect.void);
  const receive =
    (roof) =>
    (f, { emit }) =>
      Effect.suspend(() => emitResult(emit, capture(s, roof, f.meteor, f.clip)));
  const programs = {
    build,
    ci,
    review,
    deliver,
    camera: program(Camera, {
      started: Effect.fn(function* (_, { args, emit }) {
        const roof = args.roof;
        const meteor = roof === "east" && options.mismatch ? "M18" : "M17";
        yield* emit("captured", { meteor, clip: roof + "-" + meteor });
        if (options.echo && roof === "west") yield* emit("captured", { meteor, clip: roof + "-" + meteor });
      }),
    }),
    match: program(Match, { west: receive("west"), east: receive("east") }),
    comment: program(Comment, {
      comment: Effect.fn(function* (fields, { args, emit }) {
        const ticket = tickets.get(args.ticket);
        const result = comment(ticket, fields, options.comment);
        if (options.echo) comment(ticket, fields);
        yield* emitResult(emit, result);
      }),
    }),
    choose: program(Choose, {
      ask: (fields, { args, emit }) => Effect.suspend(() => emitResult(emit, ask(s, args.ticket, args.judge, fields))),
      published: Effect.fn(function* ({ key: id }, { emit }) {
        if (s.waiting?.id !== id) return;
        s.waiting.published = true;
        if (options.timeout) {
          s.waiting = null;
          return yield* emit("expired", { why: "No answer by 02:15" });
        }
        const buttons = [
          ["GitHub", "noor", id, "east", true],
          ["fabsh", "noor", id, "west", true],
        ];
        if (options.fabshFirst) buttons.reverse();
        if (options.decline) buttons.unshift(["fabsh", "noor", id, "skip", true]);
        for (const [source, person, question, side, confirmed] of [
          ["GitHub", "scout", id, "west", true],
          ["GitHub", "noor", Object.keys(s.notes).find((key) => key !== id) ?? id + "-old", "west", true],
          ["GitHub", "noor", id, "east", false],
          ...buttons,
        ]) {
          const out = pick(s, { person, id: question, side, confirmed, verified: true });
          yield* say(
            (s.host.file && source === "GitHub" ? "Ledger" : source).padEnd(9) +
              person +
              " " +
              question +
              " " +
              side +
              (confirmed ? " confirmed" : " unconfirmed") +
              " → " +
              (out ? "accepted" : "ignored"),
          );
          yield* emitResult(emit, out);
        }
      }),
    }),
    print: program(Print, {
      print: (f, { emit }) => Effect.suspend(() => emitResult(emit, press(s, f, options.print))),
    }),
    receipt: program(Receipt, { lookup: (f, { emit }) => Effect.suspend(() => emitResult(emit, lookup(s, f.order))) }),
    close: program(Close, {
      close: Effect.fn(function* (_, { args, emit }) {
        const target = tickets.get(args.ticket);
        const out = closeTicket(target, args.ticket, options.close);
        if (out) return yield* emitResult(emit, out);
        yield* say("Tracker  close accepted, reply lost");
        if (options.reopen) {
          setStatus(target, "open");
          yield* say("Noor     reopens the ticket before the read");
        }
        yield* emitResult(emit, readClose(target, args.ticket));
      }),
    }),
  };
  const flow = makeFlow({
    declarations,
    programs: Object.fromEntries(Object.entries(programs).map(([n, p]) => [n, restarted(p)])),
    scripts: {},
  });
  return Effect.gen(function* () {
    const proc = yield* Process;
    trace.length = 0;
    resetFaults(options.restart ? { "t7:merger#1@after the first send": 1 } : {});
    const names = [];
    // A host's ticket id can be JUL-7. A process name cannot contain an uppercase letter.
    const runs = [[ticketId, key === "land" ? "t7" : "night"]];
    if (options.twice) runs.push([ticketId, "second"]);
    if (options.together) runs.push(["8", "t8"]);
    for (const [ticket, self] of runs) {
      const name = Process.Name.make(self);
      yield* proc.startChild(
        {
          name,
          program: flow,
          args: { self, data: load(key, ticket), $as: self, $listener: null, $for: key === "land" ? "ada" : "noor" },
        },
        { id: "start-" + self },
      );
      names.push(name);
    }
    for (const name of names) yield* proc.send(name, Started.make({}), { id: "begin-" + name });
    let last = -1,
      quiet = 0;
    for (let i = 0; i < 500 && quiet < 6; i++) {
      yield* Effect.sleep("10 millis");
      quiet = last === trace.length ? quiet + 1 : 0;
      last = trace.length;
    }
    console.log("\n" + key + ".fab", JSON.stringify(options));
    console.log(trace.join("\n"));
    for (const [id, ticket] of tickets) console.log("Outside", id, JSON.stringify(ticket));
    return s;
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        Process.layerMemory(),
        Journal.layerMemory,
        SupervisorMemory.layer,
        planLayer(options.plan ?? {}),
        agentsLayer(),
      ),
    ),
  );
}
// Counterexample. Even a free comment sent on an ordinary arrow has to wait for the answer.
function heldComment() {
  const { state, actions } = spend({ ...first, budget: 3 }, { from: "proof", turn: 1, cost: 4 });
  const pending = handle(load("meteor"), state, {
    from: "proof",
    event: "offered",
    seq: 1,
    fields: { key: "q1", body: "Raise the budget?" },
  });
  console.log("Budget counterexample", actions.at(-1)._tag, "→", pending.actions[0].note);
}
if (import.meta.main) {
  heldComment();
  for (const key of Object.keys(scripts)) report(key, load(key));
  report("One general ticket program also reporting edits and assignment", load("land"), {
    ...declarations,
    close: { ...Close, events: { ...Close.events, edited: {}, assigned: {} } },
  });
  report("Shared close needing ticket from landed", load("land"), {
    ...declarations,
    close: { ...Close, inputs: { close: { ticket: F.ticket } } },
  });
  for (const options of [
    {},
    { plan: { ci: ["failed"], reviewer: ["changes"], merger: ["replaced"] } },
    { plan: { ci: ["canceled"] } },
    { before: "done", plan: { ci: ["canceled"] } },
    { plan: { ci: ["passed+passed"], reviewer: ["changes", "changes"] } },
    { restart: true },
    { close: "lost" },
    { close: "lost", reopen: true },
    { close: "unknown" },
    { before: "done" },
    { before: "canceled" },
    { together: true },
    { twice: true },
    { close: "race" },
    { provider: "ledger", ticket: "JUL-7" },
    { provider: "ledger", ticket: "JUL-7", close: "race" },
  ])
    await Effect.runPromise(scene("land", options));
  for (const options of [
    {},
    { echo: true, print: "lost" },
    { mismatch: true },
    { timeout: true },
    { print: "unknown" },
    { fabshFirst: true },
    { decline: true },
    { comment: "failed" },
    { provider: "ledger", ticket: "ORION-42", echo: true, print: "lost" },
    { provider: "ledger", ticket: "ORION-42", close: "lost", reopen: true },
  ])
    await Effect.runPromise(scene("meteor", options));
  const opened = await Effect.runPromise(scene("meteor", { close: "lost", reopen: true }));
  await Effect.runPromise(scene("meteor", { secondRun: "same clip" }, startAgain(opened)));
  await Effect.runPromise(scene("meteor", { secondRun: "other clip", fabshFirst: true }, startAgain(opened)));
}
