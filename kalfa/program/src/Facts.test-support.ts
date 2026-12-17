// What the fact laws share: a recording port that notes every fact the registry tells, a process layer over it, the ways a ready life ends
// (x), each run on the services a law hands in, the table of what each end writes, and the fact lists (l) with a plain model of the fold. Every
// helper runs in memory: the laws on the Ledger reuse the ends with their own layers.
import { Arbitrary, Effect, Exit, Fiber, Layer, Option, Queue, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Journal, Process, Program, Supervisor } from "./index.ts";
import type { Ended, Fact, Facts } from "./internal/facts.ts";
import { makeRegistry, registries, remember } from "./internal/registry.ts";
import {
  between,
  calm,
  kid,
  Lab,
  makeLab,
  nameOf,
  notesOf,
  Poke,
  pick,
  policyOf,
  runsOf,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { serviceOver } from "./Process.ts";
import { gatedPolicy } from "./Send.test-support.ts";

/** The registry under a `Process` service, or none for any other. */
const registryOf = (service: object) => registries.get(service);

type Name = typeof Process.Name.Type;

type Pid = typeof Process.Pid.Type;

type Place = typeof Process.Place.Type;

type StartAnswer = typeof Process.StartAnswer.Type;

// ---- the recording port

/** One fact as the port heard it: the process it is about and the fact. */
export interface Told {
  readonly process: string;
  readonly fact: Fact;
}

/**
 * A port that notes every fact in the order it was told, in `told`. With `hang`, a `started` is noted and then never answers, as an append whose
 * answer never comes.
 */
export const recordingFacts = (options: { readonly hang?: boolean } = {}) => {
  const told: Array<Told> = [];
  // Every fact in the order told, the policy's answers and the ends in a wait included.
  const all: Array<Told> = [];
  const facts: Facts = {
    started: (fact) =>
      Effect.sync(() => {
        told.push({ process: fact.process, fact });
        all.push({ process: fact.process, fact });
      }).pipe(Effect.andThen(options.hang === true ? Effect.never : Effect.succeedNone)),
    exited: (process, fact) =>
      Effect.sync(() => {
        told.push({ process, fact });
        all.push({ process, fact });
      }),
    decided: (process, fact) =>
      Effect.sync(() => {
        all.push({ process, fact });
      }),
  };

  return { facts, told, all };
};

/** The process service over a registry that tells `facts`, in the place `place`. */
export const layerWith = (
  facts: Facts,
  place: Place = Process.Place.make("memory"),
): Layer.Layer<Process> =>
  Layer.effect(
    Process,
    Effect.map(makeRegistry(place, facts), (registry) => serviceOver(registry)),
  );

/** A Supervisor that keeps its records in `records`, read by the law at any point. */
export const keptRecords = () => {
  const records: Array<typeof Supervisor.Entry.Type> = [];
  const layer = Layer.succeed(
    Supervisor,
    Supervisor.of({
      record: (entry) =>
        Effect.sync(() => {
          records.push(entry);
        }),
    }),
  );

  return { layer, records };
};

/**
 * The process service over the one below, noting the caller of each `startChild` that reaches it, by the child's name: the first noted is the
 * call that launched the child, since a later one gets its answer.
 */
export const notingCallers = () => {
  const callers = new Map<
    string,
    Array<{ readonly name: string; readonly pid: Pid } | undefined>
  >();

  const layer = Layer.effect(
    Process,
    Effect.map(Process, (real) => {
      const registry = registryOf(real);

      return registry === undefined
        ? real
        : remember(
            Process.of({
              ...real,
              startChild: (child, options) =>
                Effect.suspend(() => {
                  callers.set(child.name, [...(callers.get(child.name) ?? []), options.caller]);

                  return real.startChild(child, options);
                }),
            }),
            registry,
          );
    }),
  );

  return { layer, callers };
};

// ---- (x): how a ready life ends, and the two that never get ready

export const ENDS = [
  "inputEnds",
  "gentle",
  "pastShutdown",
  "unsupervisedDefect",
  "supervisedRestart",
  "pastPolicy",
  "killInWait",
  "killWhileDown",
  "scopeCloses",
  "initTyped",
  "initDies",
  "supervisedInitDies",
  "startedHangs",
] as const;

export type End = (typeof ENDS)[number];

/** The ends of a supervised child. */
export const SUPERVISED_ENDS = [
  "supervisedRestart",
  "pastPolicy",
  "killInWait",
  "killWhileDown",
  "supervisedInitDies",
] as const satisfies ReadonlyArray<End>;

const CRASH: Ended = { _tag: "defect", class: "Crash" };

/**
 * What each end writes, in order: `started` for a ready life, then the reason of its `exited`. `pastPolicy`'s second life is ready, then dies on
 * the step it runs again, so it writes its own pair; the policy's end that follows writes nothing more.
 */
export const WRITES: Record<End, ReadonlyArray<"started" | Ended>> = {
  inputEnds: ["started", { _tag: "normal" }],
  gentle: ["started", { _tag: "shutdown" }],
  pastShutdown: ["started", { _tag: "killed" }],
  unsupervisedDefect: ["started", CRASH],
  supervisedRestart: ["started", CRASH, "started", { _tag: "shutdown" }],
  pastPolicy: ["started", CRASH, "started", CRASH],
  killInWait: ["started", CRASH],
  killWhileDown: ["started", CRASH],
  scopeCloses: ["started", { _tag: "killed" }],
  initTyped: [],
  initDies: [],
  supervisedInitDies: ["started", { _tag: "shutdown" }],
  startedHangs: ["started", { _tag: "killed" }],
};

/** A program with no init whose step dies on every run, so the policy's count never starts again from zero. */
const doomed = Program.make("kid").pipe(
  Program.inputs(Poke, () =>
    Effect.flatMap(Lab, (lab) => lab.tick("doomed/step")).pipe(
      Effect.andThen(Effect.die(new Crash())),
    ),
  ),
);

class Crash extends Error {
  override readonly name = "Crash";
}

/** What one end saw: the start's answer, and for a supervised defect what the port and the records held after the death and before the wait. */
interface EndSeen {
  readonly answer: StartAnswer;
  readonly beforeWait: { readonly told: number; readonly records: number } | undefined;
}

/** The services an end runs on, but the lab: a process service, a journal and a Supervisor. */
type Services = Layer.Layer<Process | Journal | Supervisor>;

/**
 * Runs one drawn end of a child named `drawn` on `services`, built in a scope of its own so `scopeCloses` can close it. `told` reads how many
 * facts were told so far, and `records` how many records were kept, for the supervised defect's look before the wait.
 */
export const runEnd = (
  end: End,
  drawn: string,
  seconds: number,
  services: Services,
  look: { readonly told: () => number; readonly records: () => number } = {
    told: () => 0,
    records: () => 0,
  },
) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const name = nameOf(drawn);
    const scope = yield* Scope.make();
    const built = yield* Layer.buildWithScope(Layer.merge(services, lab.layer), scope);
    const run = <A, E, R extends Process | Journal | Supervisor | Lab>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.provideContext(effect, built);
    const process = yield* run(Process);
    const shutdown = `${seconds} seconds` as const;
    const poke = run(sendTo(name));
    const local = () => run(peek(name));
    let beforeWait: EndSeen["beforeWait"];
    let answer: StartAnswer;

    switch (end) {
      case "inputEnds": {
        answer = yield* run(
          process.startChild({ name, program: kid, args: calm(drawn) }, { id: "s" }),
        );
        yield* poke;
        yield* until(() => notesOf(lab.bench, "poked").length === 1, "the step ran");
        yield* run(endInput(name));
        yield* untilEffect(local(), Option.isNone, "the run ended");
        break;
      }
      case "gentle": {
        answer = yield* run(
          process.startChild({ name, program: kid, args: calm(drawn), shutdown }, { id: "s" }),
        );
        yield* poke;
        yield* until(() => notesOf(lab.bench, "poked").length === 1, "the step ran");
        yield* run(process.terminateChild(name, { id: "t" }));
        break;
      }
      case "pastShutdown": {
        answer = yield* run(
          process.startChild(
            { name, program: kid, args: calm(drawn, { hold: "never" }), shutdown },
            { id: "s" },
          ),
        );
        yield* poke;
        yield* until(
          () => notesOf(lab.bench, `${drawn}/entered`).length === 1,
          "the step is mid-way",
        );

        const stopping = yield* Effect.forkChild(run(process.terminateChild(name, { id: "t" })));

        yield* settle();
        yield* TestClock.adjust(shutdown);
        yield* Fiber.join(stopping);
        break;
      }
      case "unsupervisedDefect": {
        answer = yield* run(
          process.startChild(
            { name, program: kid, args: calm(drawn, { stepDies: 1 }) },
            { id: "s" },
          ),
        );
        yield* poke;
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
        yield* untilEffect(local(), Option.isNone, "the run ended");
        break;
      }
      case "supervisedRestart": {
        const program = Program.supervise(kid, { restart: policyOf(1, "1 minute") });

        answer = yield* run(
          process.startChild(
            { name, program, args: calm(drawn, { stepDies: 1 }), shutdown },
            { id: "s" },
          ),
        );
        yield* poke;
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
        yield* settle();
        beforeWait = { told: look.told(), records: look.records() };
        yield* TestClock.adjust("1 minute");
        yield* until(
          () => notesOf(lab.bench, "poked").length === 1,
          "the step ran again and ended",
        );
        yield* untilEffect(local(), Option.isSome, "the next life is live");
        yield* run(process.terminateChild(name, { id: "t" }));
        break;
      }
      case "pastPolicy": {
        answer = yield* run(
          process.startChild(
            { name, program: Program.supervise(doomed, { restart: policyOf(1) }), shutdown },
            { id: "s" },
          ),
        );
        yield* poke;
        yield* until(() => runsOf(lab.bench, "doomed/step") === 2, "the step died twice");
        yield* settle();
        yield* untilEffect(local(), Option.isNone, "the run ended");
        break;
      }
      case "killInWait": {
        const program = Program.supervise(kid, { restart: policyOf(1, "10 minutes") });

        answer = yield* run(
          process.startChild(
            { name, program, args: calm(drawn, { stepDies: 1 }), shutdown },
            { id: "s" },
          ),
        );
        yield* poke;
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
        yield* settle();

        const stopping = yield* Effect.forkChild(run(process.terminateChild(name, { id: "t" })));

        yield* settle();
        yield* TestClock.adjust(shutdown);
        yield* Fiber.join(stopping);
        yield* TestClock.adjust("10 minutes");
        yield* settle();
        break;
      }
      case "killWhileDown": {
        // The policy waits at a gate no one opens, so the name is down, its policy unanswered, when the kill comes.
        const program = Program.supervise(kid, { restart: gatedPolicy("yes") });

        answer = yield* run(
          process.startChild(
            { name, program, args: calm(drawn, { stepDies: 1 }), shutdown },
            { id: "s" },
          ),
        );
        yield* poke;
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
        yield* settle();

        const stopping = yield* Effect.forkChild(run(process.terminateChild(name, { id: "t" })));

        yield* settle();
        yield* TestClock.adjust(shutdown);
        yield* Fiber.join(stopping);
        yield* settle();
        break;
      }
      case "scopeCloses": {
        answer = yield* run(
          process.startChild({ name, program: kid, args: calm(drawn) }, { id: "s" }),
        );
        yield* Scope.close(scope, Exit.void);
        yield* settle();
        break;
      }
      case "initTyped": {
        answer = yield* run(
          process.startChild(
            { name, program: kid, args: calm(drawn, { initTyped: true }) },
            { id: "s" },
          ),
        );
        break;
      }
      case "initDies": {
        answer = yield* run(
          process.startChild(
            { name, program: kid, args: calm(drawn, { initDies: 1 }) },
            { id: "s" },
          ),
        );
        break;
      }
      case "supervisedInitDies": {
        const program = Program.supervise(kid, { restart: policyOf(2) });

        answer = yield* run(
          process.startChild(
            { name, program, args: calm(drawn, { initDies: 1 }), shutdown },
            { id: "s" },
          ),
        );
        yield* run(process.terminateChild(name, { id: "t" }));
        break;
      }
      case "startedHangs": {
        // The port given for this end never answers a `started`: the layer's scope closes while it is out.
        const starting = yield* Effect.forkChild(
          run(process.startChild({ name, program: kid, args: calm(drawn) }, { id: "s" })),
        );

        yield* until(() => look.told() === 1, "the started was sent");
        yield* Scope.close(scope, Exit.void);
        answer = yield* Fiber.join(starting);
        break;
      }
    }

    yield* settle();
    yield* Scope.close(scope, Exit.void);

    return { answer, beforeWait } satisfies EndSeen;
  });
};

