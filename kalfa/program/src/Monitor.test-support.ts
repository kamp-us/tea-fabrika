// What the monitor laws share: a made-up target whose last step sends to a watcher and then ends as drawn, a watcher that notes every message it
// reads in order, a watcher that cannot read a down message, the drawn runs of plan (c) over targets, watchers and monitors with a plain model
// of the down messages each watcher should hold, and the small tools a law runs them with. The package names no app's words, so every program
// here is made up.
import { Arbitrary, Cause, type Duration, Effect, Exit, Layer, Option, Schema } from "effect";

import { Process, Program, State } from "./index.ts";
import { remember } from "./internal/registry.ts";
import {
  between,
  Lab,
  makeLab,
  nameOf,
  notesOf,
  pick,
  Poke,
  policyOf,
  registryOf,
  SECRET,
  send,
  servicesOf,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import type { ChildSpec } from "./Process.ts";

type Name = typeof Process.Name.Type;

type Pid = typeof Process.Pid.Type;

type Ref = typeof Process.Ref.Type;

type Down = typeof Process.Down.Type;

/** The defect a step dies with here. Its message is text no down message may hold. */
class Crash extends Error {
  override readonly name = "Crash";
}

/** The count a target keeps: its JSON form is itself. */
const Count = State.make("count", { schema: Schema.Finite, defaultValue: () => 0 });

// ---- the messages

/** What a target is told last: wait at its gate or not, send `sends` pokes to the watcher `to`, and end as `ending` says: finish the step, finish the process normally, block, or die. */
export const Last = Schema.TaggedStruct("last", {
  to: Schema.String,
  sends: Schema.Int,
  ending: Schema.Literals(["finish", "normal", "block", "die"]),
  wait: Schema.Boolean,
});

/** Dies on its first run only, so a supervised process that runs it again lives on: the key names the message in the lab. */
export const Die = Schema.TaggedStruct("die", { key: Schema.String });

/** Where a watcher's monitor step is cut on its first run, or that a stand-in guard refuses it. */
const WATCH_CUTS = ["none", "before", "afterKept", "guarded"] as const;

/** What a watcher is told: monitor `name` in a step. */
export const Watch = Schema.TaggedStruct("watch", {
  name: Schema.String,
  cut: Schema.Literals(WATCH_CUTS),
});

/** What a watcher is told: stop the monitor `ref` in a step. */
export const Unwatch = Schema.TaggedStruct("unwatch", { ref: Schema.String });

/** What a watcher that cannot read a down message is told: monitor `name`, and note how the call ended. */
export const Ask = Schema.TaggedStruct("ask", { name: Schema.String });

const Label = Schema.Struct({ label: Schema.String });

// ---- the programs

/** The stand-in guard's own error. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

/** A guard that refuses every call: it pipes onto the call, so the call never runs. */
export const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.fail(new Refused()), call);

/** Dies the first time the lab sees `key`, and goes on after. */
const dieOnce = (key: string) =>
  Effect.flatMap(Lab, (lab) =>
    Effect.flatMap(lab.tick(key), (runs) =>
      runs === 1 ? Effect.die(new Crash(SECRET)) : Effect.void,
    ),
  );

/**
 * The target: a poke counts and notes the count under its label; `die` dies once; `last` sends its pokes to the watcher, each labelled
 * `sent-<n>`, and ends as it says. Its process never reads a down message.
 */
export const target = Program.make("target", { args: Label }).pipe(
  Program.inputs(Schema.Union([Poke, Die, Last]), function* (message, { args }) {
    const lab = yield* Lab;

    switch (message._tag) {
      case "poke":
        yield* Count.update((count) => count + 1);

        return yield* lab.note(args.label, yield* Count);
      case "die":
        return yield* dieOnce(`${args.label}/die/${message.key}`);
      case "last": {
        if (message.wait) {
          yield* lab.note(`${args.label}/entered`, true);
          yield* lab.gate(`${args.label}/go`);
        }

        for (let sent = 0; sent < message.sends; sent += 1) {
          yield* send(nameOf(message.to), Poke.make({ label: `sent-${sent}` }));
        }

        if (message.ending === "normal") yield* Process.finish;

        if (message.ending === "die") {
          return yield* Effect.die(new Crash(SECRET));
        }

        if (message.ending === "block") {
          yield* lab.note(`${args.label}/entered`, true);
          yield* lab.gate(`${args.label}/never`);
        }

        return;
      }
    }
  }),
);

