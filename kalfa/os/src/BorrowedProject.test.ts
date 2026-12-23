// A role that nobody chose is the start file's process of that name. To a script with a line on it, it is a borrowed process as any other.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Schema } from "effect";

import { roomFor, world } from "./BorrowedLines.test-support.ts";
import { read } from "./Send.test-support.ts";
import { summon } from "./ServiceCheck.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
const pass = `from ./tickets use sync_log
use @x
use @y
sync_log as log
@x: synced -> @y.synced`;
const below = "from . use pass\nuse @x\nuse @y\npass as p";
const roles = { x: "provider", y: "provider", provider: "provider" };
const called = `from . use sync_tickets
use @provider
sync_tickets as i`;

// B4. Plants: lend the script no process that the project chose; or listen from the first step on.
it.effect.prop(
  "B4 property: a script hears the start file's process behind a role nobody chose from its own line on, and sends to it only for who may use its room, here and in a script it calls",
  { ...draws, deep: Arbitrary.schema(Schema.Boolean) },
  ({ deep, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { called }, [], roles, false, "there" + draw.id);
      const { room } = yield* roomFor(f, "there" + draw.id, f.them);
      const { provider } = yield* summon(f, "first", { provider: ["provider", room] });
      const board = provider!.to;
      yield* f.start("sync_tickets as first", {});
      yield* f.still;
      yield* f.tell(board, "synced", 1);
      yield* f.still;
      // The project took the line, and saves the start of its job later.
      const starts = yield* Deferred.make<void>();
      f.held.starts = starts;
      const line = (deep ? "called" : "sync_tickets") + " as job";
      expect((yield* f.type(line, {}))._tag).toBe("accepted");
      yield* f.tell(board, "synced", 2);
      yield* f.still;
      yield* Deferred.succeed(starts, undefined);
      const outer = yield* f.last;
      const job = deep ? yield* f.child(outer.id, 0) : outer;
      const ends = yield* f.endsOf(job, board);
      yield* f.still;
      expect(yield* f.inbox(ends.log, job)).toEqual([["confirm", 2]]);
      // The script's own room lets this person in, and the provider's does not.
      yield* f.tell(ends.updates, "look", 3, f.owner);
      yield* f.tell(ends.updates, "look", 6);
      yield* f.still;
      expect(yield* f.inbox(board, job)).toEqual([["apply", 6]]);
      expect(yield* f.refusals(job)).toEqual(["denied"]);
      expect((yield* f.inbox(ends.log, job)).at(1)).toEqual(["confirm", 6]);
      expect(yield* f.over(outer)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B13. Plants: leave the roles that the project fills out of the check at the prompt; or name the other job to anybody.
it.effect.prop(
  "B13 property: a loop through roles that the start file fills is refused at the prompt, and says the other job and its room only to who may read that room",
  { ...draws, deep: Arbitrary.schema(Schema.Boolean) },
  ({ deep, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { pass, below }, [], roles);
      const { room, path } = yield* roomFor(f, "shut" + draw.id, f.me);
      yield* summon(f, "first", { x: ["provider"], y: ["provider"] });
      const crossed = "pass with { x: @y, y: @x } as other";
      const other = yield* f.start(crossed, {}, { by: f.owner, path });
      yield* f.still;
      const line = (deep ? "below" : "pass") + " as mine";
      const rows = (yield* read(f.ledger)).length;
      const says = Effect.fnUntraced(function* (by: typeof f.guest) {
        const reply = yield* f.type(line, {}, { by });
        expect(reply).toMatchObject({ _tag: "refused", fault: { code: "cycle" } });
        expect((yield* read(f.ledger)).length).toBe(rows);
        return reply._tag === "refused" ? reply.fault.explanation : "";
      });
      const loop = "An automatic loop can run without a limit\\. Another running job shares @[xy]";
      expect(yield* says(f.guest)).toMatch(new RegExp(`^${loop}\\.$`, "u"));
      expect(yield* says(f.owner)).toMatch(new RegExp(`^${loop}: @other in ${path}\\.$`, "u"));
      yield* f.end({ ...other, room });
      yield* f.ended(other);
      const job = yield* f.start(line, {});
      yield* f.still;
      expect(yield* f.over(job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B16. Plants: refuse any program but the one the script was read with; or look at no line of the program that the start file's process runs.
for (const [kind, what] of [
  ["noted", "says one more field"],
  ["later", "is another build"],
] as const)
  it.effect.prop(
    `B16 property: a role nobody chose takes the start file's process also when its program ${what}, as long as it fits: the lines run, here and in a script it calls`,
    { ...draws, deep: Arbitrary.schema(Schema.Boolean) },
    ({ deep, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* world(draw, { called }, [], roles);
        const { provider } = yield* summon(f, "first", { provider: [kind] });
        const outer = yield* f.start((deep ? "called" : "sync_tickets") + " as job", {});
        const job = deep ? yield* f.child(outer.id, 0) : outer;
        const ends = yield* f.endsOf(job, provider!.to);
        yield* f.still;
        yield* f.tell(provider!.to, "synced", 2);
        yield* f.still;
        expect(yield* f.inbox(ends.log, job)).toEqual([["confirm", 2]]);
        expect(yield* f.over(outer)).toBe(false);
      }).pipe(Effect.scoped),
    times,
  );
for (const [kind, what] of [
  ["mute", "never says the event of a line"],
  ["deaf", "does not take the input of a line"],
] as const)
  it.effect.prop(
    `B16 property: a role nobody chose does not take the start file's process when its program ${what}: the start is refused at the prompt before anything is saved`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, { called }, [], roles);
        yield* summon(f, "first", { provider: [kind] });
        const rows = (yield* read(f.ledger)).length;
        for (const script of ["sync_tickets", "called"])
          expect(yield* f.type(script + " as job", {}), script).toMatchObject({
            _tag: "refused",
            fault: { code: "contract" },
          });
        expect((yield* read(f.ledger)).length).toBe(rows);
      }).pipe(Effect.scoped),
    times,
  );
