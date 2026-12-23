import { expect, it } from "@effect/vitest";
import type { Sender } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Deferred, Effect, Exit, Option, Schedule, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { job, line, released } from "./Confirmation.test-support.ts";
import { signals } from "./Control.test-support.ts";
import { guardFor } from "./Execution.ts";
import { delivery } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const names = {
  worker: nameOf("worker"),
  target: nameOf("target"),
  peer: nameOf("peer"),
  secret: nameOf("secret"),
  kid: nameOf("kid"),
};
type Draw = Parameters<typeof lab>[0];
type To = Parameters<Effect.Success<ReturnType<typeof lab>>["send"]>[0];
type Chain = Array.NonEmptyReadonlyArray<Sender>;
const caller = { name: "root", pid: Process.Pid.make("root") };
const Ask = Schema.Literals(["monitor", "link", "unlink", "probe"]);

const Handoff = Schema.Struct({
  job: Schema.Struct({ name: Schema.String }),
  tool: Schema.String,
  source: Program.Metadata,
});

/** One process that watches another and does every guarded act in the step that handles its end. */
const setup = Effect.fnUntraced(function* (draw: Draw) {
  const seen: string[] = [];
  const steps: Program.Metadata[] = [];
  const state = {
    gate: yield* Deferred.make<void>(),
    pid: Process.Pid.make("none"),
    /** Try this one act and say whether it was refused, instead of dying of it. A refused act refuses its whole step, so each needs its own. */
    trying: undefined as "send" | "start" | "set" | undefined,
  };
  const plain = Program.make("plain").pipe(Program.inputs(Schema.String, () => Effect.void));
  const target = Program.supervise(
    Program.make("target").pipe(
      Program.inputs(Schema.Literals(["finish", "die", "link"]), function* (ask) {
        if (ask === "link") {
          const answer = yield* Process.link(names.worker);
          seen.push("target " + answer._tag);
        } else if (ask === "finish") yield* Process.finish;
        else return yield* Effect.die(new Error("a defect of the target"));
      }),
    ),
    { restart: Schedule.recurs(0) },
  );
  const worker = Program.make("worker").pipe(
    Program.inputs(
      Schema.Union([Ask, Process.Down, Process.Exit, Process.Timeout]),
      function* (message) {
        if (message === "probe") {
          seen.push("probe");
          return;
        }
        if (typeof message === "string") {
          if (message === "monitor") yield* Process.monitor(names.target);
          else if (message === "link") {
            const answer = yield* Process.link(names.target);
            if (answer._tag === "linked") state.pid = answer.pid;
          } else yield* Process.unlink(state.pid);
          seen.push(message);
          yield* Deferred.await(state.gate);
          return;
        }
        if (message._tag === "timeout") {
          yield* Process.send(names.peer, "timeout");
          seen.push("timeout");
          return;
        }
        steps.push((yield* Program.Step).metadata);
        if (state.trying) {
          const refused = <A, E, R>(one: Effect.Effect<A, E, R>) =>
            Effect.map(Effect.exit(one), Exit.isFailure);
          const kept = {
            send: refused(Process.send(names.peer, "end")),
            start: refused(Process.startChild({ program: plain, name: names.kid, room: "public" })),
            set: refused(Process.startTimer(5)),
          };
          const { trying } = state;
          const out =
            trying === "send"
              ? yield* kept.send
              : trying === "start"
                ? yield* kept.start
                : yield* kept.set;
          seen.push(trying + " " + (out ? "refused" : "done"));
          return;
        }
        const secret = yield* Effect.exit(Process.send(names.secret, "secret"));
        yield* Process.send(names.peer, "end");
        yield* Process.startChild({ program: plain, name: names.kid, room: "public" });
        yield* Process.startTimer(5);
        seen.push("end " + (Exit.isFailure(secret) ? "kept out" : "let in"));
      },
    ),
  );
  const f = yield* lab(draw, [worker, target, plain]);
  yield* f.add("public", "own", "own", "own");
  yield* f.setup("own");
  const host = yield* f.connect([f.host]);
  const started = Effect.fnUntraced(function* (registry: Effect.Success<typeof host.open>) {
    yield* f.start(registry, names.secret, plain, "own");
    yield* f.start(registry, names.peer, plain);
    const to = yield* f.start(registry, names.worker, worker);
    return { to, target: f.start(registry, names.target, target) };
  });
  const saw = (label: string, times = 1) =>
    until(Effect.sync(() => seen.filter((one) => one === label).length >= times));
  const rows = (stream: string) => read(f.ledger, stream);
  /** The end is saved for the worker, which has not handled it yet. */
  const told = until(
    Effect.map(rows("inbox/" + names.worker), (all) =>
      all.some((e) => /^(?:down|exit):/u.test(e.type)),
    ),
  );
  const admitted = Effect.map(rows("os/handoffs"), (all) =>
    all.flatMap(({ body }) => {
      const { job, tool, source } = Schema.decodeUnknownSync(Handoff)(body);
      return job.name === names.worker ? [{ tool, identity: source["identity"] }] : [];
    }),
  );
  /** Everything the step for the end did went by this chain, and nothing else did. */
  const actedFor = Effect.fnUntraced(function* (chain: Chain, before: number) {
    const identity = { _tag: "stamped", senders: chain };
    yield* until(Effect.sync(() => seen.some((one) => one.startsWith("end"))));
    yield* TestClock.adjust(10);
    yield* saw("timeout");
    expect(seen.filter((one) => one.startsWith("end"))).toEqual(["end kept out"]);
    expect(steps.map((metadata) => metadata["identity"])).toEqual([identity]);
    expect(yield* rows("inbox/" + names.secret)).toEqual([]);
    const mail = yield* rows("inbox/" + names.peer);
    expect(mail.map((e) => e.metadata["identity"])).toEqual([identity, identity]);
    const [kid] = yield* rows(ProcessLedger.streamOf(names.kid));
    expect(kid?.metadata["initiator"]).toMatchObject({ identity });
    const acts = ["send", "send", "startChild", "startTimer", "send"];
    expect((yield* admitted).slice(before)).toEqual(
      acts.map((act) => ({ tool: "program." + act, identity })),
    );
  });
  /** No step ran for the end, and the worker went on to its next message. */
  const actedForNobody = Effect.fnUntraced(function* (to: To, before: number) {
    yield* host.send(to, "probe", "probe");
    yield* saw("probe");
    yield* TestClock.adjust(10);
    expect(steps).toEqual([]);
    expect(seen.filter((one) => /^(?:end|timeout)/u.test(one))).toEqual([]);
    for (const name of [names.secret, names.peer]) expect(yield* rows("inbox/" + name)).toEqual([]);
    expect(yield* rows(ProcessLedger.streamOf(names.kid))).toEqual([]);
    expect(yield* admitted).toHaveLength(before);
  });
  /** A message the guest sent, as the inbox keeps it. */
  const asked = Effect.fnUntraced(function* (to: To) {
    yield* f.send(to, "asked", "probe");
    yield* saw("probe");
    seen.length = 0;
    const [mail] = yield* rows("inbox/" + names.worker);
    return mail!;
  });
  const open = Deferred.succeed(state.gate, undefined);
  return {
    ...f,
    steps,
    asked,
    host,
    started,
    saw,
    rows,
    told,
    admitted,
    actedFor,
    actedForNobody,
    open,
    seen,
    state,
  };
});
type Lab = Effect.Success<ReturnType<typeof setup>>;

