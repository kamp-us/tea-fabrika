// Can a native step ignore the actor supplied for changes? These tests describe today's memory runner.
// The listeners, child binding and already-addressed input are fixtures. No parser, project, sender
// check, access policy or external service runs. The processes, journal, supervision and sends are real.
import { expect, it } from "@effect/vitest";
import { Journal, Process, Program } from "@kalfa/program";
import { SupervisorMemory } from "@kalfa/program/memory";
import { Deferred, Effect, Layer, Queue, Schedule, Schema } from "effect";

const memory = Layer.mergeAll(Process.layerMemory(), Journal.layerMemory, SupervisorMemory.layer);
const sandbox = Process.Name.make("sandbox");
const github = Process.Name.make("github");
const trial = Process.Name.make("trial");
const normal = Process.Name.make("normal");
const t7 = Process.Name.make("t7");
const Watch = Schema.TaggedStruct("watch", { request: Schema.Int });
const Fix = Schema.TaggedStruct("fix", {});
const Reply = Schema.TaggedStruct("reply", { request: Schema.Int });
const request = Watch.make({ request: 41 });

type Name = typeof Process.Name.Type;

// Each collector identifies itself. A message cannot say which process received it.
const collect = Effect.fnUntraced(function* (name: Name, start: string = name) {
  const real = yield* Process;
  const messages: Array<unknown> = [];
  const listener = Program.make("listener").pipe(
    Program.inputs(Schema.Union([Watch, Fix, Reply]), function* (message) {
      const step = yield* Program.Step;
      messages.push({ message, metadata: step.metadata });
    }),
  );
  const answer = yield* real.startChild({ name, program: listener }, { id: start });
  if (answer._tag !== "started") return yield* Effect.die(new Error(`failed to start ${start}`));
  // End the mailbox after all offers and wait for the receiver to finish before counting.
  const drain = real.terminateChild(name, { id: `end-${start}` }).pipe(Effect.as(messages));
  return { pid: answer.pid, drain };
});

// Trace both paths at the service. An optional cut loses the first answer after the real send.
const trace = Effect.fnUntraced(function* (cutBeforeSave = false) {
  const real = yield* Process;
  const calls: Array<{
    to: Name;
    message: unknown;
    caller: { name: string; pid: string } | undefined;
    id: string;
  }> = [];
  const service = Process.of({
    ...real,
    send: (to, message, call) =>
      Effect.suspend(() => {
        calls.push({ to, message, caller: call.caller, id: call.id });
        const sent = real.send(to, message, call);
        return cutBeforeSave && calls.length === 1
          ? Effect.andThen(sent, Effect.die(new Error("cut before save")))
          : sent;
      }),
  });
  return { real, service, calls };
});

it.effect("a supplied argument guides a cooperative step but neither send API enforces it", () =>
  Effect.gen(function* () {
    const { real, service, calls } = yield* trace();
    const local = yield* collect(sandbox);
    const project = yield* collect(github);
    const ticket = yield* collect(t7);
    const done = yield* Queue.unbounded<void>();
    const Bound = Schema.TaggedStruct("bound", { request: Schema.Int });
    const ByName = Schema.TaggedStruct("by_name", {});
    const Plain = Schema.TaggedStruct("plain", {});
    const Addressed = Schema.TaggedStruct("addressed", {
      to: Process.Name,
      input: Schema.Union([Fix, Watch]),
    });
    const watch = Program.make("watch_request", {
      args: Schema.Struct({ changes: Process.Name }),
    }).pipe(
      Program.inputs(
        Schema.Union([Bound, ByName, Plain, Addressed]),
        function* (command, { args }) {
          switch (command._tag) {
            case "bound":
              yield* Process.send(args.changes, Watch.make({ request: command.request }));
              break;
            case "by_name":
              yield* Process.send(github, request);
              break;
            case "plain":
              yield* (yield* Process).send(github, request, { id: "plain-send" });
              break;
            case "addressed":
              yield* Process.send(command.to, command.input);
              break;
          }
          yield* Queue.offer(done, undefined);
        },
      ),
    );
    for (const [name, changes] of [
      [trial, sandbox],
      [normal, github],
    ] as const) {
      const answer = yield* real
        .startChild({ name, program: watch, args: { changes } }, { id: name })
        .pipe(Effect.provideService(Process, service));
      expect(answer._tag).toBe("started");
    }
    const commands = [
      [trial, Bound.make({ request: 41 })],
      [normal, Bound.make({ request: 42 })],
      [trial, ByName.make({})],
      [trial, Plain.make({})],
      [trial, Addressed.make({ to: t7, input: Fix.make({}) })],
      [trial, Addressed.make({ to: github, input: request })],
    ] as const;
    for (const [index, [to, input]] of commands.entries()) {
      yield* real.send(to, input, { id: `step-${index}` });
      yield* Queue.take(done);
    }

    expect(calls.map(({ caller, to }) => [caller?.name, to])).toEqual([
      [trial, sandbox],
      [normal, github],
      [trial, github],
      [undefined, github],
      [trial, t7],
      [trial, github],
    ]);
    expect(calls[3]?.id).toBe("plain-send");
    expect(new Set(calls.map(({ id }) => id)).size).toBe(commands.length);
    // The hard-coded and caller-selected sends have the same caller, target and input.
    // A different tool id distinguishes the sends, without saying how the target was chosen.
    expect(calls[2]?.caller).toEqual(calls[5]?.caller);
    expect(calls[2]?.message).toEqual(calls[5]?.message);
    expect(yield* local.drain).toEqual([{ message: request, metadata: {} }]);
    expect(yield* ticket.drain).toEqual([{ message: Fix.make({}), metadata: {} }]);
    expect(yield* project.drain).toEqual(
      [42, 41, 41, 41].map((n) => ({ message: Watch.make({ request: n }), metadata: {} })),
    );
  }).pipe(Effect.provide(memory)),
);

