// Prototype runner for the landing flow's reviewer.changes event and local answer delivery.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { Effect, Schema, Stream } from "effect";

import { Journal, Program, State } from "../../../src/index.ts";
import { compile, type Compiled } from "../compile.ts";
import { programs, landArgs } from "../landing/programs.ts";

const read = (name: string) =>
  readFileSync(new URL("../landing/" + name + ".fab", import.meta.url), "utf8");
const load = (result: Compiled): Compiled => {
  assert.deepEqual(result.diagnostics, []);
  return JSON.parse(JSON.stringify(result)) as Compiled;
};
const Changes = Schema.Struct({
  kind: Schema.Literal("changes"),
  from: Schema.String,
  head: Schema.String,
  notes: Schema.String,
});
const Reply = Schema.Struct({
  kind: Schema.Literal("reply"),
  id: Schema.String,
  action: Schema.String,
  fields: Schema.Record(Schema.String, Schema.Json),
});
const Message = Schema.Union([Changes, Reply]);
const Send = Schema.Struct({ to: Schema.String, input: Schema.String, notes: Schema.String });
const Snapshot = Schema.Struct({
  used: Schema.Number,
  serial: Schema.Number,
  question: Schema.NullOr(Schema.String),
  status: Schema.String,
  sent: Schema.Array(Schema.Array(Send)),
});
const Current = State.make("state", {
  schema: Snapshot,
  defaultValue: (): typeof Snapshot.Type => ({
    used: 0,
    serial: 0,
    question: null,
    status: "idle",
    sent: [],
  }),
});
const Fix = Schema.Struct({ input: Schema.Literal("fix"), notes: Schema.String });
const Received = State.make("received", {
  schema: Schema.Array(Schema.String),
  defaultValue: (): ReadonlyArray<string> => [],
});
const builder = Program.make("builder").pipe(
  Program.inputs(Fix, function* (message) {
    yield* Received.update((all) => [...all, message.notes]);
  }),
  Program.outputs(Schema.Array(Schema.String), function* () {
    return yield* Received;
  }),
);
const event = (head: string, notes: string): typeof Changes.Type => ({
  kind: "changes",
  from: "reviewer",
  head,
  notes,
});

