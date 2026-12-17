// Ticket 3504, kalfa/cli, fix round 1: how a copy's folder is known (internal/copy.ts).
// `own` is the running copy's folder and `folderOf` an installed copy's, each as a real path, so a workspace link and the
// folder it points to are one copy and `kalfa` never hands a run to itself; `kalfaBin` is the file an installed copy's
// manifest names for the `kalfa` command.
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Option, Path, Schema } from "effect";

import { decide, folderOf, kalfaBin, own } from "./internal/copy.ts";

const check = { arbitrary: { seed: 119120, runs: 100 } };

const Folder = Schema.String.check(Schema.isPattern(/^\/[a-z]{2,6}$/u));

const Places = Schema.Struct({ real: Folder, linkA: Folder, linkB: Folder, other: Folder }).check(
  Schema.makeFilter(
    (all) =>
      new Set([all.real, all.linkA, all.linkB, all.other]).size === 4 ||
      "the four folders are different",
  ),
);

// D6. Plants: make `own` answer a folder that no copy has: the copy that is running defers to itself, and `decide` answers
// `defer` for the copy it is.
it.effect.prop(
  "D6: the running copy and an installed copy reached through a link are one copy, as real paths: own and folderOf agree on the folder the links lead to, so decide never defers to itself, and a copy elsewhere is deferred to",
  { places: Places },
  ({ places }) =>
    Effect.gen(function* () {
      const manifest = (folder: string) => `${folder}/package.json`;

      const mine = yield* own(manifest(places.linkA), `${places.linkA}/src`);
      const installed = yield* folderOf(manifest(places.linkB));
      const elsewhere = yield* folderOf(manifest(places.other));
      const unnamed = yield* own(undefined, `${places.linkA}/src`);

      expect(mine).toBe(places.real);
      expect(installed).toBe(places.real);
      expect(unnamed).toBe(places.real);

      const bin = Option.some(`${places.real}/bin.js`);

      expect(
        decide({ skip: false, own: mine, nearest: Option.some({ folder: installed, bin }) })._tag,
      ).toBe("here");
      expect(
        decide({ skip: false, own: mine, nearest: Option.some({ folder: elsewhere, bin }) })._tag,
      ).toBe("defer");
    }).pipe(
      Effect.provide([
        Path.layer,
        FileSystem.layerNoop({
          realPath: (path) =>
            Effect.succeed(
              { [places.linkA]: places.real, [places.linkB]: places.real }[path] ?? path,
            ),
        }),
      ]),
    ),
  check,
);

const Bin = Schema.Union([
  Schema.Undefined,
  Schema.String.check(Schema.isPattern(/^\.\/[a-z]{1,6}\.js$/u)),
  Schema.Struct({
    kalfa: Schema.String.check(Schema.isPattern(/^\.\/[a-z]{1,6}\.js$/u)),
    other: Schema.String,
  }),
  Schema.Struct({ kalfa: Schema.String.check(Schema.isPattern(/^\.\/[a-z]{1,6}\.js$/u)) }),
  Schema.Struct({ other: Schema.String }),
  Schema.Struct({ kalfa: Schema.Finite }),
]);

// D7. Plants: leave out the string form: red on a string; read `other` when `kalfa` is not there: red on the other table.
it.prop(
  "D7: a manifest's bin names the kalfa command as a string, or as the table's kalfa text; no bin, a table without kalfa text and a kalfa that is not text name none",
  { bin: Bin },
  ({ bin }) => {
    const wanted =
      typeof bin === "string"
        ? Option.some(bin)
        : typeof bin === "object" && bin !== null && "kalfa" in bin && typeof bin.kalfa === "string"
          ? Option.some(bin.kalfa)
          : Option.none();

    expect(kalfaBin(bin)).toEqual(wanted);
  },
  check,
);
