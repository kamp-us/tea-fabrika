import { RemoteLedger, StorageFailed } from "@kalfa/ledger";
// Research for ticket 4526, not a law: one small CI recovery story played in any legal order, one named event at a time.
//
// The CI under test is `CI.layer`, unchanged. Around it stand a memory ledger and a memory build host that outlive a restart, and a network this file
// holds in its hand: a call of CI's to the host (or to the ledger, when `saves` is on) goes nowhere until an event says so. Between two events the
// project's own scheduler is drained by hand, in one synchronous call, so no event loop turn, no real time and no thread takes part. A history is
// therefore just the list of its events' names: the same list gives the same history.
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Clock,
  Context,
  DateTime,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Queue,
  Random,
  Redacted,
  References,
  Scheduler,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { select } from "../../../fabrikalfa/app/src/Verdict.ts";
import type { BuildId } from "./Build.ts";
import { asBuildId, buildText, toCommit, toJob } from "./BuildHost.test-support.ts";
import { BuildHost, type HostBuild, HostRunning } from "./BuildHost.ts";
import { entriesIn, foldEntries } from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import { ask, request, REPOSITORY, said, STREAM } from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import type { Start } from "./Slots.ts";

// ---- what a story may hold

/** A guard taken out on purpose. None of them edits CI.ts: each takes away one promise CI leans on. */
export type Plant =
  /** The host no longer finds the build it started before under a build id: every start it accepts begins a build. */
  | "host forgets the build id"
  /** The host's look-up and list always say they hold nothing. */
  | "host denies having it"
  /** The host's look-up and list say every build CI saved a seat for is running. */
  | "host claims to have it"
  /** The caller asks again under a new request id, as one that did not save its first id. */
  | "caller forgets its request id";

/** The shape of host: `list` is the memory host as it is on main; `lookup` can also read one seat, as the GitHub host; `place` also takes the ask, as the local host. */
export type HostShape = "list" | "lookup" | "place";

/** The limits of a story. Every count is the most times an event may happen in one history. */
export interface Bounds {
  readonly host: HostShape;
  /** Checks of the one commit: A alone, or A (older, passes) and B (newer, fails). */
  readonly checks: 1 | 2;
  /** Whether CI's saves to the ledger wait for events too. Off, a save is kept and answered at once. */
  readonly saves: boolean;
  /** Whether CI's look-up or list waits for an event too. Off, the host answers at once. */
  readonly reads: boolean;
  readonly restarts: number;
  readonly asksAgain: number;
  /** Calls lost or timed out, in all. */
  readonly losses: number;
  /** Times a caller stops waiting while the project lives on: its fiber is interrupted. */
  readonly quits: number;
  /** Times the clock moves on to the project's next timer. */
  readonly timers: number;
  /** Whether a build may end. */
  readonly endings: boolean;
  /**
   * Whether an answer nobody waits for any more still arrives as an event. It moves nothing but its own mark, so leaving it out drops only orders that
   * differ in where that one event stands.
   */
  readonly lateReplies: boolean;
  /** `kill` drops the old project's fibers where they stand, as a killed process. `close` closes its scope, so its finalizers run. */
  readonly restart: "kill" | "close";
  readonly plants: ReadonlyArray<Plant>;
}

export const SMALL: Bounds = {
  host: "list",
  checks: 1,
  saves: false,
  reads: false,
  restarts: 1,
  asksAgain: 1,
  losses: 1,
  quits: 0,
  timers: 1,
  endings: true,
  lateReplies: true,
  restart: "kill",
  plants: [],
};

/** The seed of CI's retry jitter. The only random draw in a history. */
export const JITTER = "4526";

const COMMIT = toCommit("4526".repeat(10));

const JOB = toJob("test");

type Check = "A" | "B";

const REQUESTS: Readonly<Record<Check, string>> = { A: "check.A", B: "check.B" };

const values = Effect.runSync(
  startedValues({
    slots: 2,
    classes: ["normal"],
    jobs: [{ name: "test", counts: true }],
    conflicts: 3,
  }),
);