/** The target, supervised: one restart after `wait`. */
export const targetSupervised = (restarts: number, wait: Duration.Input) =>
  Program.supervise(target, { restart: policyOf(restarts, wait) });

/**
 * The watcher: it lists `Process.Down`. A poke and a down message are noted under `<label>/inbox`, in the order they are read; `watch` monitors
 * in a step, cut where it says on its first run, and notes the ref under `<label>/refs`; `unwatch` stops one and notes how it ended; `die`
 * dies once.
 */
export const watcher = Program.make("watcher", { args: Label }).pipe(
  Program.inputs(
    Schema.Union([Poke, Die, Watch, Unwatch, Process.Down]),
    function* (message, { args }) {
      const lab = yield* Lab;

      switch (message._tag) {
        case "poke":
        case "down":
          return yield* lab.note(`${args.label}/inbox`, message);
        case "die":
          return yield* dieOnce(`${args.label}/die/${message.key}`);
        case "unwatch": {
          const ended = yield* Effect.exit(Process.demonitor(Process.Ref.make(message.ref)));

          return yield* lab.note(`${args.label}/unwatch`, Exit.isSuccess(ended) ? "ok" : "died");
        }
        case "watch": {
          const name = nameOf(message.name);

          if (message.cut === "guarded") {
            const refused = yield* guard(Process.monitor(name)).pipe(
              Effect.as("monitored"),
              Effect.catchTag("Refused", () => Effect.succeed("refused")),
            );

            return yield* lab.note(`${args.label}/guarded`, refused);
          }

          const runs = yield* lab.tick(`${args.label}/watch`);

          if (message.cut === "before" && runs === 1) {
            return yield* Effect.die(new Crash(SECRET));
          }

          yield* lab.note(`${args.label}/refs`, yield* Process.monitor(name));

          if (message.cut === "afterKept" && runs === 1) {
            return yield* Effect.die(new Crash(SECRET));
          }

          return;
        }
      }
    },
  ),
);

/** The watcher, supervised, so a step that dies runs again in a new life. */
export const watcherSupervised = Program.supervise(watcher, { restart: policyOf(3) });

/** How a monitor call ended, as a note: its ref, or the defect's message. */
const outcome = (exit: Exit.Exit<Ref>) =>
  Exit.isSuccess(exit)
    ? { _tag: "ref", ref: exit.value }
    : { _tag: "died", message: String(Cause.squash(exit.cause)) };

/** The step of `deaf` and `asker`: on `ask`, monitor, and note how the call ended under `<program>/asked`. */
const askStep = (program: string) =>
  function* (message: { readonly _tag: string }) {
    if (!Schema.is(Ask)(message)) {
      return;
    }

    const exit = yield* Effect.exit(Process.monitor(nameOf(message.name)));

    yield* Effect.flatMap(Lab, (lab) => lab.note(`${program}/asked`, outcome(exit)));
  };

/** A watcher that does not list `Process.Down`: in the table, it reaches the check of its inputs. */
export const deaf = Program.make("deaf").pipe(
  Program.inputs(Schema.Union([Ask, Poke]), askStep("deaf")),
);

/** A program that lists `Process.Down`, run by a raw run call: no name in the table holds it. */
export const asker = Program.make("asker").pipe(
  Program.inputs(Schema.Union([Ask, Process.Down]), askStep("asker")),
);

// ---- reading what a watcher read

/** What a watcher read, in order: its pokes and its down messages. */
export const inboxOf = (
  bench: Parameters<typeof notesOf>[0],
  label: string,
): ReadonlyArray<unknown> => notesOf(bench, `${label}/inbox`);

/** The down messages a watcher read, in order. */
export const downsOf = (bench: Parameters<typeof notesOf>[0], label: string): ReadonlyArray<Down> =>
  inboxOf(bench, label).filter(Schema.is(Process.Down));

/** The refs a watcher's steps read, in order. */
export const refsOf = (bench: Parameters<typeof notesOf>[0], label: string): ReadonlyArray<Ref> =>
  notesOf(bench, `${label}/refs`).filter(Schema.is(Process.Ref));