/** Each way a process can watch, with each end it can hear of that way. */
const ends = [
  { by: "monitor", end: "missing" },
  { by: "monitor", end: "before" },
  { by: "monitor", end: "finish" },
  { by: "monitor", end: "stop" },
  { by: "monitor", end: "die" },
  { by: "link", end: "finish" },
  { by: "link", end: "stop" },
  { by: "link", end: "die" },
] as const;

/** The asker's process watches, the watched one ends, and the end waits in the inbox, over a reopen when `again`. */
const watched = Effect.fnUntraced(function* (
  f: Lab,
  { by, end }: (typeof ends)[number],
  chain: Chain,
  again: boolean,
  meanwhile: Effect.Effect<unknown, unknown> = Effect.void,
) {
  const asker = yield* f.connect(chain);
  const scope = yield* Scope.fork(yield* Effect.scope);
  const registry = yield* f.host.open.pipe(Scope.provide(scope));
  const { to, target } = yield* f.started(registry);
  const finish = Effect.fnUntraced(function* (it: To) {
    if (end === "stop")
      yield* registry.terminateChild(it.name, { id: "stop", root: f.root, caller });
    else yield* f.host.send(it, "end", end === "die" ? "die" : "finish");
    const facts = f.rows(ProcessLedger.streamOf(names.target));
    yield* until(Effect.map(facts, (all) => all.some((e) => e.type === "exited")));
  });
  const watch = Effect.andThen(asker.send(to, "watch", by), f.saw(by));
  if (end === "missing") yield* watch;
  else {
    const it = yield* target;
    yield* end === "before" ? Effect.andThen(finish(it), watch) : Effect.andThen(watch, finish(it));
  }
  yield* f.told;
  const before = (yield* f.admitted).length;
  if (again) yield* Scope.close(scope, Exit.void);
  yield* meanwhile;
  yield* f.open;
  if (again) yield* f.host.open;
  return { to, before };
});

