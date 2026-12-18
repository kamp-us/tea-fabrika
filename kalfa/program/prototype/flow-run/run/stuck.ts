// Prototype: only the compiled builder.stuck edge is executed. Builder work and its events are scripted.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { Effect, Schema, Stream } from "effect";

import { Journal, Program, State } from "../../../src/index.ts";
import { compile, type Compiled } from "../compile.ts";
import { landArgs, programs } from "../landing/programs.ts";

const Stuck = Schema.Struct({
  kind: Schema.Literal("stuck"),
  id: Schema.String,
  why: Schema.String,
});
const Reply = Schema.Struct({
  kind: Schema.Literal("reply"),
  id: Schema.String,
  action: Schema.String,
  fields: Schema.Record(Schema.String, Schema.Json),
});
const Message = Schema.Union([Stuck, Reply]);
const Fix = Schema.Struct({
  to: Schema.Literal("builder"),
  input: Schema.Literal("fix"),
  notes: Schema.String,
});
const Snapshot = Schema.Struct({
  seen: Schema.Array(Schema.String),
  used: Schema.Number,
  serial: Schema.Number,
  question: Schema.NullOr(Schema.String),
  stopped: Schema.Boolean,
  sent: Schema.Array(Fix),
});
const Current = State.make("stuck-state", {
  schema: Snapshot,
  defaultValue: (): typeof Snapshot.Type => ({
    seen: [],
    used: 0,
    serial: 0,
    question: null,
    stopped: false,
    sent: [],
  }),
});
const stuck = (id: string, why: string): typeof Stuck.Type => ({ kind: "stuck", id, why });
const first = stuck(
  "turn-1",
  "The existing --ticket flag breaks when the new --task flag is added.",
);
const second = stuck(
  "turn-2",
  "Both flags were supplied with different values. Which one should win?",
);
const answers = [
  "Keep --ticket as an alias for --task.",
  "Reject conflicting values and accept matching aliases.",
];
const Pushed = Schema.Struct({ kind: Schema.Literal("pushed"), head: Schema.String });
const BuilderEvent = Schema.Union([Stuck, Pushed]);
const BuildState = Schema.Struct({ notes: Schema.Array(Schema.String), event: BuilderEvent });
const Build = State.make("build", {
  schema: BuildState,
  defaultValue: (): typeof BuildState.Type => ({ notes: [], event: first }),
});
const makeBuilder = (recovers: boolean) =>
  Program.make("stuck-demo-builder").pipe(
    Program.inputs(Fix, function* (message) {
      const old = yield* Build;
      const notes = [...old.notes, message.notes];
      // A scripted turn, using the real Program input and saved state.
      const event: typeof BuilderEvent.Type =
        recovers && notes.length === 2
          ? { kind: "pushed", head: "head-alias-fix" }
          : stuck(`turn-${notes.length + 1}`, second.why);
      yield* Build.set({ notes, event });
    }),
    Program.outputs(BuildState, function* () {
      return yield* Build;
    }),
  );
const read = (name: string) =>
  readFileSync(new URL(`../landing/${name}.fab`, import.meta.url), "utf8");
const checked = (name: string): Compiled => {
  const compiled = compile("land", read(name), programs, landArgs);
  assert.deepEqual(compiled.diagnostics, []);
  return JSON.parse(JSON.stringify(compiled)) as Compiled;
};
const original = checked("land");
const reviewerEdge = original.data.edges.find(
  (edge) => edge.from === "reviewer" && edge.event === "changes",
);
assert(reviewerEdge);

