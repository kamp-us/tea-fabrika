import { expect, it } from "@effect/vitest";
import type { RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Option, Schema } from "effect";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program } from "./index.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { nameOf, pick, settle } from "./Process.test-support.ts";
import { draw, on, place, ready, rows } from "./ProcessLedger.recover.test-support.ts";

const depth = check(5);
const plain = Program.make("plain").pipe(Program.inputs(Schema.Int, () => Effect.void));
const elsewhere = Process.Place.make("elsewhere");
const root = Process.Id.make("7c3f1f0e-4d7e-4f43-9f0c-6b0f6f1b2a11");
const caller = { name: "root", pid: Process.Pid.make("root") };
const kinds = ["own", "alone", "away"] as const;
interface Start {
  readonly kind: (typeof kinds)[number];
  /** It ended after it started its child, which lives on. */
  readonly over: boolean;
}

const history = (ledger: RemoteLedger["Service"], names: readonly (typeof Process.Name.Type)[]) =>
  Effect.forEach(names, (name) => rows(ledger, name));

/**
 * One ledger with starts of three registries, in the drawn order: the project's own under its root, one in the same place that has no
 * root, and one of another place. Each start has a child of its own, which outlives it.
 */
const grown = Effect.fnUntraced(function* (drawn: string, order: readonly Start[]) {
  const ledger = yield* memoryLedger();
  const open = {
    own: ProcessLedger.recover({ place, root, programs: [plain] }),
    alone: ProcessLedger.recover({ place, programs: [plain] }),
    away: ProcessLedger.recover({ place: elsewhere, programs: [plain] }),
  };
  const starts = yield* on(
    ledger,
    Effect.gen(function* () {
      const own = yield* open.own;
      const others = { alone: yield* open.alone, away: yield* open.away };
      return yield* Effect.forEach(order, ({ kind, over }, i) =>
        Effect.gen(function* () {
          const name = nameOf(drawn + "/" + kind + i);
          const child = nameOf(name + "/child");
          const spec = { name, program: plain, room: "room" };
          const id = "start" + i;
          const first = ready(
            yield* kind === "own"
              ? own.start(spec, { id, root, caller })
              : others[kind].startChild({ name, program: plain }, { id }),
          );
          const p = kind === "own" ? own : others[kind];
          const second = ready(
            yield* p.startChild(
              { name: child, program: plain },
              { id: "child", caller: { name, pid: first.pid } },
            ),
          );
          if (over)
            yield* p.terminateChild(name, {
              id: "over" + i,
              ...(kind === "own" ? { root, caller } : {}),
            });
          return [
            ...(over ? [] : [{ kind, name, id: first.id }]),
            { kind, name: child, id: second.id },
          ];
        }),
      );
    }),
  );
  return { ledger, open, starts: starts.flat() };
});

it.effect.prop(
  "W1 a registry with a root takes back its own starts and leaves every other row as it is",
  {
    ...draw,
    more: Arbitrary.array(pick(kinds), { maxLength: 3 }),
    first: pick(kinds),
    over: pick([true, false]),
  },
  ({ drawn, more, first, over }) =>
    Effect.gen(function* () {
      // Every draw holds each kind both ways, and the drawn one comes first.
      const order = [first, ...kinds.filter((kind) => kind !== first), ...more].flatMap((kind) => [
        { kind, over },
        { kind, over: !over },
      ]);
      const { ledger, open, starts } = yield* grown(drawn, order);
      const left = starts.filter(({ kind }) => kind !== "own").map(({ name }) => name);
      const before = yield* history(ledger, left);
      for (const _ of [1, 2])
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open.own;
            yield* settle();
            for (const { kind, name, id } of starts)
              expect(Option.getOrUndefined(yield* p.whereis(name))?.id, name).toBe(
                kind === "own" ? id : undefined,
              );
            const live = yield* ProcessLedger.readRegistry;
            expect(live.map((row) => row.id).toSorted()).toEqual(
              starts.map(({ id }) => id).toSorted(),
            );
          }),
        );
      expect(yield* history(ledger, left)).toEqual(before);
      // Its own computer still takes back what this one left.
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* open.away;
          for (const { kind, name, id } of starts)
            expect(Option.getOrUndefined(yield* p.whereis(name))?.id, name).toBe(
              kind === "away" ? id : undefined,
            );
        }),
      );
    }).pipe(Effect.scoped),
  depth,
);

for (const moved of ["parent", "child"] as const)
  it.effect.prop(
    "W2 a child and a parent of two places refuse to open, with the " + moved + " moved",
    { ...draw, kind: pick(["own", "away"]) },
    ({ drawn, kind }) =>
      Effect.gen(function* () {
        const { ledger, open, starts } = yield* grown(drawn, [{ kind, over: false }]);
        yield* on(ledger, open.own);
        const changed = yield* memoryLedger();
        for (const [i, { name }] of starts.entries())
          for (const row of yield* rows(ledger, name)) {
            const body = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
              row.body,
            );
            const other = kind === "own" ? elsewhere : place;
            yield* changed.append(row.stream, row.id, {
              type: row.type,
              body: (i === 0) === (moved === "parent") ? { ...body, place: other } : body,
            });
          }
        expect(Exit.isFailure(yield* Effect.exit(on(changed, open.own)))).toBe(true);
      }).pipe(Effect.scoped),
    depth,
  );
