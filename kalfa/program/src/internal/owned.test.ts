// O13: the open count's wrapper keeps the fenced journal's word to its caller. The engine sees only its own records, numbered 1 to n, so a
// write the engine sends with any head but the one it last saw through this life is refused as a conflict and writes nothing, as a fenced
// journal must, even though the log's real head counts the opens too. It runs on the memory text journal, one open, two lives.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";

import { between, pick, SEED } from "../laws/support.test-support.ts";
import { memoryText } from "./journal.ts";
import { claim, owned } from "./owned.ts";

const STREAM = "journal/fenced";
const KEY = JSON.stringify([STREAM, "log"]);

/** The real revisions each life asked for, before the engine sees its own numbering. */
const observed = () => {
  const memory = memoryText();
  const reads: Array<number> = [];
  const journal: typeof memory = {
    ...memory,
    read: (target, after) => {
      reads.push(after);
      return memory.read(target, after);
    },
  };
  return { journal, reads };
};

/** Each append of a run: how far its head is from the one the engine last saw. */
const offsets = Arbitrary.array(between(-2, 2), { minLength: 1, maxLength: 12 });

/** After each append, whether the engine reads its log again (1) or not (0). */
const rereads = Arbitrary.array(between(0, 1), { minLength: 12, maxLength: 12 });

// O13. Plant: drop the wrapper's check of the engine's head, and an append sent with a head off by one lands: red.
it.effect.prop(
  "O13 property: a write is fenced on the engine's own head: for every run of appends, each sent with the head the engine last saw or one off by 1 or 2, and reads between them, an append lands only when its head is the one the engine saw, any other is a conflict that names it and writes nothing, and the log reads back exactly the appends that landed, numbered 1 to n, after the open",
  { drawn: offsets, readAfter: rereads },
  ({ drawn, readAfter }) =>
    Effect.promise(async () => {
      const { journal: memory, reads } = observed();
      const open = await claim(memory, STREAM, "only", (call) => call());
      const journal = owned(memory, STREAM, "fenced", open);
      const landed: Array<string> = [];
      const second = owned(memory, STREAM, "fenced", open);
      await expect(journal.appendFenced(KEY, ["early"], 0)).rejects.toThrow();
      await journal.read(KEY, Number.MAX_SAFE_INTEGER);
      await second.read(KEY, 0);
      expect(reads).toEqual([0, 1, 1]);

      const expectedRead = (after: number) => ({
        _tag: "read",
        head: landed.length,
        entries: landed
          .map((record, index) => ({ seq: index + 1, record }))
          .filter((entry) => entry.seq > after),
      });

      let seen = 0;

      for (const [index, off] of [0, ...drawn].entries()) {
        const records = [`record ${index}`, `next ${index}`] as const;
        const expected = seen + off;
        const answer = await journal.appendFenced(KEY, records, expected);

        if (off === 0) {
          expect(answer, `append ${index}, sent with the head the engine saw, lands`).toEqual({
            _tag: "appended",
            head: landed.length + records.length,
            entries: records.map((record, i) => ({ seq: landed.length + i + 1, record })),
          });
          landed.push(...records);
          seen = landed.length;
        } else {
          expect(
            answer,
            `append ${index}, sent with head ${expected} while the engine saw ${seen}, conflicts`,
          ).toEqual({
            _tag: "journal_conflict",
            expected,
            head: seen,
          });
        }

        if (readAfter[index] === 1) {
          expect(await journal.read(KEY, index)).toEqual(expectedRead(index));
          expect(reads.at(-1)).toBe(landed.length + 1);
        }
      }

      for (const after of [Number.MAX_SAFE_INTEGER, seen - 1, 0, -1, 1.5, seen]) {
        expect(await journal.read(KEY, after)).toEqual(expectedRead(after));
        expect(reads.at(-1)).toBe(landed.length + 1);
        expect(await second.read(KEY, after)).toEqual(expectedRead(after));
        expect(reads.at(-1)).toBe(after === Number.MAX_SAFE_INTEGER ? 1 : landed.length + 1);
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

const opened = (count: number, id: string | number) =>
  JSON.stringify({ record: { _tag: "opened", count, id } });

it.effect.prop(
  "O15 property: a suffix hides valid opens and transfers ownership, or fails at the same real revision on every read",
  { prior: between(1, 5), kind: pick(["valid", "bad id", "zero", "repeat", "gap"] as const) },
  ({ prior, kind }) =>
    Effect.promise(async () => {
      const { journal: memory, reads } = observed();
      for (let count = 1; count < prior; count += 1) {
        await claim(memory, STREAM, String(count), (call) => call());
      }
      const open = await claim(memory, STREAM, "mine", (call) => call());
      const journal = owned(memory, STREAM, "fenced", open);
      await journal.read(KEY, 0);
      await journal.appendFenced(KEY, ["first"], 0);
      const next = prior + 1;
      const counts = { "bad id": next + 1, zero: 0, repeat: next, gap: next + 2 };
      const suffix = kind === "valid" ? [] : [opened(counts[kind], kind === "bad id" ? 42 : "bad")];
      await memory.appendFenced(KEY, ["second", opened(next, "rival"), ...suffix], prior + 1);

      if (kind === "valid") {
        expect(await journal.read(KEY, 1)).toEqual({
          _tag: "read",
          head: 2,
          entries: [{ seq: 2, record: "second" }],
        });
        await expect(journal.appendFenced(KEY, ["late"], 2)).rejects.toMatchObject({
          _tag: "TakenOver",
          open: prior,
          newest: next,
        });
      } else {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          await expect(journal.read(KEY, 0)).rejects.toThrow(
            new RegExp(`${STREAM}.*\\b${prior + 4}\\b`),
          );
          expect(() => journal.check()).not.toThrow();
          // A wrong expected head reveals the engine count without writing.
          expect(await journal.appendFenced(KEY, ["probe"], -1)).toEqual({
            _tag: "journal_conflict",
            expected: -1,
            head: 1,
          });
        }
      }
      expect(reads.at(-1)).toBe(prior + 1);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
