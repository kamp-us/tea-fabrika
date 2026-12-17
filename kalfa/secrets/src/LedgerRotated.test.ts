// L5, the ticket's Done-when line: a name's keys stream holds one `Rotated` for a version, however often its first sign is tried. A keep that fails
// after `Rotated` is written, two processes that race the first sign, a failure in one process and a sign in another, and two names that rotate at once
// each leave one `Rotated` and one `PublicKey` per name and version. The ids make the second `Rotated` a resend the Ledger answers once.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Layer } from "effect";

import {
  type AppendCall,
  type Answer,
  declared,
  type Declared,
  entriesOf,
  failureOf,
  keyRing,
  keysOf,
  memoryLedger,
  startOn,
  type Rules,
  typesOf,
  versionOf,
  wrapped,
} from "./LedgerSlots.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import { between, marker, nameTexture, pick, SEED } from "./Secrets.test-support.ts";
import { objectFor, signAs } from "./Sign.test-support.ts";

/** A sign of the app's key, with a proof for it. */
const sign = (app: Declared) => signAs(app.key, objectFor(app.keyName), new Uint8Array([1]));

/** What a keys stream holds, by type and version, in order. */
const life = (entries: ReadonlyArray<Parameters<typeof versionOf>[0]>) =>
  entries.map((entry) => `${entry.type} ${versionOf(entry)}`);

/** The keys stream when version 2 replaced version 1 once. */
const ONCE = ["PublicKey 1", "Rotated 2", "PublicKey 2"];

/** The plan's (y): a drawn number of yields before each ledger call, taken in turn. */
const yieldsFrom = (drawn: ReadonlyArray<number>) => {
  let at = 0;

  return () => {
    at += 1;

    return drawn[at % drawn.length] ?? 0;
  };
};

/** The plan's (l): how a keep fails. Not kept and answered `StorageFailed`, or kept and answered `Unreachable`, a lost answer. */
const keepFails = (how: "not kept" | "lost", text: string): Answer =>
  how === "not kept"
    ? { how: "fail", error: failureOf("StorageFailed", text) }
    : { how: "lost", error: failureOf("Unreachable", text) };

/** Rules whose first `times` `PublicKey` appends fail as `how` says, with drawn yields. */
const failingKeeps = (times: number, answer: Answer, yields: () => number): Rules => {
  let left = times;

  return {
    yields,
    append: (call: AppendCall) => {
      if (call.type === "PublicKey" && left > 0) {
        left -= 1;

        return answer;
      }

      return { how: "pass" };
    },
  };
};

const CLASSES = ["r1", "r2", "r3", "r4"] as const;

const L5_RUNS = 200;

/** What L5's draws reached: each class of (r), each way a keep fails, and one and two processes. */
const reached = new Map<string, number>();

const count = (key: string) => reached.set(key, (reached.get(key) ?? 0) + 1);