// ---- the fibers' own order

/** Take the task at `pick` (0 is Effect's own choice) at the `at`-th point where more than one fiber could run. */
export interface Swap {
  readonly at: number;
  readonly pick: number;
}

/** Effect's `MixedScheduler` dispatcher, drained by hand, that can pick another ready task of the same priority than the first. */
class Drained implements Scheduler.SchedulerDispatcher {
  buckets: Array<{ readonly priority: number; readonly tasks: Array<() => void> }> = [];
  readonly swaps: ReadonlyArray<Swap>;
  /** How many tasks were ready at each point with more than one. */
  readonly widths: Array<number>;

  constructor(swaps: ReadonlyArray<Swap>, widths: Array<number>) {
    this.swaps = swaps;
    this.widths = widths;
  }

  scheduleTask(task: () => void, priority: number) {
    const at = this.buckets.findIndex((each) => each.priority >= priority);
    const bucket = this.buckets[at];

    if (bucket?.priority === priority) {
      bucket.tasks.push(task);
    } else {
      this.buckets.splice(at === -1 ? this.buckets.length : at, 0, { priority, tasks: [task] });
    }
  }

  flush() {
    for (let turns = 0; this.buckets.length > 0; turns += 1) {
      if (turns > 100_000) throw new Error("the project never comes to rest");
      const buckets = this.buckets;
      this.buckets = [];

      for (const { tasks } of buckets) {
        while (tasks.length > 0) {
          let pick = 0;

          if (tasks.length > 1) {
            pick = this.swaps.find((swap) => swap.at === this.widths.length)?.pick ?? 0;
            this.widths.push(tasks.length);
          }

          tasks.splice(pick, 1)[0]?.();
        }
      }
    }
  }
}

// ---- one history

/** One call of CI's that is out on the network. */
interface Message {
  readonly kind: "start" | "save" | "read";
  /** What it asks, such as `A` or `A (2)` for the second start of A. */
  readonly name: string;
  readonly from: Project;
  /** Runs it at the other side. */
  readonly run: () => Exit.Exit<unknown, unknown>;
  /** Gives the caller its answer. */
  readonly answer: (exit: Exit.Exit<unknown, unknown>) => void;
  readonly lost: Exit.Exit<never, unknown>;
  /** What the other side answered, once it was reached. */
  given: Exit.Exit<unknown, unknown> | undefined;
  /** Whether the caller still waits. */
  waiting: boolean;
  done: boolean;
}

/** One running copy of the project: what a restart throws away. */
interface Project {
  readonly dispatcher: Drained;
  readonly scheduler: Scheduler.Scheduler;
  readonly clock: TestClock.TestClock;
  readonly scope: Scope.Closeable;
  alive: boolean;
  ci: Fiber.Fiber<Context.Context<CI.CI>, unknown>;
  news: Queue.Queue<HostBuild> | undefined;
  /** Endings told to this project's reader and not read yet, in order. */
  unread: Array<{ readonly name: Check; readonly build: HostBuild }>;
}

export interface Step {
  readonly event: string;
  /** Every event that was legal here, this one with them. */
  readonly open: ReadonlyArray<string>;
  /** What the caller can see after it. */
  readonly caller: string;
  /** What the project's saved record holds after it. */
  readonly saved: string;
  /** What the host did, in its own log. The caller never sees it. */
  readonly host: string;
}

export interface History {
  readonly schedule: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<Step>;
  /** What was legal after the last step. */
  readonly open: ReadonlyArray<string>;
  /** How many builds the host began for each check. */
  readonly begun: Readonly<Record<Check, number>>;
  /** What broke a rule that must hold at every step. */
  readonly problems: ReadonlyArray<string>;
  /** Points where more than one fiber could run, and how many could. */
  readonly widths: ReadonlyArray<number>;
}

const isEnding = (build: HostBuild) =>
  Predicate.isTagged(build, "HostEnded") || Predicate.isTagged(build, "HostCanceled");

