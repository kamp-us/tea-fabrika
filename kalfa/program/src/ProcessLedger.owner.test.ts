import { expect, it } from "@effect/vitest";
import type { RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Cause, Effect, Exit, Option, Schema } from "effect";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program } from "./index.ts";
import { entriesOf, memoryLedger } from "./JournalLedger.test-support.ts";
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

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "it opened";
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
    { ...draw, kind: pick(kinds), over: pick([true, false]) },
    ({ drawn, kind, over }) =>
      Effect.gen(function* () {
        const { ledger, open, starts } = yield* grown(drawn, [{ kind, over }]);
        yield* on(ledger, open.own);
        // The child is always there. An ended parent keeps its rows, but no longer holds its name.
        const child = starts.at(-1)!;
        const parent = nameOf(child.name.slice(0, -"/child".length));
        const copied = Effect.fnUntraced(function* (move: boolean) {
          const copy = yield* memoryLedger();
          for (const name of [parent, child.name])
            for (const row of yield* rows(ledger, name)) {
              const body = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
                row.body,
              );
              const other = kind === "away" ? place : elsewhere;
              const moves = move && (name === parent) === (moved === "parent") && "place" in body;
              yield* copy.append(row.stream, row.id, {
                type: row.type,
                body: moves ? { ...body, place: other } : body,
              });
            }
          for (const { name, id } of starts)
            for (const row of yield* entriesOf(ledger, "journal/" + name + "#" + id))
              yield* copy.append(row.stream, row.id, { type: row.type, body: row.body });
          return yield* Effect.exit(on(copy, open.own));
        });
        expect(Exit.isSuccess(yield* copied(false)), "the same rows, not moved").toBe(true);
        expect(refusal(yield* copied(true))).toContain("invalid parent");
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "W3 a start of this place under another root, or under this root with no room, refuses to open",
  { ...draw, room: pick([true, false]) },
  ({ drawn, room }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const open = (id: typeof root) =>
        ProcessLedger.recover({ place, root: id, programs: [plain] });
      const spec = { name: nameOf(drawn), program: plain, ...(room ? { room: "room" } : {}) };
      yield* on(
        ledger,
        Effect.flatMap(open(root), (p) => p.start(spec, { id: "start", root, caller })),
      );
      const other = Process.Id.make("0b1f6a52-8f0e-4c55-8a3e-52b7c1d0e9f4");
      expect(refusal(yield* Effect.exit(on(ledger, open(room ? other : root))))).toContain(
        "invalid root",
      );
    }).pipe(Effect.scoped),
  depth,
);
