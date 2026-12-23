import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { type Cause, Duration, Effect, Option, Queue, Result, Stream } from "effect";

import { admittingLedger, check } from "./InboxLedger.test-support.ts";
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

// Plants: refuse all mail for a kept name; let in mail that is not addressed to the kept start; or do not ask whether the name is kept.
it.effect.prop(
  "S9 property: a name kept after its last restart takes only mail addressed to that start, until a person ends it. One that may not be kept takes none",
  draw,
  ({ drawn, n }) =>
    Effect.forEach(
      [["root", "stopping"], ["root", "closing"], ["flow"]],
      ([role, over]) =>
        Effect.gen(function* () {
          const ledger = yield* admittingLedger;
          const name = Process.Name.make(drawn);
          const id = Process.Id.make(crypto.randomUUID());
          const life = { id, process: name, program: "p", place: "here", journal: name + "#" + id };
          const parent = { process: "root", id: crypto.randomUUID(), pid: "root" };
          let count = 0;
          const fact = (type: string, body: object) =>
            ledger.append("processes/" + name, EntryId.make("fact" + count++), {
              type,
              body: { _tag: type, ...body },
            });
          const mail = (to: string, type = "addressed") =>
            ledger
              .append("inbox/" + name, EntryId.make("mail" + count++), {
                type,
                body: {
                  to: { name, id: to, room: "r", computer: "here" },
                  send: { issuer: parent.id, local: "mail" + count },
                  senders: [{}],
                  message: n,
                },
              })
              .pipe(
                Effect.result,
                Effect.map((kept) =>
                  Result.isSuccess(kept) ? "kept" : "reason" in kept.failure && kept.failure.reason,
                ),
              );
          yield* fact("starting", {
            ...life,
            parent,
            shutdown: 1,
            request: JSON.stringify([parent.id, "start"]),
            role,
            room: "r",
            version: "v",
            // Only a root start may have waits.
            ...(over && { waits: [] }),
          });
          yield* fact("started", { ...life, pid: "p1", parent });
          const local = { _tag: "stop", id, version: "v", restarts: 0, at: 1 };
          const reason = { _tag: "defect", class: "Bad" };
          yield* fact("exited", { pid: "p1", down: true, reason, ...(over && { local }) });
          expect(yield* mail(id)).toBe("down");
          yield* fact("ended", { pid: "p1" });
          expect(yield* mail(id)).toBe(over ? "kept" : "no process");
          expect(yield* mail(crypto.randomUUID())).toBe("no process");
          expect(yield* mail(id, "message")).toBe("no process");
          if (!over) return;
          yield* fact(over, {
            process: name,
            id,
            ...(over === "stopping" && { operation: "stop" }),
          });
          expect(yield* mail(id)).toBe("no process");
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  check(6),
);
