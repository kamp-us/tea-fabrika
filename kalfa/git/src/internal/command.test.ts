// F33: how a command keeps the first bytes of a stream (ticket 2847). The fold keeps the chunks it is given, the last one as a `subarray` of
// it, and joins them once at the end, so no byte is copied on each chunk; past the cap every chunk is read and dropped.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { joined } from "./bytes.ts";
import { firstBytes, type Firsts } from "./command.ts";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** Each chunk on a buffer of its own, as a stream gives them. */
const fresh = (drawn: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<Uint8Array> =>
  drawn.map((bytes) => Uint8Array.from(bytes));

// Plant (F33): today's fold (`new Uint8Array(kept.length + added.length)`, then `set`), so a kept part is on a new buffer; keep the whole last chunk, so more than the cap
// is kept; stop one byte short of the cap.
it.prop(
  "F33 firstBytes keeps the chunks it is given: folded over any chunks, it keeps exactly their first min(total, cap) bytes, each kept part is the given chunk itself or a subarray of it at its start on the same buffer, in order, never a copy, and no part is kept for a chunk that comes after the cap is reached",
  {
    drawn: Arbitrary.array(Arbitrary.array(int(0, 255), { minLength: 0, maxLength: 300 }), {
      minLength: 1,
      maxLength: 40,
    }),
    pick: int(0, 1_000_000),
  },
  ({ drawn, pick }) => {
    const chunks = fresh(drawn);
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const all = joined(chunks);

    // (i) every class of cap: none, one, inside the bytes, at their end, and past it.
    const caps = [0, 1, pick % (total + 1), total, total + 1, total + 300];

    for (const cap of caps) {
      const start: Firsts = { chunks: [], size: 0 };
      const kept = chunks.reduce(firstBytes(cap), start);
      const wanted = Math.min(total, cap);

      expect(Array.from(joined(kept.chunks)), `cap ${cap}: the first bytes, exactly`).toEqual(
        Array.from(all.subarray(0, wanted)),
      );
      expect(kept.size, `cap ${cap}: the size counts the bytes kept`).toBe(wanted);

      // Each kept part is a given chunk, in order, at its start, on its buffer.
      let from = 0;

      for (const [at, part] of kept.chunks.entries()) {
        const given = chunks.slice(from).findIndex((chunk) => chunk.buffer === part.buffer);
        expect(given, `cap ${cap}, part ${at}: the part is on a given chunk's buffer`).toBeGreaterThan(-1);
        const chunk = chunks[from + given];
        expect(part.byteOffset, `cap ${cap}, part ${at}: the part starts where its chunk starts`).toBe(
          chunk?.byteOffset,
        );
        expect(part.length <= (chunk?.length ?? 0), `cap ${cap}, part ${at}: the part is within its chunk`).toBe(true);
        from += given + 1;
      }

      // The chunks the cap is reached by, none for a cap of 0: a chunk after them gives no part.
      let seen = 0;
      const needed = chunks.findIndex((chunk) => {
        seen += chunk.length;

        return seen >= cap;
      });
      const reachedBy = cap === 0 ? 0 : needed === -1 ? chunks.length : needed + 1;
      expect(kept.chunks.length <= reachedBy, `cap ${cap}: no part for a chunk past the cap`).toBe(true);
    }
  },
  { arbitrary: { runs: 200, seed: 119120 } },
);
