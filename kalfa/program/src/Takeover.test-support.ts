// O4, O8 and O9: a takeover as the registry sees it, on any journal a test file hands in. A child whose journal another place opened stops here at
// its next save with the exit reason `taken_over`: no restart, one `taken_over` record, no down message, no exit signal, its name free for a fresh
// start. Two children of one program never take each other over. Each runs with `Process.layerMemory` and Effect's TestClock; the second place is
// a second open of the child's journal key on the same journal, which notes the key of every open. Nothing sends a real signal. The package names
// no app's words, so every program here is made up.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Fiber, Layer, Option, type Scope } from "effect";
import { TestClock } from "effect/testing";

import { Journal, type Opened } from "./Journal.ts";
import { exitsOf, LinkTo, startNode } from "./Links.test-support.ts";
import {
  Die,
  downsOf,
  drain,
  refsOf,
  startPid,
  target,
  targetSupervised,
  watcher,
  Watch,
} from "./Monitor.test-support.ts";
import {
  between,
  calm,
  kid,
  makeLab,
  nameOf,
  notesOf,
  open,
  pick,
  Poke,
  registryOf,
  runsOf,
  SEED,
  send,
  tracker,
} from "./Process.test-support.ts";
import { Process } from "./Process.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/**
 * A journal over `inner` that notes the key of every open, in order, and opens a key again on the same journal when a law asks: what a second
 * place does when it opens a process's journal.
 */
const spying = (inner: Layer.Layer<Journal>) => {
  const keys: Array<string> = [];
  let real: Journal["Service"] | undefined;

  const layer = Layer.effect(
    Journal,
    Effect.map(Journal, (service) => {
      real = service;

      return Journal.of({
        open: (key) =>
          Effect.suspend(() => {
            keys.push(key);

            return service.open(key);
          }),
      });
    }),
  ).pipe(Layer.provide(inner));

  /** Opens `key` again, in the caller's scope, as a second place would. */
  const again = (key: string): Effect.Effect<Opened, never, Scope.Scope> =>
    Effect.suspend(() =>
      real === undefined ? Effect.die(new Error("the journal was never built")) : real.open(key),
    );

  /** The key of the last start of `name`: its process name, `#` and its start. */
  const keyOf = (name: string): Effect.Effect<string> =>
    Effect.suspend(() => {
      const found = keys.findLast((key) => key.startsWith(`${name}#`));

      return found === undefined
        ? Effect.die(new Error(`no journal was opened for ${name}`))
        : Effect.succeed(found);
    });

  return { layer, keys, again, keyOf };
};

/** What a takeover law runs on: the spying journal over `inner`, the memory records, one place, and the lab. */
const servicesOn = (inner: Layer.Layer<Journal>) => {
  const lab = makeLab();
  const journal = spying(inner);
  const layer = Layer.mergeAll(
    journal.layer,
    SupervisorMemory.layer,
    lab.layer,
    Process.layerMemory(),
  );

  return { lab, journal, layer };
};

/** The registry under the service, with no call and no span. */
const registryIn = Effect.flatMap(Process, (process) => {
  const registry = registryOf(process);

  return registry === undefined
    ? Effect.die(new Error("the service has no registry"))
    : Effect.succeed(registry);
});

/** Yields until `observe` gives what `done` wants, up to `limit` times, then gives what it saw last: the law compares, so a red run shows it. */
const settleOn = <A, R>(
  observe: Effect.Effect<A, never, R>,
  done: (seen: A) => boolean,
  limit = 5_000,
) =>
  Effect.gen(function* () {
    let seen = yield* observe;

    for (let tick = 0; tick < limit && !done(seen); tick += 1) {
      yield* Effect.yieldNow;
      seen = yield* observe;
    }

    return seen;
  });

/** How the name's last pid ended, by the registry. */
const lastExitOf = (name: string) =>
  Effect.map(registryIn, (registry) => registry.lastExit(nameOf(name)));

/** Yields until `check` holds, or gives up quietly: the law's own lines then say what is missing. */
const waitFor = (check: () => boolean, limit = 5_000) =>
  Effect.gen(function* () {
    for (let tick = 0; tick < limit && !check(); tick += 1) {
      yield* Effect.yieldNow;
    }
  });

