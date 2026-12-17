// O13: the open count's wrapper keeps the fenced journal's word to its caller. The engine sees only its own records, numbered 1 to n, so a
// write the engine sends with any head but the one it last saw through this life is refused as a conflict and writes nothing, as a fenced
// journal must, even though the log's real head counts the opens too. It runs on the memory text journal, one open, one life.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";

import { between, SEED } from "../laws/support.test-support.ts";
import { memoryText } from "./journal.ts";
import { claim, owned } from "./owned.ts";

const STREAM = "journal/fenced";
const KEY = JSON.stringify([STREAM, "log"]);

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
      const memory = memoryText();
      const open = await claim(memory, STREAM, "only", (call) => call());
      const journal = owned(memory, STREAM, "fenced", open);
      const landed: Array<string> = [];
      await journal.read(KEY, 0);

      let seen = 0;

      for (const [index, off] of drawn.entries()) {
        const record = `record ${index}`;
        const expected = seen + off;
        const answer = await journal.appendFenced(KEY, [record], expected);

        if (off === 0) {
          expect(answer, `append ${index}, sent with the head the engine saw, lands`).toEqual({
            _tag: "appended",
            head: landed.length + 1,
            entries: [{ seq: landed.length + 1, record }],
          });
          landed.push(record);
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
          const read = await journal.read(KEY, 0);

          expect(
            read._tag === "read" ? read.head : undefined,
            `a read after append ${index} sees the engine's head`,
          ).toBe(landed.length);
        }
      }

      const all = await journal.read(KEY, 0);

      expect(all, "the log holds exactly the appends that landed, numbered 1 to n").toEqual({
        _tag: "read",
        head: landed.length,
        entries: landed.map((record, index) => ({ seq: index + 1, record })),
      });
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
