// H1, the Node side of the laws on real workerd (ticket 3221): `httpNamespace` hands a caller object's answers on in the order the object gave them,
// whatever order their HTTP responses reach Node in. Each response here is made in the process and handed back when the law says, so nothing starts.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect } from "effect";
import { between, SEED } from "../Ledger.test-support.ts";
import { httpNamespace } from "./http-calls.test-support.ts";

/** How one answer comes back: a JSON value, a byte body, a call that threw in the caller object (a 500 with a place), or one refused before it (no place). */
const KINDS = ["json", "body", "threw", "unplaced"] as const;

/** Each answer's kind, and the order the responses reach Node in: the answers sorted by their drawn keys. */
const answers = Arbitrary.array(Arbitrary.all({ kind: between(0, KINDS.length - 1), key: between(0, 1000) }), {
  minLength: 1,
  maxLength: 8,
});

/** A turn of the event loop: whatever the namespace can do with what it has, it has done. */
const settle = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 0)));

let runs = 0;

// H1. Plant: hand an answer on as soon as it arrives (no wait for the ones before it); read a JSON answer after its turn instead of before (it can then
// come after the next one).
it.effect.prop(
  "H1 the answers of one caller object reach the stub in the order the object gave them, whatever order their responses arrive in: a JSON answer, a byte body and a call that threw alike, while an answer with no place waits for nothing",
  { drawn: answers },
  ({ drawn }) =>
    Effect.gen(function* () {
      runs += 1;

      const sends: Array<(response: Response) => void> = [];
      const send = (() => new Promise<Response>((answer) => sends.push(answer))) as typeof fetch;
      const object = httpNamespace(`http://h1-${runs}`, "caller", "ledgers", send).getByName("app");
      const handed: Array<number> = [];
      const kinds = drawn.map((each) => Arr.getUnsafe(KINDS, each.kind));
      // The place each placed answer has, in the order the calls were made: the object gave them in that order.
      let place = 0;
      const places = kinds.map((kind) => (kind === "unplaced" ? undefined : (place += 1)));

      const made = kinds.map((kind, at) => {
        const call =
          kind === "body"
            ? object.read({ stream: "s", after: 0 })
            : object.append({ stream: "s", id: `${at}`, type: "T", body: "{}", metadata: "{}" });

        return call.then(
          () => handed.push(at),
          () => handed.push(at),
        );
      });

      yield* settle;

      const arriving = drawn
        .map((each, at) => ({ at, key: each.key }))
        .toSorted((a, b) => a.key - b.key || a.at - b.at);

      for (const { at } of arriving) {
        const kind = Arr.getUnsafe(kinds, at);
        const headers: Record<string, string> = {};
        const placed = places[at];

        if (placed !== undefined) {
          headers["x-answered-at"] = String(placed);
        }

        const response =
          kind === "json"
            ? Response.json({ at }, { headers })
            : kind === "body"
              ? new Response(new TextEncoder().encode(`{"at":${at}}\n`), { headers })
              : new Response("no", { status: 500, headers });

        Arr.getUnsafe(sends, at)(response);
        yield* settle;
      }

      yield* Effect.promise(() => Promise.all(made));

      const placedOrder = handed.filter((at) => places[at] !== undefined);

      expect(placedOrder, "the placed answers, in the order the object gave them").toEqual(
        Arr.range(0, kinds.length - 1).filter((at) => places[at] !== undefined),
      );
      expect(
        handed.toSorted((a, b) => a - b),
        "every answer is handed on",
      ).toEqual(Arr.range(0, kinds.length - 1));
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