/** A poke labelled `poked` into the child's mailbox. */
const sendTo = (name: Name) =>
  Effect.flatMap(Process, (process) => {
    const mailbox = registryOf(process)?.mailbox(name);

    return mailbox === undefined
      ? Effect.die(new Error(`no mailbox for ${name}`))
      : Queue.offer(mailbox, Poke.make({ label: "poked" }));
  });

/** Ends the child's input, as an input that ends by itself does. */
const endInput = (name: Name) =>
  Effect.flatMap(Process, (process) => {
    const mailbox = registryOf(process)?.mailbox(name);

    return mailbox === undefined
      ? Effect.die(new Error(`no mailbox for ${name}`))
      : Queue.end(mailbox);
  });

/** The live pid in this place's own table, with no call and no read of any ledger. */
export const peek = (name: Name): Effect.Effect<Option.Option<Pid>, never, Process> =>
  Effect.flatMap(Process, (process) => {
    const registry = registryOf(process);

    return registry === undefined
      ? Effect.die(new Error("the service has no registry"))
      : Effect.map(
          registry.whereis(name),
          Option.map((where) => where.pid),
        );
  });

/** The facts of one run as the law compares them with `WRITES`: `started`, or the exited's reason. */
export const writesOf = (told: ReadonlyArray<Told>): ReadonlyArray<"started" | Ended> =>
  told.flatMap(({ fact }): ReadonlyArray<"started" | Ended> =>
    fact._tag === "started" ? ["started"] : fact._tag === "exited" ? [fact.reason] : [],
  );