/** How a monitor call ended, as `deaf` and `asker` note it. */
export const Asked = Schema.Union([
  Schema.TaggedStruct("ref", { ref: Process.Ref }),
  Schema.TaggedStruct("died", { message: Schema.String }),
]);

/**
 * Pokes the watcher under `name` with `mark` and waits until it read it: every message put in its mailbox before has been read, so its inbox is
 * whole up to the mark.
 */
export const drain = (
  bench: Parameters<typeof notesOf>[0],
  name: Name,
  label: string,
  mark: string,
) =>
  Effect.gen(function* () {
    yield* send(name, Poke.make({ label: mark }));
    yield* until(
      () =>
        inboxOf(bench, label).some((message) => Schema.is(Poke)(message) && message.label === mark),
      `${label} read ${mark}`,
    );
  });

/** A down message as the model writes it: with a pid and an exit reason, or `noproc` and no pid. */
export const downOf = (
  ref: Ref,
  process: string,
  ended: { readonly pid: Pid; readonly reason: typeof Process.ExitReason.Type } | "noproc",
) =>
  ended === "noproc"
    ? { _tag: "down", ref, process, reason: { _tag: "noproc" } }
    : { _tag: "down", ref, process, pid: ended.pid, reason: ended.reason };

/** The registry under the service, with no call and no span. */
export const registryIn = Effect.flatMap(Process, (process) => {
  const registry = registryOf(process);

  return registry === undefined
    ? Effect.die(new Error("the service has no registry"))
    : Effect.succeed(registry);
});

/** The live pid under a name, read from the table with no call and no span. */
export const peekPid = (name: Name) =>
  Effect.flatMap(registryIn, (registry) =>
    Effect.map(
      registry.whereis(name),
      Option.map((where) => where.pid),
    ),
  );

/** Starts `program` under `name` from the app with a fresh id, and gives the pid it started with. */
export const startPid = <P extends Program.Any>(child: ChildSpec<P>, id: string) =>
  Effect.flatMap(Process, (process) => process.startChild(child, { id })).pipe(
    Effect.flatMap((answer) =>
      answer._tag === "started"
        ? Effect.succeed(answer.pid)
        : Effect.die(new Error(`${child.name} did not start: ${JSON.stringify(answer)}`)),
    ),
  );

/**
 * The process service over the real one, with, for the cut after `execute`, a defect once the real monitor of `dieAfter` has answered, the
 * first time only: the tool keeps no answer, so the step runs again with the same key.
 */
export const dyingMonitor = (dieAfter: string | undefined) =>
  Layer.effect(
    Process,
    Effect.gen(function* () {
      const real = yield* Process;
      const registry = registryOf(real);
      let monitors = 0;

      if (registry === undefined) {
        return yield* Effect.die(new Error("the real service has no registry"));
      }

      return remember(
        Process.of({
          ...real,
          monitor: (name, options) =>
            real.monitor(name, options).pipe(
              Effect.flatMap((ref) => {
                monitors += 1;

                return name === dieAfter && monitors === 1
                  ? Effect.die(new Crash(SECRET))
                  : Effect.succeed(ref);
              }),
            ),
        }),
        registry,
      );
    }),
  );

// ---- (c): monitor runs, and the plain model of the monitors

/** The targets, watchers and ids a run draws from: few, so repeats and clashes happen. */
const TARGETS = ["n:0", "n:1", "n:2"] as const;

const WATCHERS = ["w:1", "w:2"] as const;

const IDS = ["id-0", "id-1", "id-2"] as const;

type Target = (typeof TARGETS)[number];

type Watcher = (typeof WATCHERS)[number];

/** One drawn call: start, end gently, kill with a step that dies, or poke a target; monitor a target; or stop a ref answered so far. */
type Call =
  | { readonly kind: "start" | "terminate" | "die" | "poke"; readonly target: Target }
  | {
      readonly kind: "monitor";
      readonly target: Target;
      readonly watcher: Watcher;
      readonly id: (typeof IDS)[number];
    }
  /** `ref` picks among the refs answered so far, by index modulo their count; past them, or with none, a ref never answered. */
  | { readonly kind: "demonitor"; readonly watcher: Watcher; readonly ref: number };

