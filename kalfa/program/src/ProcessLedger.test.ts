// F5's ledger half and F7 to F11: the facts of each life on the Ledger. A place runs its children as the memory layer does and appends each
// life's `started` and `exited` to `processes/<process name>`; `whereis` and `readRegistry` fold those streams, so a second place answers alike.
// They run in memory on every pull request, on `@kalfa/ledger/memory`, through the stand-in of `JournalLedger.test-support.ts`.
import { expect, it } from "@effect/vitest";
import { BadRow, EntryId, RemoteLedger, StorageFailed, Unreachable } from "@kalfa/ledger";
import {
  Cause,
  Deferred,
  Effect,
  ErrorReporter,
  Exit,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";

import { keptRecords, runEnd, SUPERVISED_ENDS } from "./Facts.test-support.ts";
import { Journal, Process, Program } from "./index.ts";
import { memoryLedger, standIn } from "./JournalLedger.test-support.ts";
import { JournalLedger, ProcessLedger } from "./ledger.ts";
import {
  between,
  calm,
  until,
  untilEffect,
  goodNames,
  kid,
  makeLab,
  nameOf,
  pick,
  policyOf,
  SEED,
  settle,
} from "./Process.test-support.ts";
import {
  callRuns,
  entriesOf,
  FOREIGN,
  placeOn,
  pools,
  serviceOf,
  streamsOf,
  twoPlaces,
  writeForeign,
} from "./ProcessLedger.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The id a fact must have: its tag, `:` and its pid, from the body alone. */
const idFrom = (body: unknown): string => {
  const fact = Schema.decodeUnknownSync(ProcessLedger.Fact)(body);

  return `${fact._tag}:${fact.pid}`;
};

// ---- F5, the ledger half: the journal key names a journal stream

// F5's ledger half. Plant: write the process name as `journal`, and the stream line is red: no `journal/<name>` stream exists.
it.effect.prop(
  "F5 property: the journal key on the Ledger: for every drawn supervised end on `ProcessLedger` and `JournalLedger` over one memory ledger, the stream `journal/<key>` exists for the `journal` every `started` names",
  { end: pick(SUPERVISED_ENDS), drawn: goodNames, seconds: between(1, 5) },
  ({ end, drawn, seconds }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const services = Layer.mergeAll(
        JournalLedger.layer(),
        keptRecords().layer,
        placeOn(ledger, "a"),
      ).pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger)));

      yield* runEnd(end, drawn, seconds, services);

      const started = (yield* entriesOf(ledger, ProcessLedger.streamOf(nameOf(drawn))))
        .filter((entry) => entry.type === "started")
        .map((entry) => Schema.decodeUnknownSync(ProcessLedger.Fact)(entry.body))
        .flatMap((fact) => (fact._tag === "started" ? [fact.journal] : []));
      const journals = yield* streamsOf(ledger, "journal/");

      expect(started.length, `${end}: a life was ready`).toBeGreaterThan(0);

      for (const key of started) {
        expect(journals, `${end}: journal/${key} exists`).toContain(`journal/${key}`);
      }
    }).pipe(Effect.scoped),
  check(50),
);

// ---- F7: one stream per name, kind first, ids from the pid

