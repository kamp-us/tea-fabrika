// Research for ticket 4527, never product code. The installed workflow with its real parts: `ci`, a Ledger, the local build host's file, the
// queue process and the local code host. The test holds the edges: each reply can be lost or held, the project and the queue process can die,
// and a fake worker takes the builds. The worker and the edges keep `HostLog`, plain data that no production code reads or writes.
import { Build, BuildHost, CI, Errors, Read, Settings } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import type { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { RemoteLedger, Unreachable } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  PubSub,
  Redacted,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

// The host's own file code, by path: the package keeps it private, and the fake worker claims and records as `serve` does.
import { open as openStore } from "../../../kalfa/ci/src/local/Store.ts";
import { commands, lint, tests, world } from "./QueueProcess.test-support.ts";

export type Result = "passes" | "fails" | "is canceled";
/** A call over an edge. `tell`, `start` and `lookup` go to the build host; the others to the Ledger. */
export type Call = "tell" | "record" | "seat" | "start" | "lookup" | "ending";
/** The call never lands; it lands and its reply is lost; it lands and its reply comes late. */
export type Mode = "never" | "lost" | "held";
type Turn = Parameters<Effect.Success<typeof world>["meet"]>[0];

/** What the edges and the worker saw, by the asker's own name for a request. The model reads this and nothing else of the system. */
export interface HostLog {
  /** The requests in the order the build host first heard of each. */
  readonly heard: string[];
  /** Start calls the project sent, landed or not. */
  readonly attempts: string[];
  /** Start calls that landed. */
  readonly landed: string[];
  /** The real effects: a worker took the build and ran its commands. */
  readonly launches: { name: string; commit: CommitId; jobs: string }[];
  readonly endings: Map<string, Result>;
}

// The written contract (kalfa/ci/README.md, The values): `build:<request id>`. Not `buildFor`, which is under test.
const buildOf = (name: string) => Build.BuildId.make("build:ask" + name);
const noHost = new Errors.HostError();
const cut = new Unreachable({ cause: Redacted.make("cut") });

export const system = Effect.fnUntraced(function* (slots: number) {
  const w = yield* world;
  w.serves(commands);
  const inner = Context.get(yield* Layer.build(Memory.layer()), RemoteLedger);
  const file = yield* Layer.build(
    Local.layer({ database: w.builds, poll: Duration.seconds(1) }).pipe(
      Layer.provide(Layer.succeed(Repository, w.git)),
    ),
  );
  const real = Context.get(file, BuildHost.BuildHost);
  const store = yield* openStore(w.builds);
  const clock = yield* Clock.Clock;
  // A jittered wait leaves the test clock between two milliseconds, where a real clock never is.
  const whole = Effect.provideService(Clock.Clock, {
    ...clock,
    currentTimeMillisUnsafe: () => Math.floor(clock.currentTimeMillisUnsafe()),
    currentTimeMillis: Effect.map(clock.currentTimeMillis, Math.floor),
  });

  const log: HostLog = { heard: [], attempts: [], landed: [], launches: [], endings: new Map() };
  const events: string[] = [];
  const names = new Map<string, string>();
  const nameOf = (build: string) => names.get(build) ?? "a build nobody asked for (" + build + ")";
  const hear = (name: string) => {
    if (!log.heard.includes(name)) log.heard.push(name);
  };

  let armed: { readonly call: Call; readonly mode: Mode } | undefined;
  let held: { readonly name: string; readonly reply: Deferred.Deferred<void> }[] = [];
  /** Meets the armed fault once. */
  const meet = <A, E, R, F>(
    call: Call,
    name: string,
    effect: Effect.Effect<A, E, R>,
    lost: F,
    landed: () => void = () => {},
  ) =>
    Effect.gen(function* () {
      const mode = armed?.call === call ? armed.mode : undefined;
      if (mode) armed = undefined;
      const what = call === "start" ? name : `${call} ${name}`;
      if (mode === "never") {
        events.push(`  ${what} never reaches the host`);
        return yield* Effect.fail(lost);
      }
      const answer = yield* effect;
      landed();
      if (mode === "lost") {
        events.push(`  reply ${what} lost`);
        return yield* Effect.fail(lost);
      }
      if (mode === "held") {
        const reply = yield* Deferred.make<void>();
        held.push({ name, reply });
        events.push(`  reply ${what} held`);
        yield* Deferred.await(reply);
      }
      return answer;
    });

  const ledger = Layer.succeed(RemoteLedger, {
    ...inner,
    append: (stream, id, entry, options) => {
      const call = { Requested: "record", Seated: "seat" }[entry.type] ?? "ending";
      const body = entry.body as { readonly build?: string };
      const name = call === "record" ? id.slice("ask".length) : nameOf(body.build!);
      return meet(call as Call, name, inner.append(stream, id, entry, options), cut);
    },
  });
  const late = yield* PubSub.unbounded<BuildHost.HostBuild>();
  const host = Layer.succeed(BuildHost.BuildHost, {
    ...real,
    ...(real.ask
      ? {
          ask: (work) =>
            meet("tell", nameOf(work.build), whole(real.ask!(work)), noHost, () => {
              events.push(`  host hears ${nameOf(work.build)}`);
              hear(nameOf(work.build));
            }),
        }
      : {}),
    ...(real.lookup
      ? { lookup: (work) => meet("lookup", nameOf(work.build), real.lookup!(work), noHost) }
      : {}),
    start: (...args) => {
      const name = nameOf(args[0]);
      log.attempts.push(name);
      return meet("start", name, whole(real.start(...args)), noHost, () => {
        events.push(`  host accepts ${name}`);
        hear(name);
        log.landed.push(name);
      });
    },
    changes: Stream.merge(real.changes, Stream.fromPubSub(late)),
  });
  const values: Settings.Values = {
    classes: [Build.PriorityClass.make("high"), Build.PriorityClass.make("normal")],
    slots: Settings.SlotCount.make(slots),
    jobs: [
      { name: lint, counts: true },
      { name: tests, counts: true },
    ],
    conflicts: Settings.ConflictLimit.make(5),
  };

  /** Lets every fiber run until it waits on time or on a held reply. */
  const quiet = Effect.gen(function* () {
    for (let hop = 0; hop < 60; hop++) yield* Effect.yieldNow;
  });
  /** The fake worker takes each build that waits for one. A real one looks once a second; this one looks after each step. */
  const work = Effect.gen(function* () {
    for (const raw of yield* store.pending) {
      const request = yield* whole(store.claim(Build.BuildId.make(String(raw))));
      if (!request) continue;
      const name = nameOf(request.build);
      events.push(`  worker starts ${name}`);
      log.launches.push({ name, commit: request.commit, jobs: request.jobs.join() });
    }
  });

  let project: { readonly scope: Scope.Closeable; readonly ci: CI.CI["Service"] } | undefined;
  /** What each asker knows: nothing yet, a build id, or an error. */
  const answers = new Map<string, "waits" | "failed" | { readonly build: string }>();
  const asked = new Map<string, Build.BuildRequest>();
  const openProject = Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const context = yield* Layer.build(
      CI.layer(values, Build.Repository.make("local/try")).pipe(Layer.provide([ledger, host])),
    ).pipe(Scope.provide(scope));
    project = { scope, ci: Context.get(context, CI.CI) };
  });
  const closeProject = Effect.gen(function* () {
    yield* Scope.close(project!.scope, Exit.void);
    project = undefined;
    held = [];
    for (const [name, answer] of answers) if (answer === "waits") answers.set(name, "failed");
  });
  const send = Effect.fnUntraced(function* (name: string) {
    answers.set(name, "waits");
    yield* project!.ci.request(asked.get(name)!, Build.RequestId.make("ask" + name)).pipe(
      Effect.exit,
      Effect.tap((exit) =>
        Effect.sync(() => {
          answers.set(name, Exit.isSuccess(exit) ? { build: exit.value } : "failed");
          events.push(`  ${name}'s asker gets ${Exit.isSuccess(exit) ? "its build" : "an error"}`);
        }),
      ),
      Effect.forkIn(project!.scope),
    );
    yield* quiet;
  });

  /** Names a request and keeps what its asker asks for, before anything is sent. */
  const plan = (name: string, commit: number, klass: "high" | "normal") => {
    names.set(buildOf(name), name);
    answers.set(name, "failed");
    asked.set(
      name,
      new Build.BuildRequest({
        commit: w.commits[commit]!,
        class: Build.PriorityClass.make(klass),
      }),
    );
  };

  yield* openProject;
  let queue: Effect.Success<ReturnType<typeof w.start>> | undefined = yield* w.start();
  w.take();

  return {
    base: w.base,
    commits: w.commits,
    log,
    events,
    answers,
    buildOf,
    work,
    checks: w.all,
    enqueue: w.enqueue,
    isUp: () => project !== undefined,
    hasReply: (name: string) => held.some((each) => each.name === name),
    arm: (call: Call, mode: Mode) => {
      armed = { call, mode };
    },
    disarm: () => {
      armed = undefined;
    },
    ask: (name: string, commit: number, klass: "high" | "normal") => {
      plan(name, commit, klass);
      return send(name);
    },
    askAgain: send,
    closeProject: Effect.andThen(closeProject, quiet),
    openProject: Effect.andThen(openProject, quiet),
    wait: (seconds: number) =>
      Effect.gen(function* () {
        for (let second = 0; second < seconds; second++) {
          yield* TestClock.adjust("1 second");
          yield* quiet;
          yield* work;
        }
      }),
    /** The worker ends a build it runs, as `serve` saves it. */
    end: Effect.fnUntraced(function* (name: string, result: Result) {
      const build = buildOf(name);
      const { request } = Option.getOrThrow(yield* store.read(build));
      yield* whole(store.verified(request, request.commit));
      if (result === "is canceled") {
        yield* whole(store.cancel(build));
        yield* whole(store.beforeJob(request));
      } else
        for (const job of request.jobs) {
          const code = result === "fails" && job === tests ? 1 : 0;
          yield* whole(store.record(request, job, { _tag: "Exited", code }));
        }
      log.endings.set(name, result);
    }),
    /** A held reply comes now. Else the host's first or last word on this build is said to the project once more. */
    late: Effect.fnUntraced(function* (name: string, which: "first" | "last") {
      const waits = held.filter((each) => each.name === name);
      held = held.filter((each) => each.name !== name);
      for (const { reply } of waits) yield* Deferred.succeed(reply, undefined);
      if (waits.length === 0) {
        const said = (yield* store.after(0)).filter(
          ({ request, state }) => request.build === buildOf(name) && state._tag !== "HostWaiting",
        );
        const again = said.at(which === "first" ? 0 : -1);
        if (again) yield* PubSub.publish(late, again.state);
      }
      yield* quiet;
    }),
    /** One turn of the queue process, with a fault in it, or a new process when the last one died. Says which calls it made. */
    turn: Effect.fnUntraced(function* (plan: Turn = {}, fresh = false) {
      w.meet(plan);
      if (fresh && queue) {
        yield* queue.stop;
        queue = undefined;
      }
      let how: unknown;
      if (queue) how = yield* queue.step;
      else {
        queue = yield* w.start();
        how = queue.first;
      }
      if (how !== "waits") {
        yield* queue.stop;
        queue = undefined;
      }
      w.meet({});
      return { how, calls: w.take().calls };
    }),
    /** The build host hears of a request at once, and the project died before it kept it: its asker has to ask again. */
    hearNow: (name: string, commit: number) => {
      plan(name, commit, "normal");
      return Effect.andThen(
        whole(store.ask({ build: buildOf(name), commit: w.commits[commit]!, jobs: [lint, tests] })),
        Effect.sync(() => {
          events.push(`  host hears ${name}`);
          hear(name);
        }),
      );
    },
    /** What `ci` answers for a request. */
    says: (name: string) =>
      project!.ci.get(Read.Read.build(buildOf(name))).pipe(
        Effect.map(({ _tag }): string => _tag),
        Effect.catch(({ _tag }) => Effect.succeed(_tag as string)),
      ),
    /** The commits merged into main, one for each merge on its first-parent line: the real effects at the code host. */
    merges: Effect.gen(function* () {
      const found: number[] = [];
      let at = yield* w.head;
      while (at !== w.base) {
        const { parents } = yield* w.git.readCommit(at);
        found.unshift(w.commits.findIndex((commit) => commit === parents[1]));
        at = parents[0]!;
      }
      return found;
    }),
  };
});
export type System = Effect.Success<ReturnType<typeof system>>;