// ---- (l): fact lists for the fold

const PIDS = ["p-0", "p-1", "p-2", "p-3"] as const;

const PLACES = ["tab-1", "tab-2"] as const;

/** One drawn move on a stream: a start of a pid, or an end of one; an end of a pid with no `started` before it is dropped. */
const move = Arbitrary.all({
  started: pick([true, true, false]),
  pid: pick(PIDS),
  place: pick(PLACES),
  program: pick(["alpha", "beta"] as const),
  reason: pick<Ended>([{ _tag: "normal" }, { _tag: "shutdown" }, { _tag: "killed" }, CRASH]),
});

/**
 * (l) A fact list a stream can hold: 1 to 12 facts over up to 4 pids, a pid started at most once, an `exited` only after its pid's
 * `started`, at most one `exited` per pid, and, in every third list, two `started` with no `exited` between them.
 */
export const factLists: Arbitrary.Arbitrary<ReadonlyArray<Fact>> = Arbitrary.all({
  moves: Arbitrary.array(move, { minLength: 1, maxLength: 12 }),
  twin: between(0, 2),
}).pipe(
  Arbitrary.map(({ moves, twin }) => {
    const started = new Set<string>();
    const exited = new Set<string>();
    const list: Array<Fact> = [];
    const twins = [
      { started: true, pid: "p-0", place: "tab-1", program: "alpha", reason: CRASH },
      { started: true, pid: "p-1", place: "tab-2", program: "beta", reason: CRASH },
    ] as const;
    const drawn = twin === 0 ? [...twins, ...moves] : moves;

    for (const one of drawn) {
      if (one.started && !started.has(one.pid)) {
        started.add(one.pid);
        list.push({
          _tag: "started",
          pid: Process.Pid.make(one.pid),
          process: nameOf("n:0"),
          program: one.program,
          place: Process.Place.make(one.place),
          journal: "n:0#k",
        });
      } else if (!one.started && started.has(one.pid) && !exited.has(one.pid)) {
        exited.add(one.pid);
        list.push({ _tag: "exited", pid: Process.Pid.make(one.pid), reason: one.reason });
      }
    }

    return list;
  }),
);

/** The plain model of the fold: walk back from the newest fact to the newest `started`, and say it unless an `exited` of its pid came after. */
export const modelWhereis = (list: ReadonlyArray<Fact>) => {
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const fact = list[index];

    if (fact?._tag === "started") {
      const ended = list
        .slice(index + 1)
        .some((later) => later._tag === "exited" && later.pid === fact.pid);

      return ended
        ? Option.none()
        : Option.some({ pid: fact.pid, place: fact.place, program: fact.program });
    }
  }

  return Option.none();
};

export { between, pick };
