import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { browse, Directory, RoomDoor, TreeRefused } from "./index.ts";

it.effect.prop(
  "T3 a failed check anywhere along the route or in the listing gives no rows",
  {
    suffix: Arbitrary.schema(Schema.Int),
    depth: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
  },
  ({ suffix, depth }) =>
    Effect.gen(function* () {
      const view = new Directory();
      const ids = ["root", "public"];
      let parent = "public";
      for (let i = 0; i <= depth; i++) {
        const id = "room" + suffix + "-" + i;
        ids.push(id);
        Result.getOrThrow(
          view.apply({ _tag: "added", parent, entry: { id, kind: "room", name: "v(" + i + ")" } }),
        );
        parent = id;
      }
      const path = "/public" + Array.from({ length: depth }, (_, i) => "/v(" + i + ")").join("");
      for (const bad of ids) {
        const seen: string[] = [];
        const result = yield* browse(view, path).pipe(
          Effect.provideService(RoomDoor, {
            check: (room, access) => {
              expect(access).toBe("read");
              seen.push(room);
              return room === bad
                ? Result.fail(new TreeRefused({ reason: "unavailable" }))
                : Result.void;
            },
          }),
          Effect.flip,
        );
        expect(result.reason).toBe("unavailable");
        expect(seen).toEqual(ids.slice(0, ids.indexOf(bad) + 1));
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 5, full: 30 }) } },
);