/** One drawn call, or a burst of 1 to 3 monitors of one target by one watcher under ids that follow each other, so a pid often has several. */
const calls: Arbitrary.Arbitrary<ReadonlyArray<Call>> = Arbitrary.all({
  kind: pick([
    "start",
    "start",
    "terminate",
    "die",
    "poke",
    "monitor",
    "monitor",
    "demonitor",
    "demonitor",
  ] as const),
  target: pick(TARGETS),
  watcher: pick(WATCHERS),
  id: between(0, IDS.length - 1),
  times: between(1, 3),
  ref: between(0, 8),
}).pipe(
  Arbitrary.map(({ kind, target, watcher, id, times, ref }): ReadonlyArray<Call> => {
    switch (kind) {
      case "monitor":
        return Array.from({ length: times }, (_, index) => ({
          kind,
          target,
          watcher,
          id: IDS[(id + index) % IDS.length] ?? "id-0",
        }));
      case "demonitor":
        return [{ kind, watcher, ref }];
      default:
        return [{ kind, target }];
    }
  }),
);

/** (c) 10 to 25 draws, each a call or a burst of monitors: at least 10, since a short run rarely ends a pid that has monitors. */
export const monitorRuns = Arbitrary.array(calls, { minLength: 10, maxLength: 25 }).pipe(
  Arbitrary.map((drawn) => drawn.flat()),
);

/** What a call answered, as the law compares it with the model. */
type Seen =
  | { readonly kind: "monitor"; readonly ref: Ref }
  | { readonly kind: "demonitor"; readonly ended: "ok" | "died" }
  | { readonly kind: "other" };

/** One monitor in the model: its watcher, and the pid it is bound to. */
interface Held {
  readonly watcher: Watcher;
  readonly pid: Pid;
}

/** A ref no monitor ever answered with. */
const NEVER_ANSWERED = "never-answered";

/**
 * The plain model: each target's live pid, each live monitor by ref, the first ref of each watcher and id, and the down messages each watcher
 * should hold, in order. A ref and a pid are the run's own, read from it, since the model cannot make them.
 */
class Model {
  readonly live = new Map<Target, Pid>();
  readonly monitors = new Map<Ref, Held>();
  readonly firsts = new Map<string, Ref>();
  readonly answered: Array<Ref> = [];
  readonly downs = new Map<Watcher, Array<unknown>>(WATCHERS.map((name) => [name, []]));

  private fire(target: Target, reason: typeof Process.ExitReason.Type): void {
    const pid = this.live.get(target);

    this.live.delete(target);

    for (const [ref, held] of this.monitors) {
      if (held.pid === pid && pid !== undefined) {
        this.downs.get(held.watcher)?.push(downOf(ref, target, { pid, reason }));
        this.monitors.delete(ref);
      }
    }
  }

  started(target: Target, pid: Pid): void {
    if (!this.live.has(target)) {
      this.live.set(target, pid);
    }
  }

  ended(target: Target, how: "terminate" | "die"): void {
    if (this.live.has(target)) {
      this.fire(
        target,
        how === "terminate" ? { _tag: "shutdown" } : { _tag: "defect", class: "Crash" },
      );
    }
  }

  /** The ref a demonitor names: one answered so far, or one never answered. */
  refFor(pick: number): Ref {
    return this.answered.length === 0 || pick >= this.answered.length * 2
      ? Process.Ref.make(NEVER_ANSWERED)
      : (this.answered[pick % this.answered.length] ?? Process.Ref.make(NEVER_ANSWERED));
  }

  monitor(call: Extract<Call, { kind: "monitor" }>, real: Ref): Seen {
    const key = JSON.stringify([call.watcher, call.id]);
    const first = this.firsts.get(key);

    if (first !== undefined) {
      return { kind: "monitor", ref: first };
    }

    this.firsts.set(key, real);
    this.answered.push(real);

    const pid = this.live.get(call.target);

    if (pid === undefined) {
      this.downs.get(call.watcher)?.push(downOf(real, call.target, "noproc"));
    } else {
      this.monitors.set(real, { watcher: call.watcher, pid });
    }

    return { kind: "monitor", ref: real };
  }