/** One world with its clock, its hidden log and its open events. `play` is the only way to move it. */
export class Story {
  readonly bounds: Bounds;
  readonly steps: Array<Step> = [];
  readonly problems: Array<string> = [];
  readonly widths: Array<number> = [];
  private readonly swaps: ReadonlyArray<Swap>;
  private readonly host: Context.Context<BuildHost | MemoryBuildHost.MemoryBuildHost>;
  private readonly ledger: RemoteLedger["Service"];
  private readonly places: Array<BuildId> = [];
  private readonly network: Array<Message> = [];
  /** The host's own log of the builds it really began. */
  private readonly begun: Array<BuildId> = [];
  private readonly hostLog: Array<string> = [];
  private readonly callerLog: Array<string> = [];
  private readonly asks: Array<{
    readonly name: string;
    readonly from: Project;
    readonly fiber: Fiber.Fiber<unknown, unknown>;
    told: boolean;
  }> = [];
  private project: Project;
  private holding: ReadonlyArray<HostBuild> | undefined;
  private now = 0;
  private restarts = 0;
  private losses = 0;
  private quits = 0;
  private timers = 0;
  private readonly starts = { A: 0, B: 0 };

  constructor(bounds: Bounds, swaps: ReadonlyArray<Swap> = []) {
    this.bounds = bounds;
    this.swaps = swaps;
    this.host = this.outside(
      Layer.build(MemoryBuildHost.layer([COMMIT])).pipe(
        Effect.provideService(Scope.Scope, Scope.makeUnsafe()),
      ),
    );
    this.ledger = this.outside(
      Effect.provide(
        RemoteLedger.useSync((each) => each),
        MemoryLedger.layer(),
      ),
    );
    this.project = this.open();
  }

  // Runs something of the durable side to its end now, on a scheduler of its own.
  private outside<A, E>(effect: Effect.Effect<A, E>): A {
    return Effect.runSync(
      Effect.clockWith((live) =>
        effect.pipe(
          Effect.provideService(
            Clock.Clock,
            this.project?.clock ?? { ...live, currentTimeMillisUnsafe: () => 0 },
          ),
        ),
      ),
    );
  }

  private inner() {
    return Context.get(this.host, BuildHost);
  }

  // What the host holds, read again only after something changed it.
  private onHost(): ReadonlyArray<HostBuild> {
    return (this.holding ??= this.outside(this.inner().list(DateTime.makeUnsafe(0))));
  }

  private nameOf(build: string): Check {
    return build.startsWith(buildText(REQUESTS.B)) ? "B" : "A";
  }

  private has(plant: Plant) {
    return this.bounds.plants.includes(plant);
  }

  // ---- the project

  private send<A, E>(
    project: Project,
    message: Pick<Message, "kind" | "name">,
    run: () => Exit.Exit<A, E>,
    lost: Exit.Exit<never, E>,
  ): Effect.Effect<A, E> {
    return Effect.callback<A, E>((resume) => {
      if (!project.alive) {
        this.problems.push(
          `the simulator is wrong: a dead project still made a call (${message.name})`,
        );
        return;
      }

      const sent: Message = {
        ...message,
        from: project,
        run,
        // Every exit put on a message is made by its own `run` or `lost`, so it has their type.
        answer: (exit) => resume(exit as Exit.Exit<A, E>),
        lost,
        given: undefined,
        waiting: true,
        done: false,
      };
      this.network.push(sent);

      // An interrupted caller hears nothing more. What it sent is still on its way.
      return Effect.sync(() => {
        sent.waiting = false;
      });
    });
  }

  // The host begins a build, or finds the one it began: the only place a real start is counted.
  private accept(work: Pick<Start, "build" | "commit" | "jobs">): Exit.Exit<void, HostError> {
    const held = this.onHost().some((each) => each.build === work.build);
    const exit = this.outside(Effect.exit(this.inner().start(work.build, work.commit, work.jobs)));
    this.holding = undefined;

    if (!held || this.has("host forgets the build id")) {
      this.begun.push(work.build);
      this.hostLog.push(`began ${this.nameOf(work.build)}`);
    } else {
      this.hostLog.push(`found ${this.nameOf(work.build)}`);
    }

    return exit;
  }