function runScenario(name: string, source: string, nested = false) {
  const land = load(compile("land", source, programs, landArgs));
  const top = nested
    ? load(compile("caller", read("check_after_land"), { ...programs, land: land.visible }))
    : land;
  const edge = land.data.edges.find((one) => one.from === "reviewer" && one.event === "changes");
  assert(edge);
  const question = top.questions[0];
  assert(question);
  assert.equal(top.questions.length, 1);
  assert.equal(question.id, (nested ? "t7/" : "") + edge.id + (edge.cap ? ":then" : ""));
  console.log(
    name,
    "review line",
    edge.text,
    "question",
    question.id,
    "routes",
    JSON.stringify(question.routes),
  );
  const flow = Program.make(name).pipe(
    Program.inputs(Message, function* (message) {
      const state = yield* Current;
      if (message.kind === "changes") {
        assert.equal(message.from, edge.from);
        if (state.question) return;
        const target = edge.cap && state.used >= edge.cap.max ? edge.cap.exhausted : edge.target;
        if (target._tag === "send") {
          const mapped = Object.fromEntries(
            Object.entries(target.take).map(([to, from]) => [to, Reflect.get(message, from)]),
          );
          const command = Schema.decodeUnknownSync(Send)({
            to: target.to,
            input: target.input,
            ...mapped,
          });
          yield* Current.set({
            ...state,
            status: "auto fix",
            used: state.used + 1,
            sent: [...state.sent, [command]],
          });
          return;
        }
        assert.equal(target._tag, "hole");
        assert.deepEqual(question.target, { to: target.to, input: target.input });
        const serial = state.serial + 1;
        yield* Current.set({
          ...state,
          serial,
          question: question.id + "/" + serial,
          status: "waiting",
        });
        return;
      }
      if (message.id !== state.question) {
        yield* Current.set({ ...state, status: "rejected stale or duplicate" });
        return;
      }
      const route = question.routes.find((one) => one.name === message.action);
      if (
        !route ||
        !Object.entries(route.fields).every(
          ([field, kind]) => kind.kind === "text" && typeof message.fields[field] === "string",
        )
      ) {
        yield* Current.set({ ...state, status: "rejected action or fields" });
        return;
      }
      let payload: Record<string, unknown> = message.fields;
      const deliveries = route.hops.map((hop) => {
        payload = Object.fromEntries(
          Object.entries(hop.take).map(([to, from]) => [to, payload[from]]),
        );
        return Schema.decodeUnknownSync(Send)({ to: hop.to, input: hop.input, ...payload });
      });
      const last = deliveries.at(-1);
      assert(last);
      assert.deepEqual([last.to, last.input], [question.target.to, question.target.input]);
      yield* Current.set({
        ...state,
        question: null,
        status: "answered",
        sent: [...state.sent, deliveries],
      });
    }),
    Program.outputs(Snapshot, function* () {
      return yield* Current;
    }),
  );
  const reply = (
    serial: number,
    action: string,
    fields: (typeof Reply.Type)["fields"],
  ): typeof Reply.Type => ({
    kind: "reply",
    id: question.id + "/" + serial,
    action,
    fields,
  });
  const action = question.routes[0]!.name;
  const field = Object.keys(question.routes[0]!.fields)[0]!;
  const run = (messages: ReadonlyArray<typeof Message.Type>) =>
    Stream.fromIterable(messages).pipe(
      flow(),
      Stream.tap((snapshot) =>
        Effect.sync(() =>
          console.log(
            JSON.stringify({
              status: snapshot.status,
              question: snapshot.question,
              sent: snapshot.sent.length,
              last: snapshot.sent.at(-1),
            }),
          ),
        ),
      ),
      Stream.runCollect,
    );
  const autos = edge.cap?.max ?? 0;
  return Effect.gen(function* () {
    const reviews = Array.from({ length: autos + 1 }, (_, i) =>
      event("head" + (i + 1), "review " + (i + 1)),
    );
    const initial = yield* run(reviews);
    for (const snapshot of initial.slice(0, autos)) assert.equal(snapshot.question, null);
    assert.equal(initial[autos]?.question, question.id + "/1");
    assert.equal(initial[autos]?.sent.length, autos);
    const first = yield* run([
      reply(1, "unknown", { [field]: "not an action" }),
      reply(1, action, { [field]: 42 }),
      reply(1, action, { [field]: "human first note" }),
      reply(1, action, { [field]: "duplicate note" }),
      event("new-head", "new review"),
    ]);
    assert.equal(first[0]?.sent.length, autos);
    assert.equal(first[1]?.sent.length, autos);
    assert.equal(first[2]?.sent.length, autos + 1);
    assert.equal(first[3]?.sent.length, autos + 1);
    assert.equal(first[4]?.question, question.id + "/2");
    console.log("reopening flow on the same journal");
    const second = yield* run([
      reply(1, action, { [field]: "stale note" }),
      reply(2, action, { [field]: "human second note" }),
      reply(2, action, { [field]: "duplicate again" }),
    ]);
    assert.equal(second[0]?.question, question.id + "/2");
    assert.equal(second[1]?.sent.length, autos + 2);
    const sent = second[2]!.sent;
    assert.equal(sent.length, autos + 2);
    if (nested)
      assert.deepEqual(
        sent.at(-1)?.map((hop) => hop.to + "." + hop.input),
        ["t7.fix", "builder.fix"],
      );
    const received = yield* Stream.fromIterable(
      sent.map((delivery) => {
        const last = delivery.at(-1)!;
        assert.equal(last.to, "builder");
        return Schema.decodeUnknownSync(Fix)(last);
      }),
    ).pipe(builder(), Stream.runCollect);
    assert.deepEqual(received.at(-1), [
      ...reviews.slice(0, autos).map((review) => review.notes),
      "human first note",
      "human second note",
    ]);
    console.log("local builder received", JSON.stringify(received.at(-1)));
    console.log("PASS", name, "asks on review", autos + 1);
  }).pipe(Effect.provide(Journal.layerMemory));
}
await Effect.runPromise(runScenario("guide", read("land")));
await Effect.runPromise(runScenario("ask-first", read("ask_first")));
await Effect.runPromise(runScenario("renamed", read("repair")));
await Effect.runPromise(runScenario("nested-caller", read("ask_first"), true));
