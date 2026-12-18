import assert from "node:assert/strict";

import { Cause, Effect, Layer, Option, Schedule, Schema } from "effect";

import { Journal, Process, Program, State } from "../../../../src/index.ts";
import { SupervisorMemory } from "../../../../src/SupervisorMemory.ts";

const name = Process.Name.make;
const tracker = name("tracker");
const parent = name("flow");
const lookup = name("flow/lookup");
const observer = name("observer");
const Read = Schema.TaggedStruct("read", { ticket: Schema.Int, request: Schema.String });
const Reply = Schema.TaggedStruct("reply", {
  ticket: Schema.Int,
  request: Schema.String,
  title: Schema.String,
});
const Finished = Schema.TaggedStruct("finished", { request: Schema.String, title: Schema.String });
const Begin = Schema.TaggedStruct("begin", {});
const Release = Schema.TaggedStruct("release", {});
const Barrier = Schema.TaggedStruct("barrier", {});
const Saved = State.make("saved", { schema: Schema.Option(Finished), defaultValue: Option.none });
const Request = State.make("request", { schema: Schema.Option(Read), defaultValue: Option.none });
const Routed = State.make("routed", { schema: Schema.Boolean, defaultValue: () => false });

const spoof = process.argv.includes("--spoof");
let reads = 0;
let childCommits = 0;
let parentAttempts = 0;
let replay = false;
let childBarriers = 0;
let childDuplicates = 0;
let childRejected = 0;
const seen: Array<typeof Finished.Type> = [];
const shown: Array<typeof Finished.Type> = [];
const downs: Array<typeof Process.Down.Type> = [];

const initProbe = Program.make("init-probe").pipe(
  Program.init(() =>
    Process.send(tracker, Read.make({ ticket: 7, request: "init" })).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => console.log(Cause.prettyErrors(cause)[0]?.message)),
      ),
    ),
  ),
);

const trackerProgram = Program.make("tracker").pipe(
  Program.inputs(Schema.Union([Read, Release]), function* (message) {
    if (message._tag === "read") {
      reads += 1;
      yield* Request.set(Option.some(message));
      return;
    }
    const request = Option.getOrThrow(yield* Request);
    const reply = Reply.make({
      ticket: request.ticket,
      request: request.request,
      title: "Help text",
    });
    yield* Process.send(lookup, reply);
    yield* Process.send(lookup, reply);
    yield* Process.send(lookup, Barrier.make({}));
    yield* Process.send(lookup, reply);
  }),
);

const callProgram = Program.make("read-once", {
  args: Schema.Struct({ ticket: Schema.Int, request: Schema.String }),
}).pipe(
  Program.inputs(Schema.Union([Begin, Reply, Barrier]), function* (message, { args }) {
    if (message._tag === "begin") {
      yield* Process.send(tracker, Read.make(args));
      return;
    }
    if (message._tag === "barrier") {
      childBarriers++;
      if (!spoof && childBarriers === 1)
        return yield* Effect.die(
          new Error("child crashes after the previous reply turn committed"),
        );
      return;
    }
    if (message.ticket !== args.ticket || message.request !== args.request) {
      childRejected++;
      return;
    }
    if (Option.isSome(yield* Saved)) {
      childDuplicates++;
      return;
    }
    const outcome = Finished.make({ request: args.request, title: message.title });
    yield* Saved.set(Option.some(outcome));
    yield* Process.send(parent, outcome);
    childCommits++;
  }),
  Program.outputs(Schema.Option(Finished), function* () {
    const saved = yield* Saved;
    if (Option.isSome(saved)) shown.push(saved.value);
    return saved;
  }),
  Program.supervise({ restart: Schedule.max([Schedule.spaced("10 millis"), Schedule.recurs(1)]) }),
);

const observerProgram = Program.make("observer").pipe(
  Program.inputs(Finished, (message) =>
    Effect.sync(() => {
      seen.push(message);
    }),
  ),
);