// F7. Plant: name the stream `<name>/processes`, and the streams line is red; build the id from the name and the revision, and the id line is
// red; give every fact the id `started`, and a second life dies on `IdReused`, so the answers differ from the model.
it.effect.prop(
  "F7 property: one stream per name, kind first, ids from the pid: for every drawn run of calls over two places on one ledger, the streams under `processes/` are exactly `processes/<name>` for each name whose `started` was sent; every pid entry's id is `started:<pid>` or `exited:<pid>` and its type its tag; each id is on its stream once; every `exited` whose pid's `started` is on the stream follows it, and one whose `started` was not kept stands alone, which the fold ignores",
  { calls: callRuns, pool: pools },
  ({ calls, pool }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const { steps, model } = yield* twoPlaces(ledger, calls, pool);

      for (const [index, step] of steps.entries()) {
        expect(step.real, `call ${index}: ${JSON.stringify(step.call)}`).toEqual(step.want);
      }

      const named = [...model.streams.keys()].map((name) => `processes/${name}`).toSorted();

      expect(yield* streamsOf(ledger, "processes/"), "one stream per name that started").toEqual(
        named,
      );
      expect(yield* streamsOf(ledger, ""), "no other stream").toEqual(named);

      for (const stream of named) {
        const all = yield* entriesOf(ledger, stream);
        expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
        const entries = all.filter((e) => e.type === "started" || e.type === "exited");
        const ids = entries.map((entry) => entry.id);

        expect(ids, `${stream}: each id is its tag and pid`).toEqual(
          entries.map((entry) => idFrom(entry.body)),
        );
        expect(
          entries.map((entry) => entry.type),
          `${stream}: each type is its tag`,
        ).toEqual(
          entries.map((entry) => Schema.decodeUnknownSync(ProcessLedger.Fact)(entry.body)._tag),
        );
        expect(new Set(ids).size, `${stream}: each id once`).toBe(ids.length);

        const texts: ReadonlyArray<string> = ids;

        for (const [at, id] of texts.entries()) {
          const started = id.replace("exited:", "started:");

          if (id.startsWith("exited:") && texts.includes(started)) {
            expect(texts.slice(0, at), `${stream}: ${id} follows its started`).toContain(started);
          }
        }
      }
    }).pipe(Effect.scoped),
  check(100),
);

// ---- F8: two places give the same answers

// F8. Plant: answer `whereis` from the local table, and place `b` misses `a`'s children; drop `program` from `Registered`, and the registry line
// is red; strip `processes` without the `/`, and `readRegistry` dies on the nested names.
it.effect.prop(
  "F8 property: two places give the same answers: for every drawn run of calls over two places on one ledger, after each call, for each name, `whereis` in place `a`, in place `b` and the model agree, with the place that ran the child; after the run, `readRegistry` lists exactly the model's live names, each with its pid, place and program, sorted by name",
  { calls: callRuns, pool: pools },
  ({ calls, pool }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const { steps, model, registry } = yield* twoPlaces(ledger, calls, pool);

      for (const [index, step] of steps.entries()) {
        for (const seen of step.after) {
          const what = `after call ${index} (${JSON.stringify(step.call)}): ${seen.name}`;

          expect(seen.a, `${what}: place a`).toEqual(seen.model);
          expect(seen.b, `${what}: place b`).toEqual(seen.model);
        }
      }

      expect(registry, "the registry, read through b").toEqual(model.registry());
    }).pipe(Effect.scoped),
  check(100),
);

// ---- F9: a resent fact gets the first answer

// F9. Plant: put a fresh UUID in each body as it is sent, and the resend is refused `IdReused`: the life dies and the answers differ.
it.effect.prop(
  "F9 property: a resent fact gets the first answer: for every drawn run of calls and a drawn append sent to the ledger twice, each id is on its stream once, the revisions run 1, 2, and on with no gap, and every answer and `whereis` equals the model's, as with no resend",
  { calls: callRuns, pool: pools, spot: between(0, 1_000) },
  ({ calls, pool, spot }) =>
    Effect.gen(function* () {
      const clean = yield* memoryLedger();
      const counted = standIn(clean);

      yield* twoPlaces(counted.service, calls, pool);

      const appends = counted.calls.filter((call) => call.kind === "append").length;

      if (appends === 0) {
        return;
      }

      const ledger = yield* memoryLedger();
      const twice = standIn(ledger, { _tag: "Resent", at: spot % appends });
      const { steps } = yield* twoPlaces(twice.service, calls, pool);

      for (const [index, step] of steps.entries()) {
        expect(step.real, `call ${index}`).toEqual(step.want);

        for (const seen of step.after) {
          expect([seen.a, seen.b], `after call ${index}: ${seen.name}`).toEqual([
            seen.model,
            seen.model,
          ]);
        }
      }

      for (const stream of yield* streamsOf(ledger, "processes/")) {
        const entries = yield* entriesOf(ledger, stream);

        expect(new Set(entries.map((entry) => entry.id)).size, `${stream}: each id once`).toBe(
          entries.length,
        );
        expect(
          entries.map((entry) => entry.revision),
          `${stream}: no gap`,
        ).toEqual(entries.map((_, index) => index + 1));
      }
    }).pipe(Effect.scoped),
  check(50),
);

// ---- F10: a failed Ledger is ProgramUnavailable

const WHERE = ["startedPlain", "startedSupervised", "whereis", "list", "read", "exited"] as const;