for (const way of ends) {
  const label = `${way.by}, ${way.end}`;
  it.effect.prop(
    "W1 the step that handles a watched process's end acts for the one it began to watch for: " +
      label,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        const chain: Chain = draw.id % 2 ? [yield* f.summon] : [f.guest];
        const { before } = yield* watched(f, way, chain, draw.order);
        yield* f.actedFor(chain, before);
      }).pipe(Effect.scoped),
    depth,
  );

  it.effect.prop(
    "W2 the step runs for nobody once the one it began to watch for has no access: " + label,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        const { to, before } = yield* watched(f, way, [f.guest], draw.order, f.revoke);
        yield* f.actedForNobody(to, before);
      }).pipe(Effect.scoped),
    depth,
  );
}

it.effect.prop(
  "W2 a paused process handles the end after its resume, for the one it began to watch for",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.open;
      const { to, target } = yield* f.started(yield* f.host.open);
      const it = yield* target;
      const by = draw.order ? "monitor" : "link";
      yield* f.send(to, "watch", by);
      yield* f.saw(by);
      const before = (yield* f.admitted).length;
      expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
      yield* f.host.send(it, "end", "finish");
      yield* f.told;
      yield* quiet;
      expect(f.steps).toEqual([]);
      expect((yield* f.control(to, "resume"))._tag).toBe("accepted");
      yield* f.actedFor([f.guest], before);
    }).pipe(Effect.scoped),
  depth,
);

// Who asks for each move, in order. The guest is always the one the process began to watch for.
const pairs = [
  { moves: ["guest: link", "host: link"] },
  { moves: ["guest: back"] },
  { moves: ["guest: back", "host: back"] },
  { moves: ["guest: link", "host: back"] },
  { moves: ["host: back", "guest: link"] },
  { moves: ["host: link", "host: unlink", "guest: link"] },
];
it.effect.each(pairs)(
  "W3 vector: a linked pair acts for who linked it first, its own side before the other: $moves",
  ({ moves }) =>
    Effect.gen(function* () {
      const f = yield* setup({ id: 1, word: 1, order: false });
      yield* f.open;
      const registry = yield* f.host.open;
      const { to, target } = yield* f.started(registry);
      const it = yield* target;
      for (const [n, move] of moves.entries()) {
        const [who, what] = move.split(": ");
        const { send } = who === "guest" ? f : f.host;
        const before = f.seen.length;
        yield* what === "back" ? send(it, "move" + n, "link") : send(to, "move" + n, what!);
        yield* until(Effect.sync(() => f.seen.length > before));
      }
      const before = (yield* f.admitted).length;
      yield* f.host.send(it, "end", "finish");
      yield* f.actedFor([f.guest], before);
    }).pipe(Effect.scoped),
);