  private readable(work: Pick<Start, "build">): Option.Option<HostBuild> {
    if (this.has("host denies having it")) return Option.none();
    const found = Option.fromUndefinedOr(this.onHost().find((each) => each.build === work.build));

    return this.has("host claims to have it")
      ? Option.orElse(found, () =>
          Option.some<HostBuild>(
            new HostRunning({ build: work.build, at: DateTime.makeUnsafe(this.now) }),
          ),
        )
      : found;
  }

  private hostFor(project: Project): BuildHost["Service"] {
    const inner = this.inner();
    const lost = Exit.fail(new HostError());
    const read = <A>(name: string, run: () => A): Effect.Effect<A, HostError> =>
      this.bounds.reads
        ? this.send(project, { kind: "read", name }, () => Exit.succeed(run()), lost)
        : Effect.sync(run);

    return BuildHost.of({
      holds: inner.holds,
      cancel: inner.cancel,
      start: (build, commit, jobs) =>
        Effect.suspend(() => {
          const check = this.nameOf(build);
          const count = (this.starts[check] += 1);

          return this.send(
            project,
            { kind: "start", name: count === 1 ? check : `${check} (${count})` },
            () => this.accept({ build, commit, jobs }),
            lost,
          );
        }),
      list: (since) =>
        read("the list", () => {
          if (this.has("host denies having it")) return [];
          const all = this.onHost().filter((each) =>
            DateTime.isGreaterThanOrEqualTo(each.at, since),
          );

          return this.has("host claims to have it")
            ? REQUEST_BUILDS.flatMap((build) => Option.toArray(this.readable({ build })))
            : all;
        }),
      changes: Stream.unwrap(
        Effect.map(Queue.unbounded<HostBuild>(), (queue) => {
          project.news = queue;
          return Stream.fromQueue(queue);
        }),
      ),
      ...(this.bounds.host === "list"
        ? {}
        : {
            lookup: (work: Start) =>
              read(`the look-up of ${this.nameOf(work.build)}`, () => this.readable(work)),
          }),
      ...(this.bounds.host === "place"
        ? {
            ask: (work: Start) =>
              Effect.sync(() => {
                if (!this.places.includes(work.build)) this.places.push(work.build);
                return this.places.indexOf(work.build) + 1;
              }),
          }
        : {}),
    });
  }

  private ledgerFor(project: Project): RemoteLedger["Service"] {
    const inner = this.ledger;

    return RemoteLedger.of({
      ...inner,
      append: (stream, id, entry, options) =>
        this.bounds.saves
          ? this.send(
              project,
              {
                kind: "save",
                name: `${this.nameOf(id.includes("check.B") ? buildText(REQUESTS.B) : id)}'s ${entry.type}`,
              },
              () => this.outside(Effect.exit(inner.append(stream, id, entry, options))),
              Exit.fail(new StorageFailed({ cause: Redacted.make(new Error("no answer")) })),
            )
          : inner.append(stream, id, entry, options),
    });
  }

  private open(): Project {
    const clock = Effect.runSync(
      TestClock.make().pipe(Effect.provideService(Scope.Scope, Scope.makeUnsafe())),
    );
    const dispatcher = new Drained(this.swaps, this.widths);
    const mixed = new Scheduler.MixedScheduler("sync");
    const project: Project = {
      dispatcher,
      scheduler: {
        executionMode: "sync",
        shouldYield: (fiber) => mixed.shouldYield(fiber),
        makeDispatcher: () => dispatcher,
      },
      clock,
      scope: Scope.makeUnsafe(),
      alive: true,
      ci: undefined as never,
      news: undefined,
      unread: [],
    };
    this.project = project;
    this.run(project, clock.setTime(this.now));
    project.ci = this.fork(
      project,
      Layer.build(
        CI.layer(values, REPOSITORY).pipe(
          Layer.provide(
            Layer.succeedContext(
              Context.make(BuildHost, this.hostFor(project)).pipe(
                Context.add(RemoteLedger, this.ledgerFor(project)),
              ),
            ),
          ),
        ),
      ).pipe(Effect.provideService(Scope.Scope, project.scope)),
    );
    project.dispatcher.flush();

    return project;
  }

