// L1 and L13 of the Records service (ticket 2268, .kalfa/quests/records-service-2268-PLAN.md), the type laws. Only the
// compiler judges them: the package's `typecheck` reads this file, and Vitest does not typecheck, so each body holds
// type checks only.
//
// Plants, one per law (run once, never kept):
// - L1: widen `list`'s error to `UnknownKind | PlatformError`: the exact-type line fails.
// - L13: merge a layer that needs a process spawner into `Records.layer`: the exact-services line fails. Ticket 3667: drop the
//   `flags` option, so `kalfa records search` cannot hand its flags to the start: the exact-options line fails.
// - L10 (ticket 3668): give `RecordKind` an optional `path` beside `files`: `files` is no longer the one place a kind
//   says which files are its records.
import { expectTypeOf, it } from "@effect/vitest";
import type { SettingGroup } from "@kalfa/config";
import type { Effect, FileSystem, Layer, Option, Path } from "effect";

import type { RecordKind, Summary } from "./RecordKind.ts";
import { type Record, Records, type UnknownKind } from "./Records.ts";
import type * as Settings from "./Settings.ts";

it("L1 type: `kinds` is an Effect of the kinds with no error and no services, `list` takes any name and fails only with UnknownKind, and both summaries are Options", () => {
  type Service = Records["Service"];

  expectTypeOf<Service["kinds"]>().toEqualTypeOf<Effect.Effect<ReadonlyArray<RecordKind>>>();
  expectTypeOf<Service["list"]>().toEqualTypeOf<
    (kind: string) => Effect.Effect<ReadonlyArray<Record>, UnknownKind>
  >();
  expectTypeOf<RecordKind["summary"]>().toEqualTypeOf<Option.Option<string>>();
  expectTypeOf<Record["summary"]>().toEqualTypeOf<Option.Option<Summary>>();
});

it("L13 type: `Records.layer(options)` needs exactly FileSystem and Path, fails only with SettingsError, and takes the flags of Records' settings", () => {
  expectTypeOf(Records.layer({ version: "1.0.0" })).toEqualTypeOf<
    Layer.Layer<Records, SettingGroup.SettingsError, FileSystem.FileSystem | Path.Path>
  >();
  expectTypeOf(Records.layer).parameter(0).toEqualTypeOf<{
    readonly version: string;
    readonly repo?: string;
    readonly here?: string;
    readonly flags?: SettingGroup.FlagValues<typeof Settings.all>;
  }>();
});

it("L10 type (ticket 3668): a kind's `files` is exactly a folder, under the repo or home, or a non-empty list of globs", () => {
  expectTypeOf<RecordKind["files"]>().toEqualTypeOf<
    | {
        readonly _tag: "folder";
        readonly path: typeof Settings.KindPath.Type | typeof Settings.HomePath.Type;
      }
    | { readonly _tag: "globs"; readonly globs: readonly [string, ...Array<string>] }
  >();
  expectTypeOf<RecordKind>().not.toHaveProperty("path");
});