/** The taken-over child's ties in its old place (p): watched or not, linked to a partner that traps or not, supervised or not, owing a restart. */
const ties = Arbitrary.all({
  watched: pick([true, false]),
  linked: pick([true, false]),
  traps: pick([true, false]),
  supervised: pick([true, false]),
  owing: pick([true, false]),
});

/** The registry's takeover laws on the journal `inner` gives, each named with `kind`. */
export const takeoverOnRegistry = (kind: string, inner: () => Layer.Layer<Journal>) => {
  // O8. Plant: send `taken_over` through `exited`, and it is red, a partner ends; classify `TakenOver` as `defect`, and it is red, a watcher gets
  // a down message and supervise restarts; restart on it, and it is red, a `restart` record.
  it.effect.prop(
    `O8 property, ${kind} journal: the pid stays in the old place: for every child's ties, watched or not, linked to a partner that traps or not, supervised or not, owing a restart or not, a second open of its journal ends it here at its next save with the exit reason taken_over: no watcher gets a down message, no partner gets an exit signal or ends, a supervised child's Supervisor holds one taken_over record with its program, name and pid and no restart or stop after it, the pid is gone from this place's pid table, whereis answers none, a send fails NoProcess, and a later start of the name is a fresh start`,
    { drawn: ties },
    ({ drawn }) => {
      const { lab, journal, layer } = servicesOn(inner());
      const owing = drawn.supervised && drawn.owing;
      const watched = drawn.watched && !owing;
      const linked = drawn.linked && !owing;

      return Effect.gen(function* () {
        const name = nameOf("t");
        const program = drawn.supervised ? targetSupervised(3, "1 second") : target;
        const pid = yield* startPid({ name, program, args: { label: "t" } }, "start:t");

        if (watched) {
          yield* startPid({ name: nameOf("w"), program: watcher, args: { label: "w" } }, "start:w");
          yield* send(nameOf("w"), Watch.make({ name: "t", cut: "none" }));
          yield* waitFor(() => refsOf(lab.bench, "w").length === 1);
        }

        if (linked) {
          yield* startNode("p", { traps: drawn.traps, supervised: false });
          yield* send(nameOf("p"), LinkTo.make({ target: "t", dieOnce: false }));
          yield* waitFor(() => notesOf(lab.bench, "p/links").length === 1);
        }

        yield* send(name, Poke.make({ label: "one" }));
        yield* waitFor(() => notesOf(lab.bench, "t").length === 1);

        if (owing) {
          yield* send(name, Die.make({ key: "once" }));
          yield* settleOn(lastExitOf("t"), (seen) => seen?._tag === "restarting");
        }

        yield* journal.again(yield* journal.keyOf("t"));

        if (owing) {
          yield* TestClock.adjust("1 second");
        } else {
          yield* send(name, Poke.make({ label: "two" }));
        }

        const last = yield* settleOn(lastExitOf("t"), (seen) => seen?._tag === "taken_over");
        const records = yield* settleOn(
          Effect.flatMap(SupervisorMemory, (memory) => memory.records).pipe(Effect.orDie),
          (seen) => !drawn.supervised || seen.some((record) => record._tag === "taken_over"),
        );
        const taken = owing ? records.at(-1)?.pid : pid;

        expect(last, "the child's last pid ended taken over").toEqual({
          _tag: "taken_over",
          last: taken,
        });
        expect(
          taken === undefined ? "no pid was taken over" : (yield* registryIn).linksOf(taken),
          "the taken-over pid is gone from this place's pid table",
        ).toBeUndefined();
        expect(
          Option.isNone(yield* Effect.flatMap(Process, (process) => process.whereis(name))),
          "whereis answers none",
        ).toBe(true);

        const sent = yield* Effect.exit(
          Effect.flatMap(Process, (process) =>
            process.send(name, Poke.make({ label: "late" }), { id: "late" }),
          ),
        );

        expect(
          Exit.isFailure(sent) ? Cause.findErrorOption(sent.cause) : Option.none(),
          "a send to the name fails NoProcess",
        ).toEqual(Option.some(new Process.NoProcess({ process: name })));

        if (watched) {
          yield* drain(lab.bench, nameOf("w"), "w", "mark");
          expect(downsOf(lab.bench, "w"), "no watcher gets a down message").toEqual([]);
        }

        if (linked) {
          expect(exitsOf(lab.bench, "p"), "no partner gets an exit signal").toEqual([]);
          expect(
            Option.isSome(
              yield* Effect.flatMap(Process, (process) => process.whereis(nameOf("p"))),
            ),
            "and the partner lives",
          ).toBe(true);
        }

        expect(
          records.map((record) => [
            record._tag,
            record.process,
            record.program,
            record.pid === taken,
          ]),
          "a supervised child's records: one taken_over, last, naming it; none for a plain child",
        ).toEqual(
          drawn.supervised
            ? [
                ...(owing ? [["restart", "t", "target", false]] : []),
                ["taken_over", "t", "target", true],
              ]
            : [],
        );
        expect(taken === pid, "a child owing a restart is taken over in its next life").toBe(
          !owing,
        );

        const again = yield* Effect.flatMap(Process, (process) =>
          process.startChild({ name, program, args: { label: "t" } }, { id: "start:t:again" }),
        );

        expect(again._tag, "a later start of the name is a fresh start").toBe("started");
      }).pipe(Effect.scoped, Effect.provide(layer));
    },
    check(30),
  );

  // O9. Plant: hand out the pid before ready, and it is red.
  it.effect(
    `O9 scenario, ${kind} journal: a start taken over before it was ready: a child whose journal is opened again while its init runs answers not_started with the defect class TakenOver`,
    () => {
      // scenario: one start held inside its init; the classes of where a takeover lands are drawn in O1, through the journal's own laws.
      const { lab, journal, layer } = servicesOn(inner());

      return Effect.gen(function* () {
        const name = nameOf("k");
        const starting = yield* Effect.flatMap(Process, (process) =>
          process.startChild(
            { name, program: kid, args: calm("k", { initHold: true }) },
            { id: "start:k" },
          ),
        ).pipe(Effect.forkScoped);

        yield* waitFor(() => runsOf(lab.bench, "k/init") === 1);
        yield* journal.again(yield* journal.keyOf("k"));
        yield* open(lab.bench, "k/init");

        expect(yield* Fiber.join(starting), "the start answers not_started, taken over").toEqual({
          _tag: "not_started",
          reason: { _tag: "defect", class: "TakenOver" },
        });
      }).pipe(Effect.scoped, Effect.provide(layer));
    },
  );

  // O4. Plant: key a child's journal by its program's name, and it is red, the second child takes the first over.
  it.effect.prop(
    `O4 property, ${kind} journal: two processes of one program never take each other over: two trackers under two names, plain, one a prefix of the other's parts, or one part apart, poked in turns, each count by their own and neither ends; and one name started, ended and started again counts from 1`,
    {
      pair: pick([
        ["tracker:1", "tracker:2"],
        ["ada", "ada/scout"],
        ["ada/x", "ada/y"],
      ] as const),
      pokes: between(1, 4),
    },
    ({ pair, pokes }) => {
      const { lab, layer } = servicesOn(inner());

      return Effect.gen(function* () {
        const [first, second] = pair;

        for (const label of pair) {
          yield* startPid({ name: nameOf(label), program: tracker }, `start:${label}`);
        }

        for (let poke = 0; poke < pokes; poke += 1) {
          yield* send(nameOf(first), Poke.make({ label: first }));
          yield* send(nameOf(second), Poke.make({ label: second }));
        }

        yield* waitFor(() => pair.every((label) => notesOf(lab.bench, label).length === pokes));

        const counted = Array.from({ length: pokes }, (_, index) => index + 1);

        expect(notesOf(lab.bench, first), `${first} counts by its own`).toEqual(counted);
        expect(notesOf(lab.bench, second), `${second} counts by its own`).toEqual(counted);
        expect([yield* lastExitOf(first), yield* lastExitOf(second)], "neither ended").toEqual([
          undefined,
          undefined,
        ]);

        yield* Effect.flatMap(Process, (process) =>
          process.terminateChild(nameOf(first), { id: "end" }),
        ).pipe(Effect.orDie);
        yield* startPid({ name: nameOf(first), program: tracker }, "start:again");
        yield* send(nameOf(first), Poke.make({ label: "again" }));
        yield* waitFor(() => notesOf(lab.bench, "again").length === 1);

        expect(notesOf(lab.bench, "again"), "the name started again counts from 1").toEqual([1]);
        expect(yield* lastExitOf(second), "and the other is still not ended").toBeUndefined();
      }).pipe(Effect.scoped, Effect.provide(layer));
    },
    check(30),
  );
};