it.effect.prop(
  "W4 an end whose row names no asker the runner saved is handled for nobody",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.open;
      const registry = yield* f.host.open;
      const { to } = yield* f.started(registry);
      const { pid } = Option.getOrThrow(yield* registry.whereis(to.name));
      const inbox = "inbox/" + names.worker;
      const ref = Process.Ref.make(crypto.randomUUID());
      const body = { _tag: "down", process: names.target, ref, reason: { _tag: "noproc" } };
      const { metadata: initiator } = yield* f.asked(to);
      const signal = { _tag: "process", name: to.name, pid: "pid", id: to.id };
      const watch = (ledger: typeof f.runner, metadata: Program.Metadata) => {
        const key = EntryId.make(crypto.randomUUID());
        const operation = { _tag: "monitor", target: names.target, ref };
        return ledger
          .append(signals, key, { type: "monitor", body: operation, metadata })
          .pipe(Effect.as({ operation: key }));
      };
      const down = (ledger: typeof f.runner, metadata: Program.Metadata) =>
        ledger.append(inbox, EntryId.make(crypto.randomUUID()), {
          type: "down:" + to.id,
          body,
          metadata: { signal: { stream: signals, id: "source" }, ...metadata },
        });
      const { runner, client } = f.host;
      yield* down(runner, {});
      yield* down(runner, { operation: "missing" });
      yield* down(runner, { initiator });
      yield* down(runner, yield* watch(runner, { signal }));
      yield* down(runner, yield* watch(client, { signal, initiator }));
      // A person's own row may point at an operation the runner did save, but it stays that person's row.
      const other = { ...signal, id: id() };
      const saved = yield* watch(runner, { signal: other, initiator });
      yield* client.append(inbox, EntryId.make(crypto.randomUUID()), {
        type: "exit:" + pid,
        body: "monitor",
        metadata: { signal: { stream: signals, id: "source" }, ...saved },
      });
      yield* f.actedForNobody(to, 0);
      // The same proof under a row the runner wrote is handled, so only that was missing.
      yield* down(runner, saved);
      yield* until(Effect.sync(() => f.seen.includes("end kept out")));
      expect(f.steps.map((metadata) => metadata["identity"])).toEqual([initiator["identity"]]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W4 a signal's own row stands for nobody in any guarded act",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.open;
      const { to } = yield* f.started(yield* f.host.open);
      const { metadata } = yield* f.asked(to);
      const own = guardFor(f.runner, { project: f.project, place: f.computer }, f.root).forJob(
        to,
        Effect.void,
      );
      const ask = (given: Program.Metadata) => {
        const timer = { id: delivery("timer:" + id()), message: {}, metadata: given };
        const work = { id: timer.id, key: id(), tool: "quick", use: 1, params: {} };
        return Effect.all([own.retry(given), own.input(timer), own.handoff(work, given)]);
      };
      expect(yield* ask(metadata)).toEqual([true, true, true]);
      const signal = { stream: signals, id: "source" };
      expect(yield* ask({ ...metadata, signal })).toEqual([false, false, false]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W5 a stop that a program handles itself is handled for the one who asked for it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.open;
      const registry = yield* f.host.open;
      const { to } = yield* f.started(registry);
      const { pid } = Option.getOrThrow(yield* registry.whereis(to.name));
      // The project checks a stop with the approval of whoever connected last.
      const { stop } = yield* f.connect([f.guest]);
      expect((yield* stop({ ...to, pid }))._tag).toBe("accepted");
      yield* f.actedFor([f.guest], 0);
    }).pipe(Effect.scoped),
  depth,
);

/** The worker is busy with a step, and the guest asks for its stop: by the job's own question, or by its pid. */
const stopping = Effect.fnUntraced(function* (f: Lab, by: "job" | "pid", paused = false) {
  const registry = yield* f.host.open;
  const { to } = yield* f.started(registry);
  yield* f.host.send(to, "busy", "unlink");
  yield* f.saw("unlink");
  if (paused) expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
  // The project checks a stop with the approval of whoever connected last.
  const asker = yield* f.connect([f.guest]);
  if (by === "pid") {
    const { pid } = Option.getOrThrow(yield* registry.whereis(to.name));
    expect((yield* asker.stop({ ...to, pid }))._tag).toBe("accepted");
    yield* f.told;
  } else {
    const ask = job(to, "stop", id());
    expect((yield* asker.submit(line(ask), "prompt", ask))._tag).toBe("ending");
    const facts = f.rows(ProcessLedger.streamOf(to.name));
    yield* until(Effect.map(facts, (all) => all.some((e) => e.type === "closing")));
  }
  return to;
});

/** The process ended, once, for this reason. */
const endedOnce = Effect.fnUntraced(function* (f: Lab, reason: string) {
  const all = yield* released(f.ledger, names.worker);
  expect(all.filter((e) => e.type === "exited")).toMatchObject([
    { body: { reason: { _tag: reason } } },
  ]);
  for (const type of ["started", "released"])
    expect(all.filter((e) => e.type === type)).toHaveLength(1);
});

