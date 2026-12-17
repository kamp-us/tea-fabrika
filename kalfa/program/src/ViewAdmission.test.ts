// V7 to V9 and V17: the inbox admission. They run in memory on every pull request, on `@kalfa/ledger/memory` with the admission in its list, which runs
// the same step 11 code as the Ledger object; V8 runs one real registry over the same ledger.
import { expect, it } from "@effect/vitest";
import { AdmissionRefused, defaults, EntryId, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Arbitrary, Cause, Context, Effect, Exit, Layer, Option, Schema } from "effect";

import { Process } from "./index.ts";
import { JournalLedger, ProcessLedger } from "./ledger.ts";
import * as ProgramView from "./view.ts";
import {
  bodiesOf,
  cases,
  countOf,
  DEFAULT_PAGE,
  fittingBodies,
  newestProgram,
  readsBody,
  STREAMS,
  type StreamKind,
  streamOf,
  writeFacts,
  writeLongFacts,
} from "./ViewAdmission.test-support.ts";
import {
  between,
  board,
  check,
  otherBoard,
  pick,
  PROGRAMS,
  quiet,
  supervisedBoard,
  watch,
} from "./ViewPrograms.test-support.ts";

const KEY = "@kalfa/program/view/InboxAdmission";

/** A new memory ledger with the inbox admission over `programs`, as its `RemoteLedger`. */
const admittedLedger = (
  programs: ReadonlyArray<Parameters<typeof ProgramView.admissions>[0][number]>,
) => {
  const admitted = ProgramView.admissions(programs);

  return MemoryLedger.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer));
};

const ledgerOf = (layer: Layer.Layer<RemoteLedger>) =>
  Effect.map(Layer.build(layer), (built) => Context.get(built, RemoteLedger));

const isRefused = Schema.is(AdmissionRefused);

// V7. Plant: answer `Result.void` always; decode with `Schema.Unknown`; pick the first listed program instead of the named one; take the
// oldest `started` (red on the reused name); check every stream (red on `journal/`); test the prefix without the slash (red on `inboxes/`);
// drop the timeout step (red on the `timeout` body); let a name with no `started` in; skip an entry no fact reads (red on the mixed
// history).
it.effect.prop(
  "V7 property: on the memory ledger with `admissions(programs)`, for every drawn list of programs, facts history (c) and name, an append of every body kind (b) to every stream kind (d) is placed exactly when the stream is not under `inbox/`, or every entry of the facts stream reads as a fact and the newest `started` names a listed program whose inputs codec reads the body and the body is no timeout; every refusal is `AdmissionRefused` keyed `@kalfa/program/view/InboxAdmission`, and the stream's head does not move",
  { drawn: cases },
  ({ drawn }) =>
    Effect.gen(function* () {
      const listed = drawn.listed.map(
        (name) => PROGRAMS.find((one) => one.name === name)?.program ?? board,
      );
      const ledger = yield* ledgerOf(admittedLedger(listed));
      const newest = newestProgram(drawn.facts);

      yield* writeFacts(ledger, drawn.name, drawn.facts);

      // The facts stream comes last: a body placed there is no fact, and would change every later answer.
      const streams: ReadonlyArray<StreamKind> = [
        ...STREAMS.filter((kind) => kind !== "processes"),
        "processes",
      ];
      let n = 0;

      for (const kind of streams) {
        for (const body of bodiesOf(drawn.fitting)) {
          const stream = streamOf(kind, drawn.name);
          const before = yield* countOf(ledger, stream);

          n += 1;

          const exit = yield* Effect.exit(
            ledger.append(stream, EntryId.make(`press-${n}`), { type: "press", body: body.json }),
          );
          const after = yield* countOf(ledger, stream);
          const placed =
            !stream.startsWith("inbox/") ||
            (Option.isSome(newest) &&
              drawn.listed.some((name) => name === newest.value) &&
              readsBody(newest.value, body.json));
          const seen = `${stream} ${body.kind} ${JSON.stringify(body.json)} ${JSON.stringify(drawn.facts)} ${drawn.listed.join(",")}`;

          expect(Exit.isSuccess(exit), `placed: ${seen}`).toBe(placed);

          if (Exit.isFailure(exit)) {
            const error = Cause.findErrorOption(exit.cause);

            expect(
              Option.isSome(error) && isRefused(error.value),
              `an admission's refusal: ${seen}`,
            ).toBe(true);
            expect(
              Option.isSome(error) && isRefused(error.value) && error.value.admission,
              `the key: ${seen}`,
            ).toBe(KEY);
            expect(after, `the head did not move: ${seen}`).toBe(before);
          } else {
            expect(after, `one entry more: ${seen}`).toBe(before + 1);
          }
        }
      }
    }).pipe(Effect.scoped),
  check(200),
);