it.effect("a reply sent by name after a wait reaches the replacement under that name", () =>
  Effect.gen(function* () {
    const real = yield* Process;
    const first = yield* collect(trial);
    const waiting = yield* Deferred.make<typeof Process.Where.Type>();
    const release = yield* Deferred.make<void>();
    const sent = yield* Deferred.make<void>();
    const Ask = Schema.TaggedStruct("ask", { replyTo: Process.Name, request: Schema.Int });
    const listener = Program.make("delayed").pipe(
      Program.inputs(Ask, function* ({ request, replyTo }) {
        const found = yield* Process.whereis(replyTo);
        if (found._tag === "None") return yield* Effect.die(new Error("no first recipient"));
        yield* Deferred.succeed(waiting, found.value);
        yield* Deferred.await(release);
        yield* Process.send(replyTo, Reply.make({ request }));
        yield* Deferred.succeed(sent, undefined);
      }),
    );
    yield* real.startChild({ name: sandbox, program: listener }, { id: sandbox });
    yield* real.send(sandbox, Ask.make({ request: 41, replyTo: trial }), { id: "ask" });
    expect((yield* Deferred.await(waiting)).pid).toBe(first.pid);
    expect(yield* first.drain).toEqual([]);
    const second = yield* collect(trial, "replacement");
    expect(second.pid).not.toBe(first.pid);
    yield* Deferred.succeed(release, undefined);
    yield* Deferred.await(sent);
    expect(yield* second.drain).toEqual([{ message: Reply.make({ request: 41 }), metadata: {} }]);
  }).pipe(Effect.provide(memory)),
);

for (const cut of ["before", "after"] as const) {
  it.effect(
    `a restart ${cut} saving the send result accepts a changed destination without delivery`,
    () =>
      Effect.gen(function* () {
        const { real, service, calls } = yield* trace(cut === "before");
        const local = yield* collect(sandbox);
        const project = yield* collect(github);
        const replayed = yield* Deferred.make<void>();
        const attempts: Array<{ delivery: string; to: Name }> = [];
        const watch = Program.make("watch_request").pipe(
          Program.inputs(Watch, function* (message) {
            const delivery = (yield* Program.Step).id;
            // Deliberately change the second attempt to test what a saved answer compares.
            const to = attempts.length === 0 ? sandbox : github;
            attempts.push({ delivery, to });
            yield* Process.send(to, message);
            if (attempts.length === 1) return yield* Effect.die(new Error("cut after saved send"));
            yield* Deferred.succeed(replayed, undefined);
          }),
          Program.supervise({ restart: Schedule.recurs(1) }),
        );
        yield* real
          .startChild({ name: trial, program: watch }, { id: trial })
          .pipe(Effect.provideService(Process, service));
        yield* real.send(trial, request, { id: "ask" });
        yield* Deferred.await(replayed);
        const records = yield* (yield* SupervisorMemory).records;
        expect(records.map((entry) => entry._tag)).toEqual(["restart"]);
        expect(attempts.map(({ to }) => to)).toEqual([sandbox, github]);
        expect(attempts[0]?.delivery).toBe(attempts[1]?.delivery);
        if (cut === "before") {
          expect(calls.map(({ to }) => to)).toEqual([sandbox, github]);
          expect(calls[0]?.id).toBe(calls[1]?.id);
          expect(calls[0]?.caller?.pid).not.toBe(calls[1]?.caller?.pid);
        } else {
          expect(calls.map(({ to }) => to)).toEqual([sandbox]);
        }
        expect(yield* local.drain).toEqual([{ message: request, metadata: {} }]);
        expect(yield* project.drain).toEqual([]);
      }).pipe(Effect.provide(memory)),
  );
}

it.effect("an app call without a caller reuses the first answer for its id before lookup", () =>
  Effect.gen(function* () {
    const real = yield* Process;
    const local = yield* collect(sandbox);
    const project = yield* collect(github);
    yield* real.send(sandbox, request, { id: "one" });
    yield* real.send(github, Watch.make({ request: 42 }), { id: "one" });
    yield* real.send(github, request, { id: "two" });
    const missing = yield* Effect.flip(real.send(t7, Fix.make({}), { id: "missing" }));
    expect(missing).toMatchObject({ _tag: "NoProcess", process: t7 });
    const ticket = yield* collect(t7);
    const repeat = yield* Effect.flip(real.send(t7, Fix.make({}), { id: "missing" }));
    expect(repeat).toMatchObject({ _tag: "NoProcess", process: t7 });
    yield* real.send(t7, Fix.make({}), { id: "fresh" });
    expect(yield* local.drain).toEqual([{ message: request, metadata: {} }]);
    expect(yield* project.drain).toEqual([{ message: request, metadata: {} }]);
    expect(yield* ticket.drain).toEqual([{ message: Fix.make({}), metadata: {} }]);
  }).pipe(Effect.provide(memory)),
);