  private fork<A, E>(project: Project, effect: Effect.Effect<A, E>): Fiber.Fiber<A, E> {
    return Effect.runFork(
      effect.pipe(
        Random.withSeed(JITTER),
        Effect.provideService(Clock.Clock, project.clock),
        Effect.provideService(References.MinimumLogLevel, "None"),
      ),
      { scheduler: project.scheduler },
    );
  }

  private run<A, E>(project: Project, effect: Effect.Effect<A, E>): Exit.Exit<A, E> {
    const fiber = this.fork(project, effect);
    project.dispatcher.flush();
    const exit = fiber.pollUnsafe();

    if (exit === undefined) throw new Error("the simulator is wrong: a step did not end");

    return exit;
  }

  private withCI<A, E>(
    project: Project,
    effect: Effect.Effect<A, E, CI.CI>,
  ): Effect.Effect<A, unknown> {
    return Effect.callback<Context.Context<CI.CI>, unknown>((resume) => {
      project.ci.addObserver((exit) => resume(exit));
    }).pipe(Effect.flatMap((ci) => Effect.provide(effect, ci)));
  }

  // ---- the events

  private askFor(check: Check, name: string, id = REQUESTS[check]) {
    const { project } = this;
    this.callerLog.push(name);
    this.asks.push({
      name,
      from: project,
      fiber: this.fork(project, this.withCI(project, request(ask(COMMIT, "normal"), id))),
      told: false,
    });
  }

  private asked(name: string) {
    return this.asks.some((each) => each.name === name);
  }