// L5. Plant: a random `Rotated` id per use (r1, r2, r3 red); a random key id (r2: two `PublicKey`); a time or a process tag added to `Rotated`'s body
// (r1 red, as IdReused); one keys stream for every name with the id from the version alone (r4: IdReused).
it.effect.prop(
  "L5 rotated once: keeps that fail after Rotated, first signs raced across one or two processes, a failure in one process and a sign in another, and two names rotating at once each leave one Rotated and one PublicKey per name and version, Rotated first",
  {
    names: nameTexture,
    seed: marker,
    text: marker,
    fails: between(1, 3),
    how: pick(["not kept", "lost"] as const),
    processes: between(1, 2),
    racers: between(2, 6),
    yields: Arbitrary.array(between(0, 3), { minLength: 1, maxLength: 8 }),
  },
  ({ names, seed, text, fails, how, processes, racers, yields }) =>
    Effect.gen(function* () {
      const name = names.segments.join("/");
      const ring = keyRing(seed);

      /** A world where version 1 of `apps`' keys is kept and a person then put version 2. */
      const rotating = <A>(
        apps: ReadonlyArray<Declared>,
        then: (
          inner: RemoteLedger["Service"],
          contents: MemoryStore.Contents["Service"],
        ) => Effect.Effect<A>,
      ) =>
        Effect.gen(function* () {
          const inner = yield* RemoteLedger;
          const contents = yield* MemoryStore.Contents;

          for (const app of apps) {
            yield* sign(app).pipe(Effect.provide(startOn(inner, contents, app)), Effect.orDie);
          }

          yield* contents.putKey("key", ring.key(2));

          return yield* then(inner, contents);
        }).pipe(
          Effect.provide(
            memoryLedger.pipe(
              Layer.provideMerge(MemoryStore.layer({ keys: { key: ring.key(1) } })),
            ),
          ),
        );

      count(`processes ${processes}`);
      count(`keep ${how}`);

      // (r1) One process: the keep fails one to three times after Rotated, then the sign goes through.
      count("r1");
      const app = declared(name);
      const r1 = yield* rotating([app], (inner, contents) =>
        Effect.gen(function* () {
          const ledger = wrapped(
            inner,
            failingKeeps(fails, keepFails(how, text), yieldsFrom(yields)),
          );
          const exits: Array<Exit.Exit<unknown, unknown>> = [];

          yield* Effect.gen(function* () {
            for (let at = 0; at <= fails; at += 1) {
              exits.push(yield* Effect.exit(sign(app)));
            }
          }).pipe(Effect.provide(startOn(ledger, contents, app)));

          return { exits, keys: yield* entriesOf(inner, keysOf(app.keyName)) };
        }),
      );

      // A keep that was not kept is tried again by each sign; a lost answer kept the key, so the next sign finds it kept and goes through.
      const failed = how === "not kept" ? fails : 1;

      expect(
        r1.exits.map((exit) => Exit.isSuccess(exit)),
        "r1: each failed keep fails its sign, and then the signs go through",
      ).toEqual(Array.from({ length: fails + 1 }, (_, at) => at >= failed));
      expect(life(r1.keys), "r1: one Rotated, one key").toEqual(ONCE);

      // (r2) One or two processes over one ledger race first signs of version 2.
      count("r2");
      const r2 = yield* rotating([app], (inner, contents) =>
        Effect.gen(function* () {
          const ledger = wrapped(inner, { yields: yieldsFrom(yields) });
          const racing = Array.from({ length: processes }, () =>
            Effect.all(
              Array.from({ length: racers }, () => Effect.exit(sign(app))),
              { concurrency: "unbounded" },
            ).pipe(Effect.provide(startOn(ledger, contents, app))),
          );
          const exits = (yield* Effect.all(racing, { concurrency: "unbounded" })).flat();

          return { exits, keys: yield* entriesOf(inner, keysOf(app.keyName)) };
        }),
      );

      expect(r2.exits.filter((exit) => !Exit.isSuccess(exit)).length, "r2: every racer signs").toBe(
        0,
      );
      expect(life(r2.keys), "r2: one Rotated, one key").toEqual(ONCE);

      // (r3) A keep fails in process A; process B then signs.
      count("r3");
      const r3 = yield* rotating([app], (inner, contents) =>
        Effect.gen(function* () {
          const failing = wrapped(inner, failingKeeps(1, keepFails(how, text), yieldsFrom(yields)));
          const a = yield* Effect.exit(
            sign(app).pipe(Effect.provide(startOn(failing, contents, app))),
          );
          const b = yield* Effect.exit(
            sign(app).pipe(Effect.provide(startOn(inner, contents, app))),
          );

          return { a, b, keys: yield* entriesOf(inner, keysOf(app.keyName)) };
        }),
      );

      expect([Exit.isSuccess(r3.a), Exit.isSuccess(r3.b)], "r3: A fails, B signs").toEqual([
        false,
        true,
      ]);
      expect(life(r3.keys), "r3: one Rotated, one key").toEqual(ONCE);

      // (r4) Two names, each at version 2, rotate at once.
      count("r4");
      const one = declared(`${name}/one`);
      const two = declared(`${name}/two`);
      const r4 = yield* rotating([one, two], (inner, contents) =>
        Effect.gen(function* () {
          const ledger = wrapped(inner, { yields: yieldsFrom(yields) });
          const exits = yield* Effect.forEach(
            [one, two],
            (each) => Effect.exit(sign(each).pipe(Effect.provide(startOn(ledger, contents, each)))),
            { concurrency: "unbounded" },
          );

          return {
            exits,
            one: yield* entriesOf(inner, keysOf(one.keyName)),
            two: yield* entriesOf(inner, keysOf(two.keyName)),
          };
        }),
      );

      expect(
        r4.exits.map((exit) => Exit.isSuccess(exit)),
        "r4: both names sign",
      ).toEqual([true, true]);
      expect(life(r4.one), "r4: the first name's own Rotated").toEqual(ONCE);
      expect(life(r4.two), "r4: and the second's").toEqual(ONCE);
      expect(
        typesOf(r4.one).indexOf("Rotated") < typesOf(r4.one).lastIndexOf("PublicKey"),
        "r4: Rotated before the new key",
      ).toBe(true);
    }),
  { arbitrary: { runs: L5_RUNS, seed: SEED } },
);

// What L5's draws reached, read once its cases are all in. A run capped by `MUTATE_RUNS` is too short to reach every class, so the classes are read only
// at the full count; the count is asserted too, so a lost counter fails and never skips quietly.
it("L5 reached: the draws reach every class of rotation, both ways a keep fails, and one and two processes", () => {
  const cap = Number(process.env.MUTATE_RUNS) || L5_RUNS;

  expect(reached.get("r1") ?? 0, "L5 drew its cases").toBe(Math.min(L5_RUNS, cap));

  if (cap >= L5_RUNS) {
    for (const key of [...CLASSES, "keep not kept", "keep lost", "processes 1", "processes 2"]) {
      expect(reached.get(key) ?? 0, `L5: ${key}: drawn`).toBeGreaterThan(0);
    }
  }
});