/** The ProgramUnavailable errors among the causes a reporter heard. */
const unavailableIn = (heard: ReadonlyArray<Cause.Cause<unknown>>) =>
  heard.flatMap((cause) =>
    cause.reasons.flatMap((reason) =>
      Cause.isFailReason(reason) && Schema.is(JournalLedger.ProgramUnavailable)(reason.error)
        ? [reason.error]
        : [],
    ),
  );

/** A Ledger failure of a drawn kind, as the stand-in makes them. */
const failureOf = (tag: "Unreachable" | "StorageFailed" | "BadRow") => {
  const cause = Redacted.make("the law's failure");

  switch (tag) {
    case "Unreachable":
      return new Unreachable({ cause });
    case "StorageFailed":
      return new StorageFailed({ cause });
    case "BadRow":
      return new BadRow({ cause });
  }
};

/** The first defect of an exit, when it failed. */
const defectOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? exit.cause.reasons.find(Cause.isDieReason)?.defect : undefined;

// F10. Plant: leave the Ledger's failure unwrapped, and the reason lines are red; retry a `BadRow`, and the sent-once line is red, a second call;
// make an `exited` failure a defect, and `terminateChild` never answers.
it.effect.prop(
  "F10 property: a failed Ledger is `ProgramUnavailable` with that failure as `reason`: on a plain child's `started`, the start answers `not_started` with the defect `ProgramUnavailable`, and no place lists it if the Ledger lost the write. A kept start recovers its pid. On a supervised child's, the life restarts and the next life's `started` lands; on a `whereis` read, the call dies with it; on `readRegistry`'s list or read, it fails typed with it; on an `exited`, the reporter hears it once, the name still ends and `terminateChild` answers; no failed call is sent again",
  {
    where: pick(WHERE),
    failure: pick(["Unreachable", "StorageFailed", "BadRow"] as const),
    kept: pick([true, false]),
    drawn: goodNames,
  },
  ({ where, failure, kept, drawn }) => {
    const heard: Array<Cause.Cause<unknown>> = [];
    const lab = makeLab();
    const reporter = ErrorReporter.layer([
      ErrorReporter.make(({ cause }) => {
        heard.push(cause);
      }),
    ]);

    return Effect.gen(function* () {
      const memory = yield* memoryLedger();
      const kind = where === "whereis" || where === "read" ? "read" : "append";
      const ledger = standIn(memory, {
        _tag: "Fails",
        kind,
        at: where === "exited" ? 3 : where === "list" ? -1 : 1,
        failure,
        kept: kept && kind === "append",
      });
      const listFailure = where === "list" ? failureOf(failure) : undefined;
      const service =
        listFailure === undefined
          ? ledger.service
          : RemoteLedger.of({ ...ledger.service, streams: () => Stream.fail(listFailure) });
      const given = () => listFailure ?? ledger.given[0];
      const process = yield* serviceOf(placeOn(service, "a"));
      const name = nameOf(drawn);
      const start = (id: string) =>
        process.startChild({ name, program: kid, args: calm(drawn) }, { id });

      switch (where) {
        case "startedPlain": {
          const result = yield* start("s");
          if (kept) {
            expect(result._tag).toBe("started");
            expect(
              (yield* entriesOf(memory, ProcessLedger.streamOf(name))).map((e) => e.type),
            ).toEqual(["starting", "started"]);
            break;
          }
          expect(result, "not started, on ProgramUnavailable").toEqual({
            _tag: "not_started",
            reason: { _tag: "defect", class: "ProgramUnavailable" },
          });

          const elsewhere = yield* serviceOf(placeOn(service, "b"));

          expect(
            yield* elsewhere.whereis(name),
            "another place sees no live process, kept or not",
          ).toEqual(Option.none());
          expect(
            yield* ProcessLedger.readRegistry.pipe(Effect.provideService(RemoteLedger, service)),
            "the registry is empty, kept or not",
          ).toEqual([]);
          break;
        }
        case "startedSupervised": {
          const program = Program.supervise(kid, { restart: policyOf(1) });
          const answer = yield* process.startChild(
            { name, program, args: calm(drawn) },
            { id: "s" },
          );

          expect(answer._tag, "the next life is ready").toBe("started");
          expect(
            Option.map(yield* process.whereis(name), (where) => where.pid),
            "its started landed",
          ).toEqual(answer._tag === "started" ? Option.some(answer.pid) : Option.none());
          break;
        }
        case "whereis": {
          yield* start("s");

          const defect = defectOf(yield* Effect.exit(process.whereis(name)));

          expect(
            Schema.is(JournalLedger.ProgramUnavailable)(defect),
            "dies ProgramUnavailable",
          ).toBe(true);
          expect(
            Schema.is(JournalLedger.ProgramUnavailable)(defect) && defect.reason,
            "with the very failure",
          ).toBe(given());
          break;
        }
        case "list":
        case "read": {
          yield* start("s");

          const exit = yield* ProcessLedger.readRegistry.pipe(
            Effect.provideService(RemoteLedger, service),
            Effect.exit,
          );
          const error = Exit.isFailure(exit)
            ? exit.cause.reasons.find(Cause.isFailReason)?.error
            : undefined;

          expect(error?._tag, "readRegistry fails typed ProgramUnavailable").toBe(
            "ProgramUnavailable",
          );
          expect(error?.reason, "with the very failure").toBe(given());
          break;
        }
        case "exited": {
          yield* start("s");
          yield* process.terminateChild(name, { id: "t" });
          yield* settle();

          const reported = unavailableIn(heard);

          expect(reported.length, "heard once").toBe(1);
          expect(reported[0]?.reason, "with the very failure").toBe(given());
          expect((yield* start("again"))._tag, "the name ended: it starts again").toBe("started");
          break;
        }
      }

      for (const call of ledger.calls.filter((one) => one.answer === failure)) {
        if (call.kind === "read") {
          expect(ledger.calls.filter((c) => c.answer === failure)).toHaveLength(1);
          continue;
        }
        expect(
          ledger.calls.filter(
            (other) =>
              other.kind === call.kind && other.stream === call.stream && other.id === call.id,
          ).length,
          `the failed ${call.kind} on ${call.stream} was sent once`,
        ).toBe(1);
      }
    }).pipe(
      Effect.provide(
        Layer.mergeAll(Journal.layerMemory, SupervisorMemory.layer, lab.layer, reporter),
      ),
      Effect.scoped,
    );
  },
  check(50),
);