  /** Every legal event now, by name, with what it does. The order is fixed, so the first one is always the same. */
  private events(): ReadonlyMap<string, () => void> {
    const { bounds, project } = this;
    const events = new Map<string, () => void>();

    if (!this.asked("ask A")) {
      events.set("ask A", () => this.askFor("A", "ask A"));
    } else if (bounds.checks === 2 && !this.asked("ask B")) {
      // B is the newer check: it is asked after A.
      events.set("ask B", () => this.askFor("B", "ask B"));
    }

    for (const message of this.network) {
      if (message.done) continue;
      const { kind, name, from } = message;
      const [reach, never, late, answer, lost, original] =
        kind === "start"
          ? [
              `host accepts ${name}`,
              `${name} never reaches the host`,
              `${name} times out`,
              `reply ${name}`,
              `reply ${name} lost`,
              `late original reply ${name}`,
            ]
          : kind === "save"
            ? [
                `ledger keeps ${name}`,
                `${name} never reaches the ledger`,
                `${name} times out`,
                `ledger answers ${name}`,
                `ledger answer ${name} lost`,
                `late ledger answer ${name}`,
              ]
            : [`host answers ${name}`, `${name} fails`, "", "", "", ""];

      if (message.given === undefined) {
        // A read says how things are when it is answered, so it reaches and answers in one step, and a dead project's read is over.
        if (kind === "read" && !from.alive) continue;
        events.set(reach, () => {
          message.given = message.run();

          if (kind === "read") {
            message.done = true;
            message.waiting = false;
            message.answer(message.given);
          }
        });

        if (this.losses < bounds.losses) {
          events.set(never, () => {
            this.losses += 1;
            message.done = true;
            const { waiting } = message;
            message.waiting = false;
            if (waiting && from.alive) message.answer(message.lost);
          });

          if (kind !== "read" && from.alive && message.waiting) {
            events.set(late, () => {
              this.losses += 1;
              message.waiting = false;
              message.answer(message.lost);
            });
          }
        }
      } else if (from.alive && message.waiting) {
        const { given } = message;
        events.set(answer, () => {
          message.done = true;
          message.waiting = false;
          message.answer(given);
        });

        if (this.losses < bounds.losses) {
          events.set(lost, () => {
            this.losses += 1;
            message.waiting = false;
            message.answer(message.lost);
          });
        }
      } else if (bounds.lateReplies) {
        // Nobody waits for it any more: its caller got an error, or is gone.
        events.set(original, () => {
          message.done = true;
        });
      }
    }

    if (bounds.endings) {
      for (const [check, jobs, word] of [
        ["A", "passed", bounds.checks === 1 ? "A passes" : "older check passes"],
        ["B", "failed", "newer check fails"],
      ] as const) {
        const running = this.onHost().find(
          (each) => !isEnding(each) && this.nameOf(each.build) === check,
        );

        if (running !== undefined) {
          events.set(word, () => {
            this.outside(
              Context.get(this.host, MemoryBuildHost.MemoryBuildHost).end(running.build, {
                [JOB]: jobs,
              }),
            );
            this.holding = undefined;
            this.hostLog.push(`${check} ${jobs}`);
            const build = this.onHost().find((each) => each.build === running.build);

            // As a subscription: only a reader that has joined is told.
            if (build !== undefined && project.news !== undefined) {
              project.unread.push({ name: check, build });
            }
          });
        }
      }
    }

    const [next] = project.unread;

    if (next !== undefined) {
      events.set(`project hears ${next.name} ended`, () => {
        project.unread.shift();
        if (project.news !== undefined) this.run(project, Queue.offer(project.news, next.build));
      });
    }

    const first = this.asks.find((each) => each.name === "ask A");

    if (
      first !== undefined &&
      this.asks.filter((each) => each.name.startsWith("ask A again")).length < bounds.asksAgain &&
      (!first.from.alive || first.fiber.pollUnsafe() !== undefined)
    ) {
      events.set("ask A again", () =>
        this.askFor(
          "A",
          "ask A again",
          this.has("caller forgets its request id") ? `${REQUESTS.A}.new` : REQUESTS.A,
        ),
      );
    }

    if (this.quits < bounds.quits) {
      for (const { name, from, fiber } of this.asks) {
        if (!from.alive || fiber.pollUnsafe() !== undefined) continue;
        events.set(`caller of ${name} stops waiting`, () => {
          this.quits += 1;
          this.fork(project, Fiber.interrupt(fiber));
        });
      }
    }

    if (this.timers < bounds.timers) {
      const due = project.clock.stateUnsafe().sleeps[0]?.[0];

      if (due !== undefined) {
        events.set("next timer fires", () => {
          this.timers += 1;
          this.now = Math.max(this.now, due);
          this.run(project, project.clock.setTime(this.now));
        });
      }
    }

    if (first !== undefined && this.restarts < bounds.restarts) {
      events.set("restart project", () => {
        this.restarts += 1;

        if (bounds.restart === "close") {
          this.fork(project, Scope.close(project.scope, Exit.void));
          project.dispatcher.flush();
        }

        project.alive = false;
        this.callerLog.push("restart project");

        for (const message of this.network) {
          if (message.from === project) message.waiting = false;
        }

        this.open();
      });
    }

    return events;
  }

  openEvents(): ReadonlyArray<string> {
    return [...this.events().keys()];
  }

  // ---- what each side sees

  private record() {
    return this.outside(entriesIn(this.ledger, STREAM));
  }

  /** The app's own answer for the commit, by the reader fabrikalfa runs: the newest build decides. */
  private verdict(): string {
    const slots = foldEntries(this.record(), values);
    const newest = select(slots, COMMIT, values.jobs);

    return Option.match(
      Option.flatMap(newest, ({ build }) =>
        Option.map(slots.build(build), (now) => [build, now._tag] as const),
      ),
      { onNone: () => "no check", onSome: ([build, tag]) => `${this.nameOf(build)} ${tag}` },
    );
  }