for (const act of ["send", "start", "set"] as const)
  it.effect.prop(
    "W7 a stopped job handles its stop for the one who asked, also when it is paused, and can send, start and set nothing: " +
      act,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        f.state.trying = act;
        yield* stopping(f, "job", draw.order);
        yield* f.open;
        yield* endedOnce(f, "shutdown");
        expect(f.steps.map((metadata) => metadata["identity"])).toEqual([
          { _tag: "stamped", senders: [f.guest] },
        ]);
        expect(f.seen).toEqual(["unlink", act + " refused"]);
        expect(yield* f.rows("inbox/" + names.peer)).toEqual([]);
        expect(yield* f.rows(ProcessLedger.streamOf(names.kid))).toEqual([]);
        expect(yield* f.admitted).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

for (const paused of [false, true])
  it.effect.prop(
    "W7 a stopped job whose asker has no access any more handles nothing and still ends once" +
      (paused ? ", paused when the access goes" : ""),
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        yield* stopping(f, "job", paused);
        yield* f.revoke;
        yield* f.open;
        yield* endedOnce(f, "shutdown");
        expect(f.steps).toEqual([]);
        expect(f.seen).toEqual(["unlink"]);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "W7 a kill ends a process once after it handled no stop, since the asker of that stop had no access any more",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const to = yield* stopping(f, "pid");
      yield* f.revoke;
      yield* f.open;
      yield* f.actedForNobody(to, 0);
      const ask = job(to, "kill", id());
      expect((yield* f.host.submit(line(ask), "prompt", ask))._tag).toBe("ending");
      yield* endedOnce(f, "killed");
      expect(f.steps).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W6 a start-file process handles the end it began to watch for by itself, as its saved start allows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { to } = yield* f.started(yield* f.host.open);
      const { runner } = f.host;
      const initiator = {
        identity: { _tag: "project", project: f.project, program: "root" },
        writer: { _tag: "runner" },
      };
      const operation = EntryId.make(id());
      const ref = Process.Ref.make(id());
      yield* runner.append(signals, operation, {
        type: "monitor",
        body: { _tag: "monitor", target: names.target, ref },
        metadata: {
          signal: { _tag: "process", name: to.name, pid: "pid", id: to.id },
          initiator,
        },
      });
      const message = { _tag: "down", process: names.target, ref, reason: { _tag: "noproc" } };
      const key = delivery(id());
      yield* runner.append("inbox/" + names.worker, EntryId.make(key), {
        type: "down:" + to.id,
        body: message,
        metadata: { signal: { stream: signals, id: operation }, operation },
      });
      const mail = (yield* f.rows("inbox/" + names.worker)).find(
        (e) => e.id === EntryId.make(key),
      )!;
      const own = guardFor(
        f.runner,
        { project: f.project, place: f.computer },
        f.root,
        undefined,
        undefined,
        undefined,
        {
          acts: (_tx, job) => (draw.order && job.id === to.id ? "may" : "no"),
          script: () => undefined,
          begins: () => "no",
          line: () => undefined,
        },
      ).forJob(to, Effect.void);
      const given = { id: key, inbox: mail.revision, metadata: mail.metadata, message };
      expect(yield* own.input(given)).toEqual(draw.order && { metadata: initiator });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W5 a saved exit goes by its own stamp only when a person's command wrote it, not a process",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { to } = yield* f.started(yield* f.host.open);
      const operation = EntryId.make(id());
      const writer = { _tag: "runner" };
      const signal = draw.order
        ? { _tag: "app" }
        : { _tag: "process", name: names.target, pid: "pid", id: id() };
      const key = delivery(id());
      const ref = Process.Ref.make(id());
      const message = { _tag: "down", process: names.target, ref, reason: { _tag: "noproc" } };
      yield* f.host.runner.append("inbox/" + names.worker, EntryId.make(key), {
        type: "down:" + to.id,
        body: message,
        metadata: { signal: { stream: signals, id: operation }, operation },
      });
      const mail = (yield* f.rows("inbox/" + names.worker)).find(
        (e) => e.id === EntryId.make(key),
      )!;
      const identity = { _tag: "stamped", senders: [f.guest] };
      // The project's own admission refuses a process's exit, so this Ledger shows the saved row instead.
      const saved = {
        ...mail,
        id: operation,
        type: "exit",
        metadata: { identity, writer, signal },
      };
      const ledger = wrap(f.runner, (tx) => ({
        ...tx,
        get: (stream, entry) =>
          stream === signals && entry === operation ? Option.some(saved) : tx.get(stream, entry),
      }));
      const own = guardFor(ledger, { project: f.project, place: f.computer }, f.root).forJob(
        to,
        Effect.void,
      );
      const given = { id: key, inbox: mail.revision, metadata: mail.metadata, message };
      expect(yield* own.input(given)).toEqual(draw.order && { metadata: { identity, writer } });
    }).pipe(Effect.scoped),
  depth,
);
