import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import { depth, draws, fixture, refused } from "./Tree.test-support.ts";

it.effect.prop(
  "T12 one project role membership controls independent room grants and respects the grantor",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { browser, room, name, path, add, grant, fact, me, them, setup, guest } =
        yield* fixture(draw);
      const tree = yield* browser();
      const other = room + "other";
      const role = "role:review" + draw.id;
      for (const id of draw.order ? [room, other] : [other, room]) {
        yield* add("public", id, id === room ? name : other, "own");
        yield* setup(id);
        yield* grant(id, "readRole", role).pipe(Effect.flip);
      }
      yield* fact(role, "owner", me, "First");
      for (const id of [room, other]) yield* grant(id, "readRole", role);
      yield* grant(room, "writeRole", role);
      yield* grant(other, "useRole", role);
      yield* Effect.flip(fact(role, "member", them, "Write", guest));
      const check = Effect.fnUntraced(function* (active: boolean) {
        for (const id of [room, other]) {
          for (const action of ["read", "write", "use"] as const) {
            const expected =
              active && (action === "read" || (action === "write" ? id === room : id === other));
            expect(Result.isSuccess(yield* Effect.result(tree.check(id, action)))).toBe(expected);
          }
        }
      });
      yield* check(false);
      const joined = yield* fact(role, "member", them);
      yield* check(true);
      const left = yield* tree.open(path);
      const right = yield* tree.open("/public/" + other);
      expect(left.read.since).toEqual(joined.position);
      expect(right.read.since).toEqual(joined.position);
      yield* fact(role, "member", them, "Delete");
      yield* check(false);
      const restored = yield* fact(role, "member", them);
      yield* check(true);
      for (const read of [left.read, right.read]) yield* refused(tree.resume(read), "ended");
      expect((yield* tree.open(path)).read.since).toBe(restored.position);
      expect((yield* tree.open("/public/" + other)).read.since).toBe(restored.position);
      yield* fact(role, "member", them, "Delete");
      const stale = fact(role, "member", them);
      yield* grant(other, "user", me, "Delete");
      yield* Effect.flip(stale);
      yield* check(false);
    }),
  depth,
);