type Outcome = "auto" | "ask" | "stop" | "wait";
function runScenario(file: string, expected: ReadonlyArray<Outcome>, recovers = false) {
  const localBuilder = makeBuilder(recovers);
  const label = file + (recovers ? "-pushed" : "");
  const compiled = checked(file);
  const edge = compiled.data.edges.find(
    (edge) => edge.from === "builder" && edge.event === "stuck",
  );
  assert(edge);
  const question = compiled.questions.find((question) => question.id === edge.id);
  assert.deepEqual(
    compiled.data.edges.find((edge) => edge.from === "reviewer" && edge.event === "changes"),
    reviewerEdge,
  );
  console.log(
    label,
    edge.text,
    "question",
    question?.id ?? null,
    "routes",
    JSON.stringify(question?.routes ?? []),
  );

  const flow = Program.make(file).pipe(
    Program.inputs(Message, function* (message) {
      const state = yield* Current;
      if (state.stopped) return;
      if (message.kind === "stuck") {
        if (state.seen.includes(message.id) || state.question !== null) return;
        const exhausted = edge.cap !== null && state.used >= edge.cap.max;
        const target = exhausted ? edge.cap!.exhausted : edge.target;
        const next = {
          ...state,
          seen: [...state.seen, message.id],
          used: state.used + Number(edge.cap !== null && !exhausted),
        };
        if (target._tag === "end") {
          assert.equal(target.ending, "stopped");
          yield* Current.set({ ...next, stopped: true });
        } else if (target._tag === "send") {
          const mapped = Object.fromEntries(
            Object.entries(target.take).map(([to, from]) => [to, Reflect.get(message, from)]),
          );
          const command = Schema.decodeUnknownSync(Fix)({
            to: target.to,
            input: target.input,
            ...mapped,
          });
          yield* Current.set({ ...next, sent: [...state.sent, command] });
        } else {
          assert.equal(target._tag, "hole");
          assert(question);
          assert.deepEqual(question.target, { to: target.to, input: target.input });
          const serial = state.serial + 1;
          yield* Current.set({ ...next, serial, question: `${question.id}/${serial}` });
        }
        return;
      }
      if (message.id !== state.question) return;
      const route = question?.routes.find((candidate) => candidate.name === message.action);
      if (
        !route ||
        Object.keys(message.fields).length !== Object.keys(route.fields).length ||
        !Object.entries(route.fields).every(
          ([field, type]) => type.kind === "text" && typeof message.fields[field] === "string",
        )
      )
        return;
      assert.equal(route.hops.length, 1);
      const hop = route.hops[0]!;
      const mapped = Object.fromEntries(
        Object.entries(hop.take).map(([to, from]) => [to, message.fields[from]]),
      );
      const command = Schema.decodeUnknownSync(Fix)({ to: hop.to, input: hop.input, ...mapped });
      yield* Current.set({ ...state, question: null, sent: [...state.sent, command] });
    }),
    Program.outputs(Snapshot, function* () {
      return yield* Current;
    }),
  );
  const deliver = (message: typeof Message.Type) =>
    Stream.make(message).pipe(flow(), Stream.runCollect);
  const reply = (
    id: string,
    action: string,
    fields: (typeof Reply.Type)["fields"],
  ): typeof Reply.Type => ({ kind: "reply", id, action, fields });
  const trace = (label: string, state: typeof Snapshot.Type) =>
    console.log(
      label,
      JSON.stringify({
        used: state.used,
        question: state.question,
        stopped: state.stopped,
        sends: state.sent.length,
        last: state.sent.at(-1),
      }),
    );

  return Effect.gen(function* () {
    let event = first;
    let oldAnswer: typeof Reply.Type | undefined;
    let priorEvent: typeof Stuck.Type | undefined;
    const wanted: string[] = [];
    for (const [i, outcome] of expected.entries()) {
      const [opened] = yield* deliver(event);
      assert(opened);
      trace(`${event.id}: ${event.why}`, opened);
      assert.equal(opened.used, edge.cap ? Math.min(i + 1, edge.cap.max) : 0);
      assert.equal(opened.seen.length, i + 1);
      const [replayed] = yield* deliver(event);
      assert.deepEqual(replayed, opened);
      if (priorEvent) {
        const [earlier] = yield* deliver(priorEvent);
        assert.deepEqual(earlier, opened);
        trace(`ignored old stuck ${priorEvent.id}`, opened);
      }
      priorEvent = event;
      let accepted = opened;
      if (outcome === "stop") {
        assert(opened.stopped);
        assert.equal(opened.question, null);
        assert.equal(opened.sent.length, wanted.length);
        const [late] = yield* deliver(stuck("after-stop", event.why));
        assert.deepEqual(late, opened);
        break;
      }
      if (outcome === "ask" || outcome === "wait") {
        assert(question);
        assert.equal(opened.question, `${question.id}/${i + 1}`);
        assert.equal(opened.sent.length, wanted.length);
        assert.equal(opened.stopped, false);
        const route = question.routes[0]!;
        assert.deepEqual([route.name, route.fields], ["fix", { notes: { kind: "text" } }]);
        assert(opened.question);
        for (const bad of [
          reply(opened.question, "unknown", { notes: "wrong action" }),
          reply(opened.question, route.name, { notes: 42 }),
          oldAnswer,
        ].filter((one) => one !== undefined)) {
          // Deliver separately to reopen the same journal with its question still pending.
          const [refused] = yield* deliver(bad);
          assert.deepEqual(refused, opened);
          trace(`refused ${bad.action} ${bad.id}`, opened);
        }
        if (outcome === "wait") break;
        const notes = answers[i] ?? `Try again after turn ${i + 1}, using the agreed flag rule.`;
        oldAnswer = reply(opened.question, route.name, { notes });
        const [answered] = yield* deliver(oldAnswer);
        assert(answered);
        assert.equal(answered.question, null);
        assert.equal(answered.used, opened.used);
        assert.equal(answered.sent.length, opened.sent.length + 1);
        accepted = answered;
        const [duplicate] = yield* deliver(oldAnswer);
        assert.deepEqual(duplicate, answered);
        wanted.push(notes);
      } else {
        assert.equal(opened.question, null);
        assert.equal(opened.stopped, false);
        assert.equal(opened.sent.length, wanted.length + 1);
        wanted.push(event.why);
      }
      const [oldEvent] = yield* deliver(event);
      assert.deepEqual(oldEvent, accepted);
      trace(`accepted ${event.id}; duplicate delivery ignored`, accepted);
      const command = accepted.sent.at(-1);
      assert(command);
      const [built] = yield* Stream.make(command).pipe(localBuilder(), Stream.runCollect);
      assert(built);
      assert.deepEqual(built.notes, wanted);
      console.log("local builder", JSON.stringify(built.event));
      if (recovers && i === 1) {
        assert.deepEqual(built.event, { kind: "pushed", head: "head-alias-fix" });
        assert.equal(i, expected.length - 1);
        break;
      }
      assert.equal(built.event.kind, "stuck");
      assert.deepEqual(built.event, stuck(`turn-${i + 2}`, second.why));
      event = built.event;
    }
    console.log("PASS", label, JSON.stringify({ expected, fixes: wanted }));
  }).pipe(Effect.provide(Journal.layerMemory));
}
await Effect.runPromise(runScenario("land", ["auto", "stop"]));
await Effect.runPromise(runScenario("ask_builder_once", ["ask", "stop"]));
await Effect.runPromise(runScenario("ask_builder_twice", ["ask", "ask", "stop"]));
await Effect.runPromise(runScenario("ask_builder", ["ask", "ask"], true));
await Effect.runPromise(runScenario("ask_builder", ["ask", "ask", "ask", "ask", "ask", "wait"]));
