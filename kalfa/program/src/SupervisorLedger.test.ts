// F12: the Supervisor's records on the Ledger. Each restart and stop of a supervised process is one entry on `supervisor/<process name>`, under
// the id `<tag>:<pid>.<count>`; a failed append is reported and the restart goes on. It runs in memory on every pull request, on
// `@kalfa/ledger/memory`, through the stand-in of `JournalLedger.test-support.ts`.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { Cause, Context, Effect, ErrorReporter, Layer, Option, Schema } from "effect";
import { keptRecords, peek } from "./Facts.test-support.ts";
import { Journal, Process, Program, Supervisor } from "./index.ts";
import { memoryLedger, standIn } from "./JournalLedger.test-support.ts";
import { JournalLedger, SupervisorLedger } from "./ledger.ts";
import {
  between,
  goodNames,
  makeLab,
  nameOf,
  notesOf,
  pick,
  policyOf,
  SEED,
  send,
  settle,
  untilEffect,
} from "./Process.test-support.ts";
import { Bump, bumps, bumpy, entriesOf, recordsFor, streamsOf, tee } from "./ProcessLedger.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const decodeRecord = Schema.decodeUnknownSync(Schema.toCodecJson(Supervisor.Entry));

/** The trouble a run draws: none, an append sent twice, or an append that fails, kept first or not. */
const troubles = pick(["none", "resent", "fails"] as const);

// F12. Plant: build the id from the count alone, and a second message's restart is refused `IdReused` once the count starts again; put the
// records on `processes/`, and the stream line is red; make a failed record a defect, and the restart never happens.
it.effect.prop(
  "F12 property: the Supervisor's records on the ledger: for every drawn supervised run, messages that each die a drawn number of times under a drawn policy, the entries on `supervisor/<process>` decode to the records the Supervisor was handed, in order, each under the id `<tag>:<pid>.<restarts>`; an append sent twice is kept once; an append that fails is reported as `ProgramUnavailable` with the failure, and the run goes on as with no failure",
  {
    run: bumps,
    drawn: goodNames,
    trouble: troubles,
    spot: between(0, 1_000),
    failure: pick(["Unreachable", "StorageFailed", "BadRow"] as const),
    kept: pick([true, false]),
  },
  ({ run, drawn, trouble, spot, failure, kept }) => {
    const heard: Array<Cause.Cause<unknown>> = [];
    const lab = makeLab();
    const want = recordsFor(run.deaths, run.restarts);

    return Effect.gen(function* () {
      const memory = yield* memoryLedger();
      const at = want.records.length === 0 ? 0 : spot % want.records.length;
      const ledger = standIn(
        memory,
        trouble === "resent"
          ? { _tag: "Resent", at }
          : trouble === "fails"
            ? { _tag: "Fails", kind: "append", at, failure, kept }
            : undefined,
      );
      const onLedger = Context.get(
        yield* Layer.build(SupervisorLedger.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger.service)))),
        Supervisor,
      );
      const handed = keptRecords();
      const both = tee(Context.get(yield* Layer.build(handed.layer), Supervisor), onLedger);
      const services = Layer.mergeAll(
        Journal.layerMemory,
        lab.layer,
        Process.layerMemory(),
        Layer.succeed(Supervisor, both),
      );

      yield* Effect.gen(function* () {
        const process = yield* Process;
        const name = nameOf(drawn);
        const program = Program.supervise(bumpy, { restart: policyOf(run.restarts) });

        yield* process.startChild({ name, program }, { id: "s" });

        for (const [index, deaths] of run.deaths.entries()) {
          yield* send(name, Bump.make({ label: `m-${index}`, deaths }));
        }

        const stopped = want.records.at(-1)?._tag === "stop";

        yield* untilEffect(
          peek(name),
          (pid) => (stopped ? Option.isNone(pid) : notesOf(lab.bench, "done").length === run.deaths.length),
          "the run settled",
        );
        yield* settle();
      }).pipe(Effect.provide(services));

      expect(
        handed.records.map((record) => ({
          _tag: record._tag,
          restarts: "restarts" in record ? record.restarts : undefined,
        })),
        "the run went on as with no failure: the records the policy makes",
      ).toEqual(want.records);

      const stream = SupervisorLedger.streamOf(drawn);
      const entries = yield* entriesOf(memory, stream);
      const lost = trouble === "fails" && !kept ? [at] : [];
      const expected = handed.records.filter((_, index) => !lost.includes(index));

      expect(yield* streamsOf(memory, ""), "only the process's own records stream").toEqual(
        expected.length === 0 ? [] : [stream],
      );
      expect(
        entries.map((entry) => decodeRecord(entry.body)),
        "the entries are the records handed, in order",
      ).toEqual(expected);
      expect(
        entries.map((entry) => entry.id),
        "each id is the tag, the pid and the count",
      ).toEqual(
        expected.map((record) => `${record._tag}:${record.pid}.${"restarts" in record ? record.restarts : ""}`),
      );
      expect(
        entries.map((entry) => entry.type),
        "each type is the tag",
      ).toEqual(expected.map((record) => record._tag));

      const reported = heard.flatMap((cause) =>
        cause.reasons.flatMap((reason) =>
          Cause.isFailReason(reason) && Schema.is(JournalLedger.ProgramUnavailable)(reason.error) ? [reason.error] : [],
        ),
      );

      expect(
        reported.map((error) => error.reason),
        "a failed append is heard once, with the very failure",
      ).toEqual(trouble === "fails" && want.records.length > 0 ? [ledger.given[0]] : []);
    }).pipe(
      Effect.provide(
        ErrorReporter.layer([
          ErrorReporter.make(({ cause }) => {
            heard.push(cause);
          }),
        ]),
      ),
      Effect.scoped,
    );
  },
  check(50),
);
