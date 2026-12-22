// CF1 of ticket 3521: what sends a listener its catch-up when a life of it begins, over a real memory Ledger that holds the process's facts and a
// scripted door. The facts are written here by hand, so this proves only which of them are told and what a refusal does; that a real project
// host writes one for each life, after a close and after a crash, is RC3 and RC5 in `Listener.catchUp.integration.test.ts`.
import { expect, it } from "@effect/vitest";
import { Setting } from "@kalfa/config";
import { EntryId, Ledger, StorageFailed } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { SendDoor } from "@kalfa/os";
import type { Runner } from "@kalfa/os/node";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { catchingUp } from "./Listener.ts";
import { between, pick, SEED } from "./Webhook.test-support.ts";

type Send = Runner<readonly []>["send"];
type Refused = Effect.Error<ReturnType<Send>>;

const name = Process.Name.make("changes");
const stream = ProcessLedger.streamOf(name);
const id = Process.Id.make("5f0c8f5e-93a5-4d0c-8a53-8d0f6f0e7a11");

const Life = Arbitrary.all({
  /** How often the door says it is away before it answers this life's message. */
  away: pick([0, 0, 1, 3]),
  /** Then whether it takes the message, or refuses it for good. */
  refused: pick([undefined, undefined, undefined, "invalid", "denied"] as const),
  /** The host writes other facts about the process between two lives. */
  others: between(0, 2),
});

// CF1. Plants: tell every life of the past, and an old project floods its listener; go on past a door that is away, and a life is never told;
// stop at a refusal, and no later life is told.
it.effect.prop(
  "CF1 property: of the lives before the app opened only the newest is told to catch up, then each new one, once and in order, under an id of its own; a door or a Ledger that is away is tried again and loses no life, and a refusal holds up no later life",
  {
    before: Arbitrary.array(Life, { maxLength: 4 }),
    after: Arbitrary.array(Life, { maxLength: 4 }),
    outages: between(0, 3),
  },
  ({ before, after, outages }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const lives = [...before, ...after].map((life, n) => ({ ...life, pid: `pid-${n}` }));
      const write = Effect.fnUntraced(function* ({ pid, others }: (typeof lives)[number]) {
        const fact = yield* Schema.decodeUnknownEffect(ProcessLedger.Started)({
          _tag: "started",
          id,
          pid,
          process: name,
          program: "listener",
          place: "here",
          journal: "changes#1",
        });
        yield* ledger.append(stream, EntryId.make("started:" + pid), {
          type: "started",
          body: fact,
        });
        for (let n = 0; n < others; n += 1)
          yield* ledger.append(stream, EntryId.make(`owed:${pid}:${n}`), {
            type: "owed",
            body: { _tag: "owed", pid },
          });
      });
      yield* Effect.forEach(lives.slice(0, before.length), write, { discard: true });

      const tries: Array<string> = [];
      const told: Array<Parameters<Send>> = [];
      const send = ((...sent: Parameters<Send>) =>
        Effect.suspend(() => {
          const local = String(sent[1]);
          const life = lives.find(({ pid }) => local === "life:" + pid);
          tries.push(local);
          const reason =
            tries.filter((one) => one === local).length <= (life?.away ?? 0)
              ? "unavailable"
              : life?.refused;
          if (reason !== undefined)
            return Effect.fail({ _tag: "StartRefused", reason } as unknown as Refused);
          told.push(sent);
          return Effect.void;
        })) as unknown as Send;
      let down = outages;
      const failing = <A, E>(real: Stream.Stream<A, E>): Stream.Stream<A, E | StorageFailed> =>
        Stream.unwrap(
          Effect.sync((): Stream.Stream<A, E | StorageFailed> =>
            down-- > 0
              ? Stream.fail(new StorageFailed({ cause: Redacted.make(new Error("full")) }))
              : real,
          ),
        );
      const shaky = Ledger.of({
        ...ledger,
        read: (...asked) => failing(ledger.read(...asked)),
        follow: (...asked) => failing(ledger.follow(...asked)),
      });
      yield* catchingUp({ send }, shaky, name, {
        answerRetry: Setting.DurationText.make("5 seconds"),
      }).pipe(
        Effect.provideService(
          SendDoor,
          SendDoor.of(() => {
            throw new Error("the scripted runner opens no door");
          }),
        ),
      );
      // (long enough for every outage and every try there can be)
      yield* TestClock.adjust("2 minutes");
      for (const life of lives.slice(before.length)) {
        yield* write(life);
        yield* TestClock.adjust("2 minutes");
      }
      const wanted = lives.slice(Math.max(0, before.length - 1));
      expect(tries, "each until it is answered, and in order").toEqual(
        wanted.flatMap(({ pid, away }) => Array.from({ length: away + 1 }, () => "life:" + pid)),
      );
      expect(told.map(([to, local, message]) => ({ to, local, message }))).toEqual(
        wanted
          .filter(({ refused }) => refused === undefined)
          .map(({ pid }) => ({
            to: { name, id },
            local: "life:" + pid,
            message: { _tag: "catch_up", data: { again: true } },
          })),
      );
    }).pipe(Effect.scoped, Effect.provide(Memory.layer())),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }), seed: SEED } },
);