  demonitor(call: Extract<Call, { kind: "demonitor" }>, ref: Ref): Seen {
    const held = this.monitors.get(ref);

    if (held === undefined) {
      return { kind: "demonitor", ended: "ok" };
    }

    if (held.watcher !== call.watcher) {
      return { kind: "demonitor", ended: "died" };
    }

    this.monitors.delete(ref);

    return { kind: "demonitor", ended: "ok" };
  }
}

/** One call of a run: what it answered and what the model says. */
interface Pair {
  readonly call: Call;
  readonly real: Seen;
  readonly want: Seen;
}

/**
 * Runs the drawn calls in order on a fresh place: the two watchers start first, each target is started by the app, and every call but a poke
 * waits for what it changed. At the end each watcher is drained, so its inbox is whole.
 */
export const monitorRun = (calls: ReadonlyArray<Call>) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const process = yield* Process;
    const model = new Model();
    const watchers = new Map<Watcher, Pid>();
    const pairs: Array<Pair> = [];
    const pokes = new Map<Target, number>();

    for (const name of WATCHERS) {
      watchers.set(
        name,
        yield* startPid({ name: nameOf(name), program: watcher, args: { label: name } }, name),
      );
    }

    const callerOf = (name: Watcher) => ({
      name,
      pid: watchers.get(name) ?? Process.Pid.make("no-pid"),
    });

    for (const [index, drawn] of calls.entries()) {
      switch (drawn.kind) {
        case "start": {
          const name = nameOf(drawn.target);

          if (!model.live.has(drawn.target)) {
            model.started(
              drawn.target,
              yield* startPid(
                { name, program: target, args: { label: drawn.target } },
                `s-${index}`,
              ),
            );
          }

          break;
        }
        case "terminate":
          if (model.live.has(drawn.target)) {
            yield* process.terminateChild(nameOf(drawn.target), { id: `t-${index}` });
            model.ended(drawn.target, "terminate");
          }

          break;
        case "die": {
          if (model.live.has(drawn.target)) {
            const name = nameOf(drawn.target);

            yield* send(name, Die.make({ key: `${index}` }));
            yield* untilEffect(peekPid(name), Option.isNone, `${drawn.target} died`);
            model.ended(drawn.target, "die");
          }

          break;
        }
        case "poke":
          if (model.live.has(drawn.target)) {
            yield* send(nameOf(drawn.target), Poke.make({ label: drawn.target }));
            pokes.set(drawn.target, (pokes.get(drawn.target) ?? 0) + 1);
          }

          break;
        case "monitor": {
          const ref = yield* process.monitor(nameOf(drawn.target), {
            id: drawn.id,
            caller: callerOf(drawn.watcher),
          });

          pairs.push({
            call: drawn,
            real: { kind: "monitor", ref },
            want: model.monitor(drawn, ref),
          });
          break;
        }
        case "demonitor": {
          const ref = model.refFor(drawn.ref);
          const exit = yield* Effect.exit(
            process.demonitor(ref, { caller: callerOf(drawn.watcher) }),
          );
          const real: Seen = { kind: "demonitor", ended: Exit.isSuccess(exit) ? "ok" : "died" };

          pairs.push({ call: drawn, real, want: model.demonitor(drawn, ref) });
          break;
        }
      }
    }

    for (const name of WATCHERS) {
      yield* drain(lab.bench, nameOf(name), name, "end");
    }

    for (const name of TARGETS) {
      if (model.live.has(name)) {
        yield* drainTarget(lab.bench, name, pokes.get(name) ?? 0);
      }
    }

    return { pairs, model, bench: lab.bench };
  }).pipe(Effect.provide(servicesOf(lab)));
};

/** Waits until a live target has read every poke put in its mailbox: one more poke, and it notes one more count than were sent before. */
const drainTarget = (bench: Parameters<typeof notesOf>[0], name: Target, sent: number) =>
  Effect.gen(function* () {
    yield* send(nameOf(name), Poke.make({ label: name }));
    yield* until(() => notesOf(bench, name).length >= sent + 1, `${name} read its pokes`);
  });

/** The pokes each target counted, by target: what M5 compares across a run with and without its monitors. */
export const targetNotes = (bench: Parameters<typeof notesOf>[0]) =>
  Object.fromEntries(TARGETS.map((name) => [name, notesOf(bench, name)]));
