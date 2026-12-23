// The one thing the disk in memory cannot prove: a real file ends with the owner's rights alone.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Option } from "effect";

import { load, save } from "./Store.ts";
import { snapshot } from "./Story.test-support.ts";

it.layer(NodeServices.layer)("F1 on a real disk", (live) => {
  live.effect(
    "a saved file reads back, belongs to its owner alone, and has nothing beside it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const folder = `${yield* fs.makeTempDirectoryScoped()}/new/measure`;
        const file = `${folder}/delivery.json`;

        yield* save(file, snapshot());
        yield* save(file, snapshot({ repository: "o/second" }));

        expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
        expect(yield* fs.readDirectory(folder)).toEqual(["delivery.json"]);
        expect(Option.map(yield* load(file), ({ repository }) => repository)).toEqual(
          Option.some("o/second"),
        );
      }),
  );
});
