// Prototype runner for the landing flow's reviewer.changes event and local answer delivery.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { Effect, Schema, Stream } from "effect";

import { Journal, Program, State } from "../../../src/index.ts";
import { compile, type Compiled } from "../compile.ts";
import { F } from "../declare.ts";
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
  id: Schema.String,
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
  seen: Schema.Array(Schema.String),
  head: Schema.NullOr(Schema.String),
  question: Schema.NullOr(Schema.String),
  status: Schema.String,
  refused: Schema.NullOr(Schema.String),
  sent: Schema.Array(Schema.Array(Send)),
});
const Current = State.make("state", {
  schema: Snapshot,
  defaultValue: (): typeof Snapshot.Type => ({
    used: 0,
    serial: 0,
    seen: [],
    head: null,
    question: null,
    status: "idle",
    refused: null,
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
const event = (id: string, head: string, notes: string): typeof Changes.Type => ({
  kind: "changes",
  from: "reviewer",
  id,
  head,
  notes,
});

const defaultReviews = [
  event("r1", "c11", "rename the flag"),
  event("r2", "c12", "keep empty lists valid"),
  event("r3", "c13", "retry after restart"),
  event("r4", "c14", "handle duplicate events"),
];

type Outcome = "auto" | "ask" | "stop" | "ended";

function runScenario(
  name: string,
  source: string,
  expected: ReadonlyArray<Outcome>,
  nested = false,
  registry = programs,
  reviews = defaultReviews,
) {
  const land = load(compile("land", source, registry, landArgs));
  const top = nested
    ? load(compile("caller", read("check_after_land"), { ...programs, land: land.visible }))
    : land;
  const edge = land.data.edges.find((one) => one.from === "reviewer" && one.event === "changes");
  assert(edge);
  const site = (fallback: boolean) => (nested ? "t7/" : "") + edge.id + (fallback ? ":then" : "");
  const questionAt = (fallback: boolean) => {
    const question = top.questions.find((one) => one.id === site(fallback));
    assert(question, `missing compiled question ${site(fallback)}`);
    return question;
  };
  const expectedSites = [
    edge.target._tag === "hole" ? site(false) : null,
    edge.cap?.exhausted._tag === "hole" ? site(true) : null,
  ].filter(Boolean);
  assert.deepEqual(
    top.questions.map((question) => question.id),
    expectedSites,
  );
  console.log(
    name,
    "review line",
    edge.text,
    "questions",
    JSON.stringify(top.questions.map(({ id, routes }) => ({ id, routes }))),
  );

  const flow = Program.make(name).pipe(
    Program.inputs(Message, function* (message) {
      const state = yield* Current;
      if (message.kind === "changes") {
        assert.equal(message.from, edge.from);
        if (state.status === "stopped" || state.status === "done" || state.question) return;
        // The journal input carries an event identity. Identical payloads on distinct events still count.
        if (state.seen.includes(message.id)) return;
        const refills = edge.cap?.per?.step === message.from && edge.cap.per.event === edge.event;
        const used = refills ? 0 : state.used;
        const fallback = edge.cap !== null && used >= edge.cap.max;
        const target = fallback ? edge.cap!.exhausted : edge.target;
        const next = {
          ...state,
          used: edge.cap && !fallback ? used + 1 : used,
          seen: [...state.seen, message.id],
          head: message.head,
          refused: null,
        };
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
            ...next,
            status: "auto fix sent",
            sent: [...state.sent, [command]],
          });
          return;
        }
        if (target._tag === "end") {
          yield* Current.set({ ...next, status: target.ending });
          return;
        }
        assert.equal(target._tag, "hole");
        const question = questionAt(fallback);
        assert.deepEqual(question.target, { to: target.to, input: target.input });
        const serial = state.serial + 1;
        yield* Current.set({
          ...next,
          serial,
          question: question.id + "/" + serial,
          status: "waiting",
        });
        return;
      }
      if (message.id !== state.question) {
        yield* Current.set({ ...state, refused: "stale or duplicate answer" });
        return;
      }
      const question = top.questions.find((one) => message.id === one.id + "/" + state.serial);
      assert(question);
      const route = question.routes.find((one) => one.name === message.action);
      if (
        !route ||
        Object.keys(message.fields).length !== Object.keys(route.fields).length ||
        !Object.entries(route.fields).every(
          ([field, kind]) => kind.kind === "text" && typeof message.fields[field] === "string",
        )
      ) {
        yield* Current.set({ ...state, refused: "action or fields" });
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
        refused: null,
        status: "answer fix sent",
        sent: [...state.sent, deliveries],
      });
    }),
    Program.outputs(Snapshot, function* () {
      return yield* Current;
    }),
  );
  const reply = (
    id: string,
    action: string,
    fields: (typeof Reply.Type)["fields"],
  ): typeof Reply.Type => ({
    kind: "reply",
    id,
    action,
    fields,
  });
  const run = (messages: ReadonlyArray<typeof Message.Type>) =>
    Stream.fromIterable(messages).pipe(flow(), Stream.runCollect);
  const trace = (label: string, snapshot: typeof Snapshot.Type) =>
    console.log(
      label,
      JSON.stringify({
        head: snapshot.head,
        status: snapshot.status,
        used: snapshot.used,
        question: snapshot.question,
        refused: snapshot.refused,
        sent: snapshot.sent.length,
        last: snapshot.sent.at(-1),
      }),
    );
  return Effect.gen(function* () {
    const observed: Outcome[] = [];
    const wanted: string[] = [];
    let previous: string | null = null;
    let last: typeof Snapshot.Type | undefined;
    for (const [i, review] of reviews.entries()) {
      let [snapshot] = yield* run([review]);
      assert(snapshot);
      trace(`review ${i + 1} ${review.id} ${review.head}`, snapshot);
      const expectedOutcome = expected[i];
      if (expectedOutcome === "ended") {
        assert(last);
        assert.deepEqual(snapshot, last);
        observed.push("ended");
        continue;
      }
      assert.equal(snapshot.head, review.head);
      assert.deepEqual(
        snapshot.seen,
        reviews.slice(0, i + 1).map((entry) => entry.id),
      );
      assert.equal(snapshot.used, edge.cap ? Math.min(i + 1, edge.cap.max) : 0);
      const before = snapshot.sent.length;
      const [replayed] = yield* run([review]);
      assert.deepEqual(replayed, snapshot);
      if (expectedOutcome === "auto") {
        assert.equal(snapshot.status, "auto fix sent");
        assert.equal(snapshot.question, null);
        assert.equal(before, wanted.length + 1);
        wanted.push(review.notes);
        observed.push("auto");
      } else if (expectedOutcome === "stop") {
        assert.equal(snapshot.status, "stopped");
        assert.equal(snapshot.question, null);
        assert.equal(before, wanted.length);
        observed.push("stop");
      } else {
        assert.equal(snapshot.status, "waiting");
        assert.equal(before, wanted.length);
        const question = questionAt(edge.cap !== null && i >= edge.cap.max);
        const id = question.id + "/" + snapshot.serial;
        assert.equal(snapshot.question, id);
        const action = question.routes[0]!.name;
        const field = Object.keys(question.routes[0]!.fields)[0]!;
        const otherInput = top.data.inputs.find(
          (input) => input.to === question.target.to && input.input !== question.target.input,
        );
        if (otherInput) {
          assert(top.visible.inputs[otherInput.name]);
          assert.equal(top.visible.inputs[otherInput.name]?.[field]?.kind, "text");
        }
        const wrongAction = otherInput?.name ?? (action === "fix" ? "repair" : "fix");
        const bad = [
          reply(id, wrongAction, { [field]: "wrong action" }),
          reply(id, action, { [field]: 42 }),
        ];
        if (previous) bad.push(reply(previous, action, { [field]: "old review answer" }));
        if (question.id.endsWith(":then") && expectedSites.includes(site(false))) {
          bad.push(
            reply(site(false) + "/" + snapshot.serial, action, {
              [field]: "other branch at same serial",
            }),
          );
        }
        console.log("reopening flow on the same journal");
        const refused = yield* run(bad);
        for (const [attempt, rejected] of refused.entries()) {
          assert.equal(rejected.question, id);
          assert.equal(rejected.status, "waiting");
          assert.equal(rejected.used, snapshot.used);
          assert.deepEqual(rejected.sent, snapshot.sent);
          assert.equal(
            rejected.refused,
            attempt < 2 ? "action or fields" : "stale or duplicate answer",
          );
          trace(`refused ${bad[attempt]?.id} ${bad[attempt]?.action}`, rejected);
        }
        const notes = `human ${review.head}: ${review.notes}`;
        const [answered, duplicate, replay] = yield* run([
          reply(id, action, { [field]: notes }),
          reply(id, action, { [field]: "duplicate answer" }),
          review,
        ]);
        assert(answered && duplicate && replay);
        assert.equal(answered.question, null);
        assert.equal(answered.status, "answer fix sent");
        assert.equal(answered.used, snapshot.used);
        assert.equal(answered.sent.length, before + 1);
        assert.deepEqual(duplicate.sent, answered.sent);
        assert.equal(duplicate.used, answered.used);
        assert.deepEqual(replay, duplicate);
        trace("answered", answered);
        trace("duplicate refused", duplicate);
        trace(`event replay ${review.id} ignored`, replay);
        if (nested)
          assert.deepEqual(
            answered.sent.at(-1)?.map((hop) => hop.to + "." + hop.input),
            ["t7.fix", "builder.fix"],
          );
        previous = id;
        wanted.push(notes);
        observed.push("ask");
        snapshot = replay;
        if (i > 0) {
          const [oldEvent] = yield* run([reviews[i - 1]!]);
          assert.deepEqual(oldEvent, replay);
          trace(`earlier event replay ${reviews[i - 1]!.id} ignored`, oldEvent!);
        }
      }
      last = snapshot;
    }
    assert(last);
    const received = yield* Stream.fromIterable(
      last.sent.map((delivery) => {
        const command = delivery.at(-1)!;
        assert.equal(command.to, "builder");
        return Schema.decodeUnknownSync(Fix)(command);
      }),
    ).pipe(builder(), Stream.runCollect);
    assert.deepEqual(received.at(-1), wanted);
    assert.deepEqual(observed, expected);
    console.log("local builder received", JSON.stringify(received.at(-1)));
    console.log("PASS", name, JSON.stringify(observed));
    return { observed, received: received.at(-1) };
  }).pipe(Effect.provide(Journal.layerMemory));
}
const autoThenAsk = ["auto", "auto", "ask", "ask"] as const;
const askAll = ["ask", "ask", "ask", "ask"] as const;
const guide = await Effect.runPromise(runScenario("guide", read("land"), autoThenAsk));
const explicit = await Effect.runPromise(
  runScenario("explicit-after", read("explicit_after"), autoThenAsk),
);
assert.deepEqual(guide, explicit);
const direct = await Effect.runPromise(runScenario("ask-first", read("ask_first"), askAll));
const combined = await Effect.runPromise(runScenario("ask-twice", read("ask_twice"), askAll));
assert.deepEqual(direct, combined);
// Identical event payloads still count when event identities differ.
const repeatedPayload = [
  event("r1", "c11", "rename the flag"),
  event("r2", "c12", "keep empty lists valid"),
  event("r3", "c12", "keep empty lists valid"),
  event("r4", "c14", "handle duplicate events"),
];
await Effect.runPromise(
  runScenario(
    "ask-twice-identical-payload",
    read("ask_twice"),
    askAll,
    false,
    programs,
    repeatedPayload,
  ),
);
await Effect.runPromise(runScenario("ask-stop", read("ask_stop"), ["ask", "ask", "stop", "ended"]));
await Effect.runPromise(runScenario("renamed", read("repair"), askAll));
await Effect.runPromise(runScenario("nested-caller", read("ask_first"), askAll, true));
// Both public actions reach the same step with the same field shape, but only fix answers the question.
const sameStepSource = `from /packs/fabrika use build, review
args --ticket build.ticket
     --builder build.by
     --reviewer review.by
inputs fix builder.fix
inputs save builder.memo
build --ticket $ticket --by $builder as builder
review --by $reviewer as reviewer
@builder: pushed -> @reviewer.check
@builder: stuck -> stopped!
@reviewer: changes -> ? -> @builder.fix
@reviewer: approved -> done!
@reviewer: stuck -> stopped!
`;
const withMemo = {
  ...programs,
  build: {
    ...programs.build!,
    inputs: {
      ...programs.build!.inputs,
      memo: { notes: F.text },
    },
  },
};
await Effect.runPromise(
  runScenario("same-step-wrong-action", sameStepSource, askAll, false, withMemo),
);
console.log("PASS identical visible behavior for guide/explicit-after and ask-first/ask-twice");