const parentProgram = Program.make("flow").pipe(
  Program.inputs(Schema.Union([Begin, Finished, Process.Down]), function* (message) {
    if (message._tag === "begin") {
      const answer = yield* Process.startChild({
        name: lookup,
        program: callProgram,
        args: { ticket: 7, request: "lookup-1" },
      });
      assert.equal(answer._tag, "started");
      yield* Process.monitor(lookup);
      yield* Process.send(lookup, Begin.make({}));
      return;
    }
    if (message._tag === "down") {
      downs.push(message);
      return;
    }
    parentAttempts++;
    if (yield* Routed) return;
    yield* Routed.set(true);
    yield* Process.send(observer, message);
    if (!replay) {
      replay = true;
      return yield* Effect.die(
        new Error("parent crashes after sending, before committing its turn"),
      );
    }
    if (!spoof) {
      yield* until(() => childDuplicates === 2);
      yield* Process.monitor(lookup);
    }
    // Parent has to end its child. There is no public normal self-finish API.
    yield* Process.terminateChild(lookup);
  }),
  Program.supervise({ restart: Schedule.max([Schedule.spaced("100 millis"), Schedule.recurs(1)]) }),
);

const until = (predicate: () => boolean) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (predicate()) return;
      yield* Effect.sleep("10 millis");
    }
    assert.fail(
      JSON.stringify({
        reads,
        childCommits,
        childRejected,
        childBarriers,
        parentAttempts,
        seen,
        shown,
        downs,
      }),
    );
  });

const app = Effect.gen(function* () {
  const process = yield* Process;
  yield* process.startChild({ name: tracker, program: trackerProgram }, { id: "tracker" });
  const init = yield* process.startChild(
    { name: name("init-probe"), program: initProbe },
    { id: "init-probe" },
  );
  assert.equal(init._tag, "not_started");
  assert.equal(reads, 0);
  yield* process.startChild({ name: observer, program: observerProgram }, { id: "observer" });
  const first = yield* process.startChild({ name: parent, program: parentProgram }, { id: "flow" });
  assert.equal(first._tag, "started");
  yield* process.send(parent, Begin.make({}), { id: "begin" });
  yield* until(() => reads === 1);
  const child = yield* process.whereis(lookup);
  assert.ok(Option.isSome(child));
  yield* process.send(lookup, Reply.make({ ticket: 7, request: "wrong", title: "wrong" }), {
    id: "wrong",
  });
  yield* until(() => childRejected === 1);
  if (spoof) {
    yield* process.send(
      lookup,
      Reply.make({ ticket: 7, request: "lookup-1", title: "injected by app" }),
      { id: "synthetic-unknown-sender" },
    );
  } else {
    yield* process.send(tracker, Release.make({}), { id: "release" });
    yield* until(() => childBarriers === 2);
  }
  yield* until(() => downs.length === (spoof ? 1 : 2) && seen.length === 1);
  const next = yield* process.whereis(parent);
  assert.ok(Option.isSome(next));
  assert.notEqual(next.value.pid, first.pid);
  assert.equal(reads, 1);
  assert.equal(childCommits, 1);
  assert.equal(parentAttempts, 2);
  assert.deepEqual(seen, [
    Finished.make({ request: "lookup-1", title: spoof ? "injected by app" : "Help text" }),
  ]);
  if (!spoof) {
    assert.equal(childDuplicates, 2);
    assert.equal(downs[0]?.reason._tag, "defect");
    const [oldLife, newLife] = downs;
    assert.ok(oldLife && "pid" in oldLife && newLife && "pid" in newLife);
    assert.notEqual(oldLife.pid, newLife.pid);
  }
  assert.equal(shown.length, spoof ? 1 : 4);
  assert.ok(shown.every((output) => output.title === seen[0]?.title));
  assert.equal(downs.at(-1)?.reason._tag, "shutdown");
  assert.ok(Option.isNone(yield* process.whereis(lookup)));
  const late = yield* Effect.exit(
    process.send(lookup, Reply.make({ ticket: 7, request: "lookup-1", title: "late" }), {
      id: "late",
    }),
  );
  assert.equal(late._tag, "Failure");
  console.log(
    JSON.stringify(
      {
        spoof,
        reads,
        childCommits,
        childRejected,
        childBarriers,
        childDuplicates,
        parentAttempts,
        seen,
        shown,
        downs,
        changedPid: true,
        late: late._tag,
      },
      null,
      2,
    ),
  );
  yield* process.terminateChild(parent, { id: "stop-parent" });
  yield* process.terminateChild(observer, { id: "stop-observer" });
  yield* process.terminateChild(tracker, { id: "stop-tracker" });
}).pipe(
  Effect.scoped,
  Effect.provide(
    Layer.mergeAll(Process.layerMemory(), Journal.layerMemory, SupervisorMemory.layer),
  ),
);

await Effect.runPromise(app);