  private notice() {
    for (const each of this.asks) {
      const exit = each.fiber.pollUnsafe();

      if (!each.told && exit !== undefined && each.from.alive) {
        each.told = true;
        this.callerLog.push(`${each.name}: ${Exit.isSuccess(exit) ? "accepted" : said(exit)}`);
      }
    }
  }

  private look(event: string, open: ReadonlyArray<string>): Step {
    return {
      event,
      open,
      caller: `${this.callerLog.join(", ")} | verdict: ${this.verdict()}`,
      saved: this.record()
        .map(
          (entry) =>
            `${entry.type} ${this.nameOf(entry.id.includes("check.B") ? buildText(REQUESTS.B) : entry.id)}`,
        )
        .join(", "),
      host: this.hostLog.join(", "),
    };
  }

  /**
   * Plays one event by its name. `known` is this same step from an earlier history that began with the same events: it was looked at and checked then, so
   * it is not again. An event that is not legal now is refused, with the ones that are.
   */
  play(name: string, known?: Step): Step {
    const events = this.events();
    const event = events.get(name);

    if (event === undefined) {
      throw new Error(
        `step ${this.steps.length + 1}: "${name}" is not legal here. Legal: ${[...events.keys()].join(" | ") || "nothing"}`,
      );
    }

    event();
    this.project.dispatcher.flush();
    this.notice();
    const step = known ?? this.look(name, [...events.keys()]);
    this.steps.push(step);
    if (known === undefined) this.check(step);

    return step;
  }

  /** The rules that must hold after every event. */
  private check(step: Step) {
    const problem = (text: string) => {
      const line = `step ${this.steps.length} (${step.event}): ${text}`;
      if (!this.problems.some((each) => each.endsWith(text))) this.problems.push(line);
    };

    for (const check of ["A", "B"] as const) {
      const begun = this.begunOf(check);
      if (begun > 1) problem(`the host began ${begun} builds for ${check}`);

      for (const type of ["Requested", "Seated", "Ended"]) {
        const kept = step.saved.split(", ").filter((each) => each === `${type} ${check}`).length;
        if (kept > 1) problem(`${type} ${check} is saved ${kept} times`);
      }
    }

    // The saved ending is the host's.
    const slots = foldEntries(this.record(), values);

    for (const { ending } of slots.endings(Option.none())) {
      const want = this.nameOf(ending.build) === "A" ? "Passed" : "Failed";
      if (ending._tag !== want) problem(`${ending.build} is saved as ${ending._tag}, not ${want}`);
      if (!this.begun.includes(ending.build)) problem(`${ending.build} ended and never began`);
    }

    // While the newer check is on record, the older one's pass never answers for the commit.
    if (/Requested B/u.test(step.saved) && step.caller.endsWith("verdict: A Passed")) {
      problem("the older pass answers for the commit though a newer check is on record");
    }
  }

  begunOf(check: Check): number {
    return this.begun.filter((build) => this.nameOf(build) === check).length;
  }

  /**
   * The fair ending: from here on every call gets through and is answered, every ending is heard, every build ends and every timer fires, first come first
   * served, for at most `most` events. It answers what is still not right then. This is an assumption added to a history, not a part of it.
   */
  settle(most = 60): ReadonlyArray<string> {
    let left = most;

    for (; left > 0; left -= 1) {
      const name = this.openEvents().find(
        (each) =>
          !/^ask |^caller of|restart|never reaches|times out| lost$| fails$/u.test(each) ||
          each === "newer check fails",
      );

      if (name !== undefined) {
        this.play(name);
        continue;
      }

      const due = this.project.clock.stateUnsafe().sleeps[0]?.[0];
      if (due === undefined) break;
      this.now = Math.max(this.now, due);
      this.run(this.project, this.project.clock.setTime(this.now));
      this.notice();
      this.steps.push(this.look("(fair ending) next timer fires", []));
    }

    const last = this.look("", []);
    const wrong: Array<string> = [];
    if (left === 0) wrong.push(`not at rest after ${most} fair events`);

    for (const check of ["A", "B"] as const) {
      if (!last.saved.includes(`Requested ${check}`)) {
        // Nothing saved is right only when nobody alive asked for it.
        if (this.asks.some((each) => each.from.alive && each.name.startsWith(`ask ${check}`))) {
          wrong.push(`${check} was asked by a live caller and is not on record`);
        }
        continue;
      }
      if (this.begunOf(check) === 0) wrong.push(`${check} is on record and no build ever began`);
      if (this.bounds.endings && !last.saved.includes(`Ended ${check}`)) {
        wrong.push(`${check} has no saved ending`);
      }
    }

    return wrong;
  }

