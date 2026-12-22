// L18 to L20: a checkpoint that does not fit in one Ledger entry. The engine keeps a checkpoint inside the record it appends, so a record can
// fit while the record with its checkpoint does not. The record is then kept without it, and the next record tries again. They run in memory
// on every pull request, on `@kalfa/ledger/memory`.
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  BadEntry,
  BadRow,
  IdReused,
  RemoteLedger,
  Revision,
  RevisionConflict,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Option, Redacted, Schema } from "effect";

import { entriesOf, journalOn, memoryLedger, unavailable } from "./JournalLedger.test-support.ts";
import { between, defectOf, live, pick, SEED } from "./laws/support.test-support.ts";
import * as Program from "./Program.ts";
import * as State from "./State.ts";

const Page = State.make("page", { schema: Schema.String, defaultValue: () => "" });
const Pages = State.make("pages", { schema: Schema.Finite, defaultValue: () => 0 });

/** Each message replaces the page and counts it, so the state's size goes up and down as a law asks. */
const pages = Program.make("pages").pipe(
  Program.inputs(Schema.String, function* (page) {
    yield* Page.set(page);
    yield* Pages.update((n) => n + 1);
  }),
  Program.outputs(Schema.Struct({ page: Schema.String, pages: Schema.Finite }), function* () {
    return { page: yield* Page, pages: yield* Pages };
  }),
);

/** An entry here holds 30,000 bytes. A record keeps the page up to three times, a checkpoint many more. */
const LIMIT = 30_000;
const narrow = memoryLedger({ limits: { bytes: LIMIT } });

/** A page of `size` bytes as JSON keeps them: one, two or three bytes to a character, or six for a control character. */
const pageOf = ({ size, text }: { readonly size: number; readonly text: string }) =>
  text.repeat(Math.floor(size / (new TextEncoder().encode(JSON.stringify(text)).length - 2)));
const page = Arbitrary.all({
  size: between(0, 7_000),
  text: pick(["x", "ğ", "名", "\u0001"]),
}).pipe(Arbitrary.map(pageOf));

/**
 * From just under one checkpoint to past two: a plain message makes two of the hundred records that call for one. The count is drawn on its
 * own, since an array of a drawn length stays at its shortest.
 */
const messages = Arbitrary.all({
  count: between(45, 110),
  pages: Arbitrary.array(page, { minLength: 110, maxLength: 110 }),
}).pipe(Arbitrary.map(({ count, pages }) => pages.slice(0, count)));

const Frame = Schema.Struct({
  record: Schema.Struct({ state: Schema.optionalKey(Schema.Json) }),
  anchor: Schema.optionalKey(Schema.Json),
  snapshot: Schema.optionalKey(Schema.Json),
});
const frames = (ledger: RemoteLedger["Service"]) =>
  Effect.map(entriesOf(ledger, "journal/pages"), (entries) =>
    [...entries].map(({ id, type, body }) => ({
      id,
      type,
      ...Schema.decodeUnknownSync(Frame)(body),
    })),
  );
type Frames = Effect.Success<ReturnType<typeof frames>>;

const checkpoints = (found: Frames) =>
  found.flatMap(({ anchor }, index) => (anchor === undefined ? [] : [index]));
/** The kind of each record and the state it left. The ids of messages and opens are random. */
const records = (found: Frames) => found.map(({ type, record }) => ({ type, state: record.state }));

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// L18. Plant: let the refusal through, and it is red on the first life; write every checkpoint's record without it, and it is red on the
// checkpoints.
it.effect.prop(
  "L18 property: a checkpoint that does not fit is skipped, and the next record tries again: over pages of any size that fit in a record, a life on a ledger with a small entry limit shows what a life with room shows and keeps the same records, and so does the life after it; the last page fits with a checkpoint, so one is kept once a hundred records call for it",
  { sent: messages, next: Arbitrary.array(page, { minLength: 1, maxLength: 3 }) },
  ({ sent, next }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const [wide, small] = yield* Effect.all([memoryLedger(), narrow]);
        const all = [...sent, "", ""];
        const run = (ledger: RemoteLedger["Service"], from: ReadonlyArray<string>) =>
          live(pages(), journalOn(ledger), from);
        const room = yield* run(wide, all);
        const tight = yield* run(small, all);

        expect(Exit.isSuccess(tight.exit), "the life ends well").toBe(true);
        expect(tight.outputs, "and shows the same").toEqual(room.outputs);

        const [inRoom, inTight] = yield* Effect.all([frames(wide), frames(small)]);

        expect(records(inTight), "and keeps the same records").toEqual(records(inRoom));
        // The last page is empty, so the fiftieth message or a later one always leaves a checkpoint that fits.
        for (const found of [inRoom, inTight])
          expect(checkpoints(found).length > 0, "a checkpoint is kept once one fits").toBe(
            all.length >= 50,
          );

        const again = yield* run(small, next);

        expect(Exit.isSuccess(again.exit), "the next life ends well").toBe(true);
        expect(again.outputs, "and goes on from the same state").toEqual(
          (yield* run(wide, next)).outputs,
        );
      }),
    ),
  check(10),
);