// ---- F11: a foreign entry is loud

// F11. Plant: skip a body that does not decode, and the body kinds are red: `readRegistry` answers; take the stream's rest without checking it,
// and the bad suffix is red, since its body, an `exited`, decodes; skip the check that a `started` names its stream's process, and the other
// process is red.
it.effect.prop(
  "F11 property: a foreign entry is loud: for every drawn foreign entry under `processes/`, a stream whose rest is no process name or is empty, a `started` with no `journal`, a `started` whose process is not the stream's, an `exited` whose reason is `taken_over` or `noproc`, `readRegistry` dies with an `Error` that names the stream, and `whereis` of a name whose stream holds a bad body dies likewise",
  { kind: pick(FOREIGN), drawn: goodNames },
  ({ kind, drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const stream = yield* writeForeign(ledger, kind, drawn);
      const named = (exit: Exit.Exit<unknown, unknown>) => {
        const defect = defectOf(exit);

        return defect instanceof Error && defect.message.includes(stream);
      };

      expect(
        named(
          yield* ProcessLedger.readRegistry.pipe(
            Effect.provideService(RemoteLedger, ledger),
            Effect.exit,
          ),
        ),
        `readRegistry dies naming ${stream}`,
      ).toBe(true);

      if (kind !== "badSuffix" && kind !== "emptySuffix") {
        const process = yield* serviceOf(placeOn(ledger, "a"));

        expect(
          named(yield* Effect.exit(process.whereis(nameOf(drawn)))),
          `whereis dies naming ${stream}`,
        ).toBe(true);
      }
    }).pipe(Effect.scoped),
  check(50),
);

// ---- F1, amended: the read takes the four facts

