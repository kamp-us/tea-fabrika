// B3 and M1 to M4, and the nine suites of `LedgerTest.test-support.ts` run on the memory ledger: it passes every shared law of a Ledger (each suite's file in
// `laws/` names the laws it runs), refuses a bad setting when it is built, holds its default limit exactly, reads the clock the test sets, and starts empty at
// each build. All of it runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import { LetsAll, letsAllLayer } from "./Admissions.test-support.ts";
import { draw } from "./Draw.test-support.ts";
import {
  asRevision,
  countBytes,
  settingsWithLimit,
  badLimits,
  limitTexture,
  defectText,
  answered,
  said,
  send,
  take,
  answerKind,
} from "./Ledger.test-support.ts";
import { Ledger, RemoteLedger } from "./Ledger.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import * as LedgerTest from "./LedgerTest.test-support.ts";
import * as MemoryLedger from "./MemoryLedger.ts";

const memory: LedgerTest.Subject<never> = { ledger: (settings) => MemoryLedger.layer(settings) };

LedgerTest.suite("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 });

// M1 (amended). Plant: make the memory ledger's `transaction` keep nothing when the step returns, so `transactions` fails through this call (T2).
// scenario: one call of `transactions` on the memory ledger; the suite carries the generated laws.
LedgerTest.transactions("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 });

LedgerTest.spans("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 });

LedgerTest.waits("memory", memory, { runs: { fast: 15, full: 300 }, timeout: 60_000 });

// U1 to U6 (3224). Plant: in `provider.ts`, give `follow` as a read from `after` with no wait (a follow ends at the head: U1 never gets the entries after it).
// scenario: one call of `follows` on the memory ledger; the suite carries the generated laws.
LedgerTest.follows("memory", memory, { runs: { fast: 5, full: 100 }, timeout: 60_000 });

LedgerTest.streams("memory", memory, { runs: { fast: 15, full: 300 }, timeout: 60_000 });

// M1 (amended for 2084). Plant: make the memory ledger keep `{}` for every entry's metadata, so `stamps` fails through this call (H3).
// scenario: one call of `stamps` on the memory ledger; the suite carries the generated laws.
LedgerTest.stamps("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 });

// M2. Plant: skip the one read and spread the caller's entry, so B1 fails (a getter entry dies); hand `tx.append` on unstamped and `append` stamped twice,
// so T4 fails. scenario: three calls on the memory ledger under `wrap()`; the suites carry the generated laws.
const wrappedMemory: LedgerTest.Subject<never> = {
  ledger: (settings) => LedgerMiddleware.wrap().pipe(Layer.provide(MemoryLedger.layer(settings))),
};

LedgerTest.suite("memory under wrap()", wrappedMemory, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

LedgerTest.transactions("memory under wrap()", wrappedMemory, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

LedgerTest.spans("memory under wrap()", wrappedMemory, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

// M3 (2086). Plant: make wrapRemote's wait never answer, so W1 fails through this call; make its streams list nothing, so N1 fails. scenario: the wait and listing
// laws on the memory ledger, given as the RemoteLedger alone under `wrapRemote()`, as job 1's stub gives it; the suites carry the generated laws.
const remoteWrappedMemory: LedgerTest.RemoteSubject<never> = {
  ledger: (settings) =>
    LedgerMiddleware.wrapRemote().pipe(
      Layer.provide(
        Layer.effect(RemoteLedger, Effect.service(RemoteLedger)).pipe(
          Layer.provide(MemoryLedger.layer(settings)),
        ),
      ),
    ),
};

LedgerTest.waits("memory under wrapRemote()", remoteWrappedMemory, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

// U1 to U6 under wrapRemote() (3224). Plant: leave `follow` out of the stamped RemoteLedger (every follow law dies: no follow).
LedgerTest.follows("memory under wrapRemote()", remoteWrappedMemory, {
  runs: { fast: 3, full: 50 },
  timeout: 60_000,
});

LedgerTest.streams("memory under wrapRemote()", remoteWrappedMemory, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

// M1 (amended for 2085). Plant: make the memory ledger ignore its list of admissions, so `admissions` fails through this call (R3).
// scenario: one call of `admissions` and one of `admissionSpans` on the memory ledger; the suites carry the generated laws.
const admitted: LedgerTest.AdmissionSubject<never> = {
  ledger: (settings, admissions) => MemoryLedger.layer(settings, admissions),
};

LedgerTest.admissions("memory", admitted, { runs: { fast: 15, full: 300 }, timeout: 60_000 });

LedgerTest.admissionSpans("memory", admitted, { runs: { fast: 15, full: 300 }, timeout: 60_000 });

// M4. Plant: place the entry twice when the list is not empty, so A1 fails; read the clock again for the second place, so T2 fails (an arrival the model
// does not give).
// scenario: two calls on the memory ledger with one admission that lets everything in; the suites carry the generated laws.
const lettingAll: LedgerTest.Subject<never> = {
  ledger: (settings) => MemoryLedger.layer(settings, [LetsAll]).pipe(Layer.provide(letsAllLayer)),
};

LedgerTest.suite("memory with one admission that lets everything in", lettingAll, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

LedgerTest.transactions("memory with one admission that lets everything in", lettingAll, {
  runs: { fast: 5, full: 100 },
  timeout: 60_000,
});

/** Settings as a caller from JavaScript may write them: a limit of any value. */
interface CastSettings {
  readonly limits: { readonly bytes: unknown };
}

/** A memory ledger's layer made from settings as written, with any value in the limit. */
const madeFrom = (settings: CastSettings): Layer.Layer<Ledger> =>
  Reflect.apply(MemoryLedger.layer, undefined, [settings]);

/** The layer built from settings as written: the build is run, and what it ended with is the answer. */
const built = (settings: CastSettings) =>
  Effect.exit(Effect.scoped(Effect.suspend(() => Layer.build(madeFrom(settings)))));

// B3. Plant: build with no check, so a limit of `1.5` runs.
it.effect.prop(
  "B3 a bad setting fails loudly: building the memory ledger with each limit of (w) dies with a defect that names limits.bytes",
  { texture: limitTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      for (const bad of badLimits(texture)) {
        const exit = yield* built({ limits: { bytes: bad.value } });

        expect(
          answerKind(exit),
          `${bad.id}: the build dies, with no typed error and no ledger`,
        ).toBe("defect");
        expect(defectText(exit), `${bad.id}: the defect names limits.bytes`).toMatch(
          /limits\W+bytes/u,
        );
      }

      // The same settings with a good limit build, so a refusal above is the limit's.
      expect(
        answerKind(yield* built(settingsWithLimit(texture.whole))),
        "a good limit builds",
      ).toBe("ok");
    }),
  draw({ fast: 5, full: 100 }, 60_000),
);

/** The most bytes an entry counts under the default setting. */
const DEFAULT_LIMIT = 2_000_000;

/** An entry of exactly `bytes` bytes, in stream `s` under id `e`, by the plan's count, with a text body filled up to it. */
const entryCounting = (bytes: number) => {
  const base = countBytes("s", "e", "T", "", {});

  return { type: "T", body: "a".repeat(bytes - base) };
};

// M1. Plant: make the default 2,000,001; keep state in the module, between builds; read `Date.now()`.
it.effect(
  "M1 scenario: layer() keeps an entry that counts exactly 2,000,000 bytes and refuses 2,000,001 as TooBig with that limit, arrivedAt is the TestClock's time whenever the clock moved forward, and each build of the layer starts empty",
  () =>
    // scenario: the default limit and the clock are one value each; the suites above carry the generated laws.
    Effect.gen(function* () {
      const layer = MemoryLedger.layer();

      const first = yield* Effect.gen(function* () {
        const ledger = yield* Ledger;

        expect(
          countBytes("s", "e", "T", entryCounting(DEFAULT_LIMIT).body, {}),
          "the entry counts exactly the default limit",
        ).toBe(DEFAULT_LIMIT);
        expect(
          answered(yield* Effect.exit(send(ledger, "s", "e", entryCounting(DEFAULT_LIMIT)))),
          "2,000,000 bytes are kept",
        ).toBe(said.placed(1, 1));
        expect(
          answered(yield* Effect.exit(send(ledger, "s", "f", entryCounting(DEFAULT_LIMIT + 1)))),
          "2,000,001 bytes are refused, with the limit",
        ).toBe(said.tooBig(DEFAULT_LIMIT + 1, DEFAULT_LIMIT));

        // The clock moves forward between appends: each entry arrives at the time the clock then says.
        const arrivals: Array<number> = [];

        for (const [at, now] of [
          1_700_000_000_123, 1_700_000_000_124, 1_800_000_000_000,
        ].entries()) {
          yield* TestClock.setTime(now);
          yield* send(ledger, "clock", `c${at}`, { type: "T", body: at });
          arrivals.push(
            ...(yield* take(ledger, "clock", asRevision(at))).map((entry) => entry.arrivedAt),
          );
        }

        expect(arrivals, "arrivedAt is the clock's reading").toEqual([
          1_700_000_000_123, 1_700_000_000_124, 1_800_000_000_000,
        ]);

        return yield* take(ledger, "s", asRevision(0));
      }).pipe(Effect.provide(layer));

      expect(first.length, "the first build kept its entry").toBe(1);

      // The same layer, built again: a new, empty ledger.
      const second = yield* Effect.gen(function* () {
        const ledger = yield* Ledger;
        const before = yield* take(ledger, "s", asRevision(0));
        const after = yield* Effect.exit(send(ledger, "s", "e", { type: "T", body: "again" }));

        return { before, after };
      }).pipe(Effect.provide(layer));

      expect(second.before, "a new build starts empty").toEqual([]);
      expect(answered(second.after), "and counts from 1 again").toBe(said.placed(1, 1));
    }),
);
