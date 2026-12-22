import { expect, it } from "@effect/vitest";
import { Change, KeyId } from "@kalfa/identity";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect } from "effect";

import { projectHost } from "./Gateway.ts";
import { laptop } from "./Project.test-support.ts";
import { id } from "./Send.test-support.ts";
import { moments, plainLedger, stillIn } from "./SignedChange.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

const house = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const f = yield* fixture(draw);
  const ledger = yield* plainLedger(f);
  const host = yield* projectHost(ledger, { project: f.project, place: f.computer }, id(), []);
  return { f, ledger, host };
});

// Plants: leave the check out; check in a transaction before the one that appends; check only the first try.
it.effect.prop(
  "J1 a signed change is taken only from a computer that is still in the project, whenever the removal comes",
  moments,
  ({ draw, ...at }) =>
    Effect.gen(function* () {
      const { f, ledger, host } = yield* house(draw);
      yield* stillIn(f, ledger, host, at);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } },
);

// Plant: answer with the signed-in person's first computer.
it.effect.prop(
  "J2 each computer's saved row names the one device key that prepared it, even for one person's two computers",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, ledger, host } = yield* house(draw);
      const { prepared, second, submit } = yield* stillIn(f, ledger, host, {
        removal: 0,
        other: 0,
        how: "the computer's key",
        when: "never",
      });
      const own = yield* laptop(f.member);
      const next = yield* own.home.prepare(f.project, f.member, second);
      yield* host.register(next);
      expect(yield* host.prepared(prepared.key)).toEqual(prepared);
      expect(yield* host.prepared(next.key)).toEqual(next);
      expect(prepared.author).toBe(f.other.key);
      expect(next.author).toBe(second.key);
      for (const key of [f.other.key, KeyId.make("ed25519:" + "A".repeat(43))])
        expect((yield* Effect.flip(host.prepared(key))).reason).toBe("access");
      // A removed computer keeps its row: only the check above says who is still in.
      yield* submit(Change.Revoked.make({ project: f.project, key: next.key }), f.other);
      expect(yield* host.prepared(next.key)).toEqual(next);
      expect((yield* Effect.flip(host.current(next.key))).reason).toBe("access");
    }).pipe(Effect.scoped),
  depth,
);