// F1's ledger half, amended. Plant: leave `owed` out of the fact union, and `readRegistry` dies on the owed stream: red. Leaving it out of the
// read's types alone skips the entry and gives the same registry, so this law does not see that one.
it.effect(
  "F1 scenario, amended: `readRegistry` reads `exited { down }`, `owed` and `ended`, and lists the same live processes: a live name, one owed a restart and one ended after a no, and only the live one is listed",
  () =>
    Effect.gen(function* () {
      // scenario: three fixed streams; the fold over every list is F15's.
      const ledger = yield* memoryLedger();
      const services = Layer.mergeAll(
        Journal.layerMemory,
        keptRecords().layer,
        placeOn(ledger, "a"),
      );
      const process = yield* serviceOf(services);
      const answer = yield* process
        .startChild({ name: nameOf("a:0"), program: kid, args: calm("a") }, { id: "s" })
        .pipe(
          Effect.provide(
            Layer.mergeAll(Journal.layerMemory, makeLab().layer, SupervisorMemory.layer),
          ),
        );
      const write = (name: string, id: string, body: Schema.Json) =>
        Effect.orDie(
          ledger.append(`processes/${name}`, EntryId.make(id), {
            type: (body as { _tag: string })._tag,
            body,
          }),
        );
      const started = (name: string, pid: string) => ({
        _tag: "started",
        pid,
        process: name,
        program: "kid",
        place: "b",
        journal: `${name}#k`,
      });
      const down = (pid: string) => ({
        _tag: "exited",
        pid,
        reason: { _tag: "defect", class: "Crash" },
        down: true,
      });

      yield* write("b:0", "started:p-b", started("b:0", "p-b"));
      yield* write("b:0", "exited:p-b", down("p-b"));
      yield* write("b:0", "owed:p-b", { _tag: "owed", pid: "p-b" });
      yield* write("c:0", "started:p-c", started("c:0", "p-c"));
      yield* write("c:0", "exited:p-c", down("p-c"));
      yield* write("c:0", "ended:p-c", { _tag: "ended", pid: "p-c" });

      const registry = yield* ProcessLedger.readRegistry.pipe(
        Effect.provideService(RemoteLedger, ledger),
      );

      expect(
        registry.map((one) => one.process),
        "only the live name",
      ).toEqual(["a:0"]);
      expect(answer._tag, "the live one started").toBe("started");
    }).pipe(Effect.scoped),
);

it.effect.prop(
  "N5 property: a finishing flow records one normal exit and waits for owned children before release",
  { drawn: goodNames, count: between(1, 3) },
  ({ drawn, count }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const p = yield* serviceOf(placeOn(ledger, "host"));
      const name = nameOf(drawn);
      const other = nameOf(drawn + "/service");
      const hold = yield* Deferred.make<void>();
      let asked = 0;
      const worker = Program.make("worker").pipe(
        Program.inputs(Process.Exit, function* () {
          asked++;
          yield* Deferred.await(hold);
        }),
      );
      const flow = Program.make("flow").pipe(Program.inputs(Schema.Int, () => Process.finish));
      const spec = { name, program: flow, role: "flow" } as const;
      const first = yield* p.startChild(spec, { id: "first" });
      const service = yield* p.startChild({ name: other, program: worker }, { id: "service" });
      if (first._tag !== "started" || service._tag !== "started") return yield* Effect.die("start");
      const caller = { name, pid: first.pid };
      for (let i = 0; i <= count; i++) {
        const child = i === count ? other : nameOf(drawn + "/" + i);
        const start = yield* p.startChild(
          { name: child, program: worker },
          { id: "member-" + i, caller },
        );
        expect(start._tag).toBe(i === count ? "already_started" : "started");
      }
      yield* p.send(name, count, { id: "last" });
      yield* until(() => asked === 1, "child stopping");
      expect((yield* p.startChild(spec, { id: "early" }))._tag).toBe("already_present");
      yield* Deferred.succeed(hold, undefined);
      const history = entriesOf(ledger, ProcessLedger.streamOf(name));
      yield* untilEffect(
        history,
        (entries) => entries.some((e) => e.type === "released"),
        "flow released",
      );
      const facts = yield* history;
      expect(
        facts.filter((e) => e.type === "exited" || e.type === "owed").map((e) => e.body),
      ).toEqual([{ _tag: "exited", pid: first.pid, reason: { _tag: "normal" } }]);
      expect(asked).toBe(count);
      expect(Option.getOrThrow(yield* p.whereis(other)).pid).toBe(service.pid);
      expect((yield* p.startChild(spec, { id: "again" }))._tag).toBe("started");
    }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped),
  check(6),
);
