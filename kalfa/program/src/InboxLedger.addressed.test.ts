import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { type Cause, Duration, Effect, Option, Queue, Stream } from "effect";

import { check } from "./InboxLedger.test-support.ts";
import { Process } from "./index.ts";
import { readerOn } from "./internal/ledgerInbox.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { draw } from "./ProcessLedger.recover.test-support.ts";

it.effect.prop(
  "S8 an old and a resumed reader advance past each other's mail",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = Process.Name.make(drawn);
      const old = Process.Id.make(crypto.randomUUID());
      const fresh = Process.Id.make(crypto.randomUUID());
      const stream = "inbox/" + name;
      const reader = readerOn(ledger, {
        answer: Duration.seconds(1),
        recheck: Duration.seconds(1),
      });
      const read = Effect.fnUntraced(function* (
        id: typeof old | undefined,
        cursor: number,
        size: number,
      ) {
        const box = yield* Queue.unbounded<unknown, Cause.Done>();
        return yield* reader(name, box, Effect.succeed(Option.some(1)), () => cursor, id).pipe(
          Stream.take(size),
          Stream.runCollect,
        );
      });
      const put = (key: string, id: typeof old, message: number) =>
        ledger.append(stream, EntryId.make(key), {
          type: "addressed",
          body: {
            to: { name, id, room: "r", computer: "local" },
            send: { issuer: old, local: key },
            senders: [{}],
            message,
          },
        });
      yield* put("floor", old, 0);
      yield* put("start", fresh, 1);
      for (let i = 0; i < n; i++) yield* put("foreign" + i, fresh, i);
      yield* put("old", old, n);
      yield* put("new", fresh, n + 1);
      const legacy = { message: n };
      yield* ledger.append(stream, EntryId.make("legacy"), { type: "message", body: legacy });
      expect(yield* read(old, 0, 2)).toMatchObject([
        { id: "old", json: n, inbox: n + 3 },
        { id: "legacy", json: legacy },
      ]);
      expect(yield* read(fresh, n + 2, 2)).toMatchObject([
        { id: "new", json: n + 1 },
        { id: "legacy", json: legacy },
      ]);
      expect(yield* read(undefined, 0, 1)).toMatchObject([{ id: "legacy", json: legacy }]);
    }).pipe(Effect.scoped),
  check(6),
);
