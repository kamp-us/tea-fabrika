// Stand-ins and generators for the laws of nested record kinds (ticket 3505, R1 to R5, .kalfa/quests/3505-PLAN.md): a
// repo held in memory (Records.files.test-support.ts), so no law reads a disk, starts git or reads the environment.
//
// A draw is a chain: the repo's root and 1 to 3 nested folders, each below the one before (`a/`, `a/b/`, `a/b/c/`). The
// root's settings file names 1 to 3 kinds and each nested file 0 to 2, each file maybe missing when it names none. A kind's
// name is made from its file and place, so names are unique along the chain; its folder is `docs-<n>/` at the root and
// `.kalfa/<name>/` in a nested file, written from the file's own folder. Each kind holds 0 to 3 records. The oracle is
// written from the draw: the folder each kind has from the root is its file's folder and its written path.
import type { SettingGroup } from "@kalfa/config";
import { ConfigProvider, Effect, Exit, FileSystem, Layer, Option, Path, Schema } from "effect";

import {
  blocks,
  type Disk,
  fileSystem,
  HOME,
  type KindText,
  ROOT,
  SETTINGS,
  WORDS,
} from "./Records.files.test-support.ts";
import { Records } from "./Records.ts";

export { ROOT };

const Folder = Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u));

const distinct = Schema.makeFilter(
  (folders: ReadonlyArray<string>) => new Set(folders).size === folders.length,
);

const Count = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** The chain: folders, how many kinds each file names, how many records each kind holds, and how deep `here` is. */
export const Nest = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMinLength(1), Schema.isMaxLength(3), distinct),
  /** Kinds named by the root file, then each nested file. */
  named: Schema.Array(Count(0, 2)).check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  root: Count(1, 3),
  /** Records in each kind, by the kind's place in the draw. */
  records: Schema.Array(Count(0, 3)).check(Schema.isMinLength(16), Schema.isMaxLength(16)),
  words: Schema.Array(Schema.Literals(WORDS)).check(Schema.isMinLength(16), Schema.isMaxLength(16)),
  depth: Count(0, 3),
});

export type Nest = typeof Nest.Type;

/** One kind of a draw: as its file writes it, and where its folder is from the root. */
interface Placed {
  readonly rank: number;
  readonly text: KindText;
  /** The folder from the root, which is the file's folder before the written path. */
  readonly from: string;
  readonly records: number;
}

/** The folder of the file at `rank`, from the root: nothing at the root, `a/b/` below it. */
export const folderAt = (folders: ReadonlyArray<string>, rank: number): string =>
  rank === 0 ? "" : `${folders.slice(0, rank).join("/")}/`;

/** The settings file at `rank`, from the root. */
export const fileAt = (folders: ReadonlyArray<string>, rank: number): string =>
  `${folderAt(folders, rank)}${SETTINGS}`;

/** The kinds each file of a draw names, root first. */
export const kindsOf = (nest: Nest): ReadonlyArray<ReadonlyArray<Placed>> => {
  let counter = 0;
  const depth = nest.folders.length;

  return Array.from({ length: depth + 1 }, (_, rank) =>
    Array.from({ length: rank === 0 ? nest.root : (nest.named[rank] ?? 0) }, (_, at): Placed => {
      const index = counter++;
      const name = `${nest.words[index] ?? "notes"}-${rank}${at}`;
      const written = rank === 0 ? `docs-${at}/` : `.kalfa/${name}/`;

      return {
        rank,
        text: { name, path: written, prompt: `The ${name} records.` },
        from: `${folderAt(nest.folders, rank)}${written}`,
        records: nest.records[index] ?? 0,
      };
    }),
  );
};

/** The disk of a draw: each file with kinds, and each kind's records, each with a heading for its summary. */
export const diskOf = (nest: Nest, files = kindsOf(nest)): Disk => {
  const text: Record<string, string> = {};

  files.forEach((placed, rank) => {
    if (placed.length > 0) {
      text[fileAt(nest.folders, rank)] = blocks(placed.map((kind) => kind.text));
    }

    for (const kind of placed) {
      for (let at = 0; at < kind.records; at++) {
        text[`${kind.from}${at}.md`] = `# About ${kind.text.name} ${at}\n`;
      }
    }
  });

  return { files: text };
};

/** The folder the program ran in: the folders down to `depth`, from the root. */
export const hereAt = (nest: Nest, depth = Math.min(nest.depth, nest.folders.length)): string =>
  depth === 0 ? ROOT : `${ROOT}/${nest.folders.slice(0, depth).join("/")}`;

/** What the kinds must be seen from `depth`: each file's down to it, root first, each folder from the root. */
export const expectedKinds = (nest: Nest, depth: number) =>
  kindsOf(nest)
    .slice(0, depth + 1)
    .flat()
    .map((kind) => ({ name: kind.text.name, path: kind.from, prompt: kind.text.prompt }));

// ---------------------------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------------------------

/** `Records.layer` on a disk, run from `here`. */
const layerAt = (disk: Disk, here: string) =>
  Records.layer({ version: "0.0.0", repo: ROOT, here }).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem)(fileSystem(disk)),
        Path.layer,
        ConfigProvider.layer(ConfigProvider.fromUnknown({ KALFA_HOME: HOME })),
      ),
    ),
  );

/** The kinds Records gives, as a person asks for them: name, folder and prompt. */
export const kindsFrom = (disk: Disk, here: string) =>
  Effect.gen(function* () {
    const records = yield* Records;
    const kinds = yield* records.kinds;

    return kinds.map(({ name, folder, prompt }) => ({
      name,
      path: Option.getOrUndefined(folder),
      prompt,
    }));
  }).pipe(Effect.provide(layerAt(disk, here)));

/** The paths of a kind's records, in the order Records gives them. */
export const listFrom = (disk: Disk, here: string, name: string) =>
  Effect.gen(function* () {
    const records = yield* Records;

    return (yield* records.list(name)).map(({ path }) => path);
  }).pipe(Effect.provide(layerAt(disk, here)));

/** The exit of starting Records on a disk. */
export const started = (disk: Disk, here: string) =>
  Effect.exit(Effect.asVoid(Records).pipe(Effect.provide(layerAt(disk, here))));

/** The one error a failed start holds. */
export const failure = (
  exit: Exit.Exit<unknown, SettingGroup.SettingsError>,
): SettingGroup.SettingsError | undefined =>
  Exit.isFailure(exit)
    ? exit.cause.reasons.flatMap((reason) => (reason._tag === "Fail" ? [reason.error] : []))[0]
    : undefined;