/** The answers a Ledger gives an append besides `TooBig`: what it refused, and what failed. */
const answers = {
  AdmissionRefused: () => new AdmissionRefused({ admission: "test", reason: "no" }),
  IdReused: () => new IdReused({}),
  BadEntry: () => new BadEntry({ part: "entry" }),
  RevisionConflict: () =>
    new RevisionConflict({ expected: Revision.make(0), actual: Revision.make(1) }),
  Unreachable: () => new Unreachable({ cause: Redacted.make("down") }),
  StorageFailed: () => new StorageFailed({ cause: Redacted.make("down") }),
  BadRow: () => new BadRow({ cause: Redacted.make("down") }),
};
const failed = (tag: keyof typeof answers) =>
  tag === "Unreachable" || tag === "StorageFailed" || tag === "BadRow";

/** Every answer, with the entry kept or not. A refusal never keeps it. Each runs every time: a draw can miss one. */
const cases = (
  [
    "AdmissionRefused",
    "IdReused",
    "BadEntry",
    "RevisionConflict",
    "Unreachable",
    "StorageFailed",
    "BadRow",
  ] as const
).flatMap((tag) =>
  (failed(tag) || tag === "RevisionConflict" ? [false, true] : [false]).map((kept) => ({
    tag,
    kept,
  })),
);

/**
 * `ledger` with one wrong answer: to the first append that carries a checkpoint, or to the first append after a `TooBig`. `kept` keeps the
 * entry and loses its answer. `sent` has the id of the append answered so and each send of that id, with or without its checkpoint.
 */
const answering = (
  ledger: RemoteLedger["Service"],
  where: "with a checkpoint" | "after a TooBig",
  tag: keyof typeof answers,
  kept: boolean,
) => {
  const appends: Array<{ readonly id: string; readonly checkpoint: boolean }> = [];
  let tooBig = false;
  let id: string | undefined;
  const service = RemoteLedger.of({
    ...ledger,
    append: (stream, key, entry, options) =>
      Effect.suspend(() => {
        const checkpoint = Schema.decodeUnknownSync(Frame)(entry.body).anchor !== undefined;
        const real = ledger.append(stream, key, entry, options);

        appends.push({ id: key, checkpoint });
        if (id === undefined && (where === "with a checkpoint" ? checkpoint : tooBig)) {
          id = key;
          return Effect.andThen(kept ? real : Effect.void, Effect.fail(answers[tag]()));
        }
        return Effect.tapError(real, (error) =>
          Effect.sync(() => {
            tooBig ||= error._tag === "TooBig";
          }),
        );
      }),
  });
  return { service, sent: () => appends.filter((append) => append.id === id) };
};

/** A life ends as the Ledger answered: a failure as unavailable, a refusal as itself. A conflict is read again and the life goes on. */
const endsAs = (tag: keyof typeof answers, exit: Exit.Exit<unknown, unknown>) => {
  if (tag === "RevisionConflict")
    return expect(Exit.isSuccess(exit), "a conflict is decided again").toBe(true);
  const defect = defectOf(exit);
  const reason = Option.getOrUndefined(unavailable(defect))?.reason;
  expect(failed(tag) ? reason : defect, "the life ends with the answer").toMatchObject({
    _tag: tag,
  });
};

/** The next life has every message the first one took. */
const goesOn = Effect.fnUntraced(function* (ledger: RemoteLedger["Service"], shown: number) {
  const next = yield* live(pages(), journalOn(ledger), ["last"]);

  expect(Exit.isSuccess(next.exit), "the next life ends well").toBe(true);
  return expect(next.outputs.at(-1), "with every message it had taken").toEqual({
    page: "last",
    pages: shown,
  });
});

// L19. Plant: write the record again without its checkpoint after any other refusal or failure, and it is red on how the life ends; after a
// conflict, and it is red on the record that goes out without its checkpoint.
it.effect.each(cases)(
  "L19 $tag, kept $kept: only a record the Ledger called too big is written again without its checkpoint: after any other answer to the append that carries the checkpoint, kept or not, the record never goes out without it; a conflict is decided again and every other answer ends the life, and the next life goes on with every message the first one took",
  ({ tag, kept }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* narrow;
        const sent = Array.from({ length: 52 }, () => "x".repeat(100));
        const stand = answering(ledger, "with a checkpoint", tag, kept);
        const first = yield* live(pages(), journalOn(stand.service), sent);

        endsAs(tag, first.exit);
        expect(
          stand.sent().every(({ checkpoint }) => checkpoint),
          "it never goes out without its checkpoint",
        ).toBe(true);
        if (tag !== "RevisionConflict") expect(stand.sent().length, "it is sent once").toBe(1);
        yield* goesOn(ledger, tag === "RevisionConflict" ? 53 : first.outputs.length + 2);
      }),
    ),
);

// L20. Plant: send the record without its checkpoint again when it fails, or answer that failure as an unknown error, and it is red on how
// the life ends.
it.effect.each(cases)(
  "L20 $tag, kept $kept: the record written without its checkpoint is a save like any other: when it fails, kept or not, or is refused, it is sent once and the life ends with that answer; a conflict is read and decided again; the next life goes on with every message the first one took",
  ({ tag, kept }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* narrow;
        const sent = Array.from({ length: 52 }, () => "x".repeat(7_000));
        const stand = answering(ledger, "after a TooBig", tag, kept);
        const first = yield* live(pages(), journalOn(stand.service), sent);

        endsAs(tag, first.exit);
        expect(
          stand.sent().filter(({ checkpoint }) => !checkpoint).length,
          "it is sent once, and once more only after a conflict that kept nothing",
        ).toBe(tag === "RevisionConflict" && !kept ? 2 : 1);
        yield* goesOn(ledger, tag === "RevisionConflict" ? 53 : first.outputs.length + 2);
      }),
    ),
);