const place = Process.Place.make("a");

// V8. Plant: read facts from `process/<name>` (the prefix the registry does not write), and the fitting line is red; keep a second copy of the
// prefix in the view and change it, and the fitting line is red.
it.effect(
  "V8 scenario: with `ProcessLedger.layer({ place })` and `admissions([board, watch, quiet])` over one memory ledger and a started child `board-1`, a fitting press to `inbox/board-1` is placed, a forged one is refused, and a press to `inbox/nobody` is refused",
  () =>
    // scenario: one real registry run, so the facts are the ones the registry writes; generated inputs are V7's.
    Effect.gen(function* () {
      const ledger = yield* ledgerOf(admittedLedger([board, watch, quiet]));
      const services = Layer.mergeAll(JournalLedger.layer(), ProcessLedger.layer({ place })).pipe(
        Layer.provide(Layer.succeed(RemoteLedger, ledger)),
      );
      const built = yield* Layer.build(services);
      const started = yield* Context.get(built, Process)
        .startChild({ name: Process.Name.make("board-1"), program: board }, { id: "start-1" })
        .pipe(Effect.provideContext(built));

      expect(started._tag, "the child started").toBe("started");

      const press = (stream: string, id: string, body: Schema.Json) =>
        Effect.exit(ledger.append(stream, EntryId.make(id), { type: "press", body }));
      const fitting = yield* press("inbox/board-1", "p-1", { _tag: "open", issue: 3 });
      const forged = yield* press("inbox/board-1", "p-2", { _tag: "deleteAll" });
      const nobody = yield* press("inbox/nobody", "p-3", { _tag: "refresh" });

      expect(Exit.isSuccess(fitting), "a fitting press is placed").toBe(true);
      expect(Exit.isFailure(forged), "a forged press is refused").toBe(true);
      expect(Exit.isFailure(nobody), "a press to a name with no program is refused").toBe(true);
    }).pipe(Effect.scoped),
);

// V9. Plant: let the last program of a name win, and the two-programs line is red.
it.effect(
  "V9 scenario: `admissions` of two different programs named alike dies when the layer is built, naming the name; one program listed twice, or beside its supervised self, builds",
  () =>
    // scenario: the build either dies or not; no generated input changes what two programs of one name are.
    Effect.gen(function* () {
      const clash = yield* Effect.exit(Layer.build(admittedLedger([board, otherBoard])));
      const twice = yield* Effect.exit(
        Layer.build(admittedLedger([board, board, supervisedBoard])),
      );

      expect(
        Exit.isFailure(clash) && Cause.hasDies(clash.cause),
        "two programs of one name die",
      ).toBe(true);
      const defect = Exit.isFailure(clash) ? Cause.squash(clash.cause) : undefined;

      expect(defect instanceof Error && defect.message, "the defect names the name").toContain(
        "board",
      );
      expect(Exit.isSuccess(twice), "one program listed twice builds").toBe(true);
    }).pipe(Effect.scoped),
);

// V17. Plant: read the first page of the facts stream only (drop `next`), and an older `started`, of a program no list holds, decides: the fitting
// body is refused; end the walk on a page with no entry (the quiet run), and the same older `started` decides.
it.effect.prop(
  "V17 property: on the memory ledger with `admissions(programs)` at the default limit, over a facts stream whose newest `started` lies past its first page and past at least one whole page that holds no `started`, an append of every body kind (b) to the name's inbox is placed exactly when the newest `started`'s program reads it and it is no timeout",
  {
    drawn: Arbitrary.all({
      newest: pick(["board", "watch"] as const),
      lives: between(DEFAULT_PAGE, 2 * DEFAULT_PAGE),
      quiet: between(2 * DEFAULT_PAGE - 1, 3 * DEFAULT_PAGE),
    }).pipe(
      Arbitrary.flatMap((drawn) =>
        fittingBodies(drawn.newest).pipe(Arbitrary.map((fitting) => ({ ...drawn, fitting }))),
      ),
    ),
  },
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* ledgerOf(admittedLedger([board, watch, quiet]));
      const name = "board-1";

      yield* writeLongFacts(ledger, name, drawn.lives, drawn.quiet, drawn.newest);

      for (const [n, body] of bodiesOf(drawn.fitting).entries()) {
        const exit = yield* Effect.exit(
          ledger.append(`inbox/${name}`, EntryId.make(`press-${n}`), {
            type: "press",
            body: body.json,
          }),
        );

        expect(
          Exit.isSuccess(exit),
          `${drawn.lives} lives and ${drawn.quiet} quiet rows before ${drawn.newest}, ${body.kind} ${JSON.stringify(body.json)}`,
        ).toBe(readsBody(drawn.newest, body.json));
      }
    }).pipe(Effect.scoped),
  check(50),
);
