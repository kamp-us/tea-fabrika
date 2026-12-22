// The listing verbs from a nested folder (ticket 3505, law R5 of .kalfa/quests/3505-PLAN.md): `kalfa records` and
// `kalfa records <kind>` run with the folders `kalfa` gives every subcommand, the repo's root and the folder it ran in. Each
// law runs the `records` command with `Command.runWith` on a repo held in memory (cli.list.test-support.ts), as the
// listing laws do, and reads the lines it wrote from `TestConsole`. Written before the code.
import { expect, it } from "@effect/vitest";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, Layer } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { fields, listLayers } from "./cli.list.test-support.ts";
import { records } from "./cli.ts";
import type { Disk } from "./Records.files.test-support.ts";
import {
  diskOf,
  expectedKinds,
  hereAt,
  kindsOf,
  Nest,
  ROOT,
} from "./Records.nested.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

/** Runs `records ...args` as `kalfa` does from `here`: its exit, the lines it wrote to standard output, and its reports' codes. */
const run = (args: ReadonlyArray<string>, disk: Disk, here: string) =>
  Effect.gen(function* () {
    const logs = (yield* TestConsole.logLines).length;

    const { exit, reported } = yield* Effect.gen(function* () {
      const exit = yield* Effect.exit(Command.runWith(records, { version: "0.0.0" })(args));

      return { exit, reported: yield* TestDiagnostics.reported };
    }).pipe(Effect.provide(Layer.merge(listLayers(disk, here), TestDiagnostics.layer)));

    return {
      exit,
      printed: (yield* TestConsole.logLines).slice(logs).map(String),
      codes: reported.map(({ code }) => code),
    };
  });

// Plant: build `recordsLayer` from `Path.resolve()` for both folders, so the folder the program ran in is the root.
it.effect.prop(
  "R5: `records` lists a nested file's kinds when the program ran inside its folder and not when it ran at the root, and `records <kind>` lists that kind's records only then",
  { nest: Nest },
  ({ nest }) =>
    Effect.gen(function* () {
      const depth = Math.min(nest.depth, nest.folders.length);
      const disk = diskOf(nest);

      for (const [at, here] of [
        [depth, hereAt(nest, depth)],
        [0, ROOT],
      ] as const) {
        const listing = yield* run([], disk, here);

        expect(Exit.isSuccess(listing.exit), String(listing.exit)).toBe(true);
        expect(listing.printed.map(fields)).toEqual(
          expectedKinds(nest, at).map((kind) => [kind.name, kind.path, kind.prompt]),
        );
      }

      // A nested kind with records: listed from inside its folder, no kind at the root.
      const nested = kindsOf(nest)
        .slice(1, depth + 1)
        .flat()
        .find((kind) => kind.records > 0);

      if (nested !== undefined) {
        const inside = yield* run([nested.text.name], disk, hereAt(nest, depth));
        const outside = yield* run([nested.text.name], disk, ROOT);

        expect(inside.codes).toEqual([]);
        expect(
          inside.printed
            .map(fields)
            .slice(1)
            .map((line) => line[0]),
        ).toHaveLength(nested.records);
        expect(outside.codes).toEqual(["records/unknown-kind"]);
      }
    }),
  check,
);
