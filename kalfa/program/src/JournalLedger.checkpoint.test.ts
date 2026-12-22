// L18 and L19: a checkpoint that does not fit in one Ledger entry. The engine keeps a checkpoint inside the record it appends, so a record can
// fit while the record with its checkpoint does not. The record is then kept without it, and the next record tries again. They run in memory
// on every pull request, on `@kalfa/ledger/memory`.
import { expect, it } from "@effect/vitest";
import type { RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Option, Schema } from "effect";

import {
  entriesOf,
  failures,
  journalOn,
  memoryLedger,
  standIn,
  unavailable,
} from "./JournalLedger.test-support.ts";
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

// L19. Plant: write the record again without its checkpoint after any refusal or failure, and it is red on the count of appends.
it.effect.prop(
  "L19 property: only a record the Ledger called too big is written again without its checkpoint: when the append that carries the checkpoint fails, kept or not, it is sent once and the life ends unavailable; the next life goes on with every message the first one took",
  { failure: failures, size: pick([0, 7_000]), kept: pick([true, false]) },
  ({ failure: { failure }, size, kept }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const [wide, ledger] = yield* Effect.all([memoryLedger(), narrow]);
        const sent = Array.from({ length: 60 }, () => "x".repeat(size));
        const room = yield* live(pages(), journalOn(wide), sent);
        const at = checkpoints(yield* frames(wide))[0]!;
        const id = (yield* frames(wide))[at]!.id;
        // A record that does not fit was never kept, so only one that fits can be kept and lose its answer.
        const stand = standIn(ledger, {
          _tag: "Fails",
          kind: "append",
          at,
          failure,
          kept: kept && size === 0,
        });
        const first = yield* live(pages(), journalOn(stand.service), sent);

        expect(Option.isSome(unavailable(defectOf(first.exit))), "the life ends unavailable").toBe(
          true,
        );
        expect(
          stand.calls.filter((call) => call.kind === "append" && call.id === id).length,
          "the record was sent once",
        ).toBe(1);

        const next = yield* live(pages(), journalOn(ledger), ["last"]);

        expect(Exit.isSuccess(next.exit), "the next life ends well").toBe(true);
        expect(next.outputs.at(-1), "with every message it had taken").toEqual({
          page: "last",
          pages: first.outputs.length + 2,
        });
        expect(room.outputs.slice(0, first.outputs.length)).toEqual(first.outputs);
      }),
    ),
  check(8),
);
