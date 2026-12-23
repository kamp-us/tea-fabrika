// The saved file is replaced whole or not at all, and only its owner may read it.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Option, Path } from "effect";

import { disk } from "./Disk.test-support.ts";
import { load, save } from "./Store.ts";
import { merged, snapshot } from "./Story.test-support.ts";

const FILE = "/home/<name>/.kalfa/measure/delivery.json";

describe("F1, the saved file", () => {
  it.effect(
    "pinned: it is written beside, then renamed, for its owner only, and reads back the same",
    () =>
      Effect.gen(function* () {
        const at = disk({ [FILE]: "old" });
        const saved = snapshot({ merged: [merged(1, 0, 50)] });

        yield* Effect.gen(function* () {
          yield* save(FILE, saved);
          expect(yield* load(FILE)).toEqual(Option.some(saved));
        }).pipe(Effect.provide([at.layer, Path.layer]));

        expect(at.steps).toEqual(["folder /home/<name>/.kalfa/measure", "write", "rename"]);
        expect(at.modes.get(FILE)).toBe(0o600);
        expect([...at.files.keys()]).toEqual([FILE]);
      }),
  );

  it.effect(
    "pinned: a write or a rename that fails leaves the old file and nothing beside it",
    () =>
      Effect.gen(function* () {
        for (const broken of ["write", "rename"] as const) {
          const at = disk({ [FILE]: "old" }, broken);
          const exit = yield* save(FILE, snapshot()).pipe(
            Effect.provide([at.layer, Path.layer]),
            Effect.exit,
          );

          expect(Exit.isFailure(exit)).toBe(true);
          expect([...at.files]).toEqual([[FILE, "old"]]);
        }
      }),
  );

  it.effect(
    "pinned: no file is none, and a file that does not read is a failure that quotes nothing",
    () =>
      Effect.gen(function* () {
        expect(yield* load(FILE).pipe(Effect.provide([disk().layer, Path.layer]))).toEqual(
          Option.none(),
        );
        for (const text of ["{ half", '{"_tag":"Snapshot","version":2,"secret":"private text"}']) {
          const error = yield* load(FILE).pipe(
            Effect.provide([disk({ [FILE]: text }).layer, Path.layer]),
            Effect.flip,
          );
          expect(error._tag).toBe("StoreError");
          expect(error.message).not.toContain("private");
          expect(error.message).toContain("--refresh");
        }
      }),
  );
});
