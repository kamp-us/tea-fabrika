import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import {
  defaults,
  EntryId,
  Ledger,
  type LedgerAdmission,
  type NewEntry,
  Revision,
} from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import * as SQLite from "@kalfa/ledger/sqlite";
import { Cause, Context, Effect, Exit, Layer, Result } from "effect";

import { InboxLedger } from "./ledger.ts";
import * as View from "./view.ts";
import { between, board, check, pick, quiet, watch } from "./ViewPrograms.test-support.ts";

const name = "team/b";
const stream = "processes/" + name;
const inbox = "inbox/" + name;
const press = { type: "press", body: { _tag: "refresh" } };
const start = (program: string, pid = "new", process = name): NewEntry => ({
  type: "started",
  body: { _tag: "started", pid, process, program, place: "test", journal: pid },
});
const end = (type: string, pid = "new"): NewEntry => ({
  type: type === "down" ? "exited" : type,
  body:
    type === "down"
      ? { _tag: "exited", pid, reason: { _tag: "defect", class: "Error" }, down: true }
      : { _tag: type, pid },
});

class Charge extends Context.Service<Charge, LedgerAdmission.LedgerAdmission>()("test/Charge") {}

for (const driver of ["memory", "sqlite"]) {
  const provider = Effect.fnUntraced(function* <
    const A extends ReadonlyArray<LedgerAdmission.AnyAdmission>,
  >(list: A) {
    if (driver === "memory") return Memory.layer(defaults, list);
    const db = yield* Effect.acquireRelease(
      Effect.sync(() => new DatabaseSync(":memory:")),
      (db) => Effect.sync(() => db.close()),
    );
    return SQLite.layer(SQLite.fromNodeSqlite(db), defaults, list);
  });

  it.effect.prop(
    "V19 " + driver + " reuses only committed facts across pages, restarts and refused deliveries",
    {
      count: between(2, 8),
      program: pick(["board", "quiet", "stranger"] as const),
      fate: pick(["down", "ended", "taken_over", "owed"] as const),
      bad: pick(["started", "ended", "wrong-name"] as const),
    },
    ({ count, program, fate, bad }) =>
      Effect.gen(function* () {
        const combined = View.admissions([board, watch, quiet], { writer: () => Result.void });
        const old = View.admissions([board, watch, quiet]);
        for (const mode of ["both", "live", "view"]) {
          const built: Context.Context<never> = yield* mode === "both"
            ? Layer.build(combined.layer)
            : mode === "live"
              ? Layer.build(InboxLedger.admission)
              : Layer.build(old.layer);
          const list: ReadonlyArray<LedgerAdmission.AnyAdmission> =
            mode === "both"
              ? combined.list
              : mode === "live"
                ? [InboxLedger.LiveNameAdmission]
                : old.list;
          let reads = 0;
          const observed = Context.makeUnsafe<unknown>(
            new Map(
              list.map((tag) => {
                const real = Context.getUnsafe(built, tag);
                const service: LedgerAdmission.LedgerAdmission = {
                  admit: (entry, tx, prefix) =>
                    real.admit(
                      entry,
                      {
                        ...tx,
                        read: (...args) => {
                          const page = tx.read(...args);
                          reads += page.entries.length;
                          return page;
                        },
                      },
                      prefix,
                    ),
                };
                return [tag.key, service];
              }),
            ),
          );
          const ledger = Context.get(
            yield* Layer.build(yield* provider(list)).pipe(Effect.provideContext(observed)),
            Ledger,
          );
          let id = 0;
          const next = () => EntryId.make("n" + ++id);
          const write = (entry: NewEntry) => ledger.append(stream, next(), entry);
          const verify = Effect.fnUntraced(function* (
            allows: boolean,
            rows: number,
            reason?: string,
          ) {
            for (const expected of [rows, 0]) {
              reads = 0;
              const result = yield* Effect.result(ledger.append(inbox, next(), press));
              expect(Result.isSuccess(result), mode).toBe(allows);
              if (reason !== undefined)
                expect(result).toMatchObject({
                  failure: { admission: InboxLedger.LiveNameAdmission.key, reason },
                });
              expect(reads, mode).toBe(expected);
            }
          });
          for (let n = 0; n < count; n++) yield* write(start("quiet", "old" + n));
          yield* write(start("board"));
          yield* verify(true, count + 1);
          yield* write(end("ended", "old0"));
          yield* verify(true, mode === "view" ? 0 : 1);
          yield* write(end(fate));
          const active = mode === "view" || fate === "owed";
          yield* verify(
            active,
            mode === "view" ? 0 : 1,
            active ? undefined : fate === "down" ? "down" : "no process",
          );
          yield* write(start(program, "next"));
          yield* verify(mode === "live" || program === "board", 1);
          yield* write(
            bad === "wrong-name" ? start("board", "other", "wrong") : { type: bad, body: null },
          );
          yield* write(start("board", "last"));
          yield* verify(
            mode === "view" && bad !== "started",
            mode === "view" && bad === "ended" ? 1 : 2,
          );
        }
      }).pipe(Effect.scoped),
    check(18),
  );

  it.effect.prop(
    "V20 " +
      driver +
      " sees charges and drafts but forgets discarded writes and closes prefix handles",
    {
      n: between(1, 5),
      discard: pick(["throw", "refuse"] as const),
    },
    ({ n, discard }) =>
      Effect.gen(function* () {
        let calls = 0;
        const combined = View.admissions([board, quiet], {
          writer: (entry) => {
            calls++;
            return entry.stream === "deny" ? Result.fail("deny") : Result.void;
          },
        });
        let saved: LedgerAdmission.Prefix | undefined;
        const charge = Layer.succeed(Charge, {
          admit: (entry, tx, prefix) => {
            saved = prefix;
            if (entry.type === "charge") {
              Result.getOrThrow(tx.append(stream, entry.id, start("board")));
              expect(prefix?.(stream).committed).toBe(0);
            }
            return Result.void;
          },
        });
        const shared = yield* Layer.build(Layer.merge(charge, combined.layer));
        const make = Effect.fnUntraced(function* () {
          const layer = yield* provider([Charge, ...combined.list]);
          return Context.get(yield* Layer.build(layer).pipe(Effect.provideContext(shared)), Ledger);
        });
        const ledger = yield* make();
        const other = yield* make();
        const id = EntryId.make("x" + n);
        yield* ledger.append(stream, id, start("board"));
        yield* ledger.append(inbox, id, press);
        expect(saved).toBeDefined();
        expect(() => saved?.(stream)).toThrow();
        expect(calls).toBe(2);
        const before = calls;
        yield* ledger.append(inbox, id, press);
        expect((yield* Effect.flip(ledger.append(inbox, id, { ...press, body: null })))._tag).toBe(
          "IdReused",
        );
        expect(
          (yield* Effect.flip(
            ledger.append(inbox, EntryId.make("new"), press, {
              expectedRevision: Revision.make(0),
            }),
          ))._tag,
        ).toBe("RevisionConflict");
        expect(calls).toBe(before);
        const discarded = yield* Effect.exit(
          other.transaction((tx) => {
            Result.getOrThrow(tx.append(inbox, id, { ...press, type: "charge" }));
            for (let i = 1; i < n; i++)
              Result.getOrThrow(tx.append(stream, EntryId.make("s" + i), start("board")));
            Result.getOrThrow(tx.append(inbox, EntryId.make("second"), press));
            if (discard === "throw") throw new Error("discard");
            tx.append("deny", id, press);
          }),
        );
        const expectDiscard = (exit: typeof discarded) => {
          expect(Exit.isFailure(exit)).toBe(true);
          if (Exit.isFailure(exit)) {
            if (discard === "refuse")
              expect(Result.getOrThrow(Cause.findError(exit.cause))).toMatchObject({
                admission: View.WriterAdmission.key,
              });
            else expect(Cause.squash(exit.cause)).toEqual(new Error("discard"));
          }
        };
        expectDiscard(discarded);
        yield* other.transaction((tx) => {
          expect(tx.head(stream).revision).toBe(0);
          expect(tx.head(inbox).revision).toBe(0);
          for (let i = 0; i < n; i++)
            Result.getOrThrow(tx.append(stream, EntryId.make("s" + i), start("quiet")));
        });
        expect(yield* Effect.flip(other.append(inbox, id, press))).toMatchObject({
          admission: View.InboxAdmission.key,
        });
        yield* other.transaction((tx) => {
          Result.getOrThrow(tx.append(stream, id, start("board")));
          Result.getOrThrow(tx.append(inbox, id, press));
        });
        yield* other.append(inbox, EntryId.make("third"), press);
        yield* ledger.append(inbox, EntryId.make("again"), press);

        // The first walk sees both the committed quiet start and a board start in the draft.
        const cold = yield* make();
        yield* cold.append(stream, id, start("quiet", "first"));
        const mixed = yield* Effect.exit(
          cold.transaction((tx) => {
            Result.getOrThrow(tx.append(stream, EntryId.make("board"), start("board")));
            Result.getOrThrow(tx.append(inbox, id, press));
            if (discard === "throw") throw new Error("discard");
            tx.append("deny", id, press);
          }),
        );
        expectDiscard(mixed);
        expect(yield* Effect.flip(cold.append(inbox, EntryId.make("fresh"), press))).toMatchObject({
          admission: View.InboxAdmission.key,
        });
      }).pipe(Effect.scoped),
    check(10),
  );
}