  history(): History {
    return {
      schedule: this.steps.map((each) => each.event),
      steps: this.steps,
      open: this.openEvents(),
      begun: { A: this.begunOf("A"), B: this.begunOf("B") },
      problems: this.problems,
      widths: this.widths,
    };
  }
}

const REQUEST_BUILDS = [asBuildId(buildText(REQUESTS.A)), asBuildId(buildText(REQUESTS.B))];

// ---- every order, one order, and where two part

/** Plays one explicit schedule in a new world. */
export const replay = (
  schedule: ReadonlyArray<string>,
  bounds: Bounds,
  swaps: ReadonlyArray<Swap> = [],
): Story => {
  const story = new Story(bounds, swaps);
  for (const event of schedule) story.play(event);

  return story;
};

export interface Whole {
  readonly schedule: ReadonlyArray<string>;
  readonly story: Story;
}

/**
 * Every complete history within the bounds, depth first, each from a new world: a history ends when no event is legal. Nothing is pruned or merged, so
 * two orders that lead to the same state are both run. `most` stops it early, and the answer then says so. `stop` is given every beginning of a history
 * once, in a new world of its own: a complete history holds every restart its bounds allow, and a restart can heal what would else stay stuck, so what a
 * fair ending makes of a history must be asked at every point where it could stop.
 */
export const everyHistory = (
  bounds: Bounds,
  visit: (whole: Whole) => void,
  most = Number.POSITIVE_INFINITY,
  stop?: (whole: Whole) => void,
): { readonly histories: number; readonly steps: number; readonly whole: boolean } => {
  let path: Array<{ readonly open: ReadonlyArray<string>; at: number; step?: Step }> = [];
  let histories = 0;
  let steps = 0;
  const stopHere = () => {
    if (stop === undefined) return;
    const story = new Story(bounds);
    for (const { open, at, step } of path) story.play(open[at] ?? "", step);
    stop({ schedule: path.map(({ open, at }) => open[at] ?? ""), story });
  };

  while (true) {
    if (histories >= most) return { histories, steps, whole: false };
    const story = new Story(bounds);

    const fresh = path.at(-1)?.step === undefined && path.length > 0;
    for (const each of path) each.step = story.play(each.open[each.at] ?? "", each.step);
    if (fresh) stopHere();

    for (let open = story.openEvents(); open.length > 0; open = story.openEvents()) {
      path.push({ open, at: 0, step: story.play(open[0] ?? "") });
      stopHere();
    }

    histories += 1;
    steps += path.length;
    visit({ schedule: path.map(({ open, at }) => open[at] ?? ""), story });

    while (path.length > 0 && (path.at(-1)?.at ?? 0) + 1 >= (path.at(-1)?.open.length ?? 0)) {
      path = path.slice(0, -1);
    }

    const last = path.at(-1);
    if (last === undefined) return { histories, steps, whole: true };
    last.at += 1;
    delete last.step;
  }
};

/** Plays a list of numbers as choices: each picks among the events legal then. It stops at the end of the list, or when nothing is legal. */
export const choose = (picks: ReadonlyArray<number>, bounds: Bounds): Story => {
  const story = new Story(bounds);

  for (const pick of picks) {
    const open = story.openEvents();
    if (open.length === 0) break;
    story.play(open[pick % open.length] ?? "");
  }

  return story;
};
