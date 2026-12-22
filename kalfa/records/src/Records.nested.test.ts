// Nested record kinds (ticket 3505, laws R1 to R4 of .kalfa/quests/3505-PLAN.md): `Records.layer` started with the folder the
// program ran in (`here`) reads each nested `.kalfa/kalfa.toml` from the repo's root down to it, every kind's folder
// counted from its own file's folder. The repo is held in memory (Records.files.test-support.ts) and the draws are in
// Records.nested.test-support.ts. Each law reads Records through its public layer, and the oracle is written from the draw.
// Written before the code. R5, the command's side, is in cli.nested.test.ts. Ticket 3668's L5, at the end, adds a nested
// globs kind.
import { it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { blockLines, blocks, SETTINGS as ROOT_SETTINGS } from "./Records.files.test-support.ts";
import { distinctPaths, globsKind, nestedDraw } from "./Records.globs.test-support.ts";
import {
  expectedKinds,
  fileAt,
  failure,
  folderAt,
  hereAt,
  kindsFrom,
  kindsOf,
  listFrom,
  Nest,
  ROOT,
  diskOf,
  started,
} from "./Records.nested.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The place a fault is at, as data: the file a person reads. */
const pathOf = (error: { readonly place?: unknown } | undefined) => {
  const place = error?.place;

  return Schema.is(Schema.Struct({ path: Schema.String }))(place) ? place.path : undefined;
};

/** The place a fault is at, as data: the file and the line. */
const lineOf = (error: { readonly place?: unknown } | undefined) => {
  const place = error?.place;

  return Schema.is(Schema.Struct({ path: Schema.String, line: Schema.optionalKey(Schema.Int) }))(
    place,
  )
    ? place.line
    : undefined;
};

/** How deep the program ran in a draw: at most the chain. */
const depthOf = (nest: Nest) => Math.min(nest.depth, nest.folders.length);

// R1: the kinds seen from a folder are the root's, then each nearer file's.
// Plants, run once and never kept: start Records without `here`; leave `records.kinds` not joined.
it.effect.prop(
  "R1: seen from a folder, the kinds are the root's then each nearer file's, in file order, each folder counted from its file; seen from the root, only the root's",
  { nest: Nest },
  ({ nest }) =>
    Effect.gen(function* () {
      const disk = diskOf(nest);
      const depth = depthOf(nest);

      expect(yield* kindsFrom(disk, hereAt(nest, depth)), `from depth ${depth}`).toEqual(
        expectedKinds(nest, depth),
      );
      expect(yield* kindsFrom(disk, ROOT), "from the root").toEqual(expectedKinds(nest, 0));
    }),
  check,
);

// R3: a nested kind's records are read from the folder counted from its file.
// Plant: leave out `Setting.relative`, so a nested path counts from the root.
it.effect.prop(
  "R3: a nested kind's list reads its folder counted from its file's folder, and each record's path starts with that folder",
  { nest: Nest },
  ({ nest }) =>
    Effect.gen(function* () {
      const disk = diskOf(nest);
      const depth = depthOf(nest);

      for (const kind of kindsOf(nest)
        .slice(0, depth + 1)
        .flat()) {
        const wanted = Array.from(
          { length: kind.records },
          (_, at) => `${kind.from}${at}.md`,
        ).toSorted(byCodeUnits);
        const listed = yield* listFrom(disk, hereAt(nest, depth), kind.text.name);

        expect(listed, kind.text.name).toEqual(wanted);
        expect(listed.every((path) => path.startsWith(kind.from))).toBe(true);
      }
    }),
  check,
);

/** What a refusal of the whole list says, written here and never read from the code. */
const DIFFERENT_NAMES =
  "records.kinds is not a valid value. Expected record kinds of different names here and in the files above it.";

const DIFFERENT_FOLDERS =
  "records.kinds is not a valid value. Expected record kinds in different folders, none inside another.";

/** The file nearest `depth` that names a kind, which is where a fault of the whole list is placed. */
const nearest = (files: ReadonlyArray<ReadonlyArray<unknown>>, depth: number) =>
  files.slice(0, depth + 1).findLastIndex((placed) => placed.length > 0);

// R2: one name in two files of the chain.
// Plants: drop `distinct` from the whole-list check; let the nearer kind replace the parent's.
it.effect.prop(
  "R2: a kind name in two files of the chain stops the start, placed at the nearest file that names kinds",
  { nest: Nest },
  ({ nest }) =>
    Effect.gen(function* () {
      const files = kindsOf(nest).map((placed) => [...placed]);
      const later = 1 + (nest.depth % nest.folders.length);
      const first = files[0]?.[0];

      if (first === undefined) {
        return;
      }

      files[later]?.push({
        ...first,
        rank: later,
        text: { ...first.text, path: ".kalfa/again/" },
        from: "",
        records: 0,
      });

      const depth = Math.max(later, depthOf(nest));
      const disk = diskOf(nest, files);
      const at = fileAt(nest.folders, nearest(files, depth));
      const error = failure(yield* started(disk, hereAt(nest, depth)));

      expect(error?.reason).toBe("invalid");
      expect(pathOf(error)).toBe(at);
      expect(lineOf(error)).toBe(blockLines(disk.files[at] ?? "", 0).first);
      expect(error?.message).toContain(DIFFERENT_NAMES);
    }),
  check,
);

// R4: a folder inside another that only the rebased paths show.
// Plant: check `apart` per file only.
it.effect.prop(
  "R4: a nested kind whose folder sits inside another file's kind folder, or holds one, stops the start though each file alone passes",
  { nest: Nest, holds: Schema.Boolean },
  ({ nest, holds }) =>
    Effect.gen(function* () {
      const files = kindsOf(nest).map((placed) => [...placed]);
      const top = nest.folders[0] ?? "";
      const outer = { name: "outer", path: holds ? `${top}/x/y/` : `${top}/`, prompt: "Outer." };
      const inner = { name: "inner", path: holds ? "x/" : ".kalfa/notes/", prompt: "Inner." };

      files[0]?.push({ rank: 0, text: outer, from: outer.path, records: 0 });
      files[1]?.push({
        rank: 1,
        text: inner,
        from: `${folderAt(nest.folders, 1)}${inner.path}`,
        records: 0,
      });

      const depth = Math.max(1, depthOf(nest));
      const disk = diskOf(nest, files);
      const at = fileAt(nest.folders, nearest(files, depth));
      const error = failure(yield* started(disk, hereAt(nest, depth)));

      expect(error?.reason).toBe("invalid");
      expect(pathOf(error)).toBe(at);
      expect(lineOf(error)).toBe(blockLines(disk.files[at] ?? "", 0).first);
      expect(error?.message).toContain(DIFFERENT_FOLDERS);
    }),
  check,
);

// Plant (ticket 3668): prefix the folder before the `!`, so `!a/NOTE.md` becomes `pkg/!a/NOTE.md` and leaves nothing out.
it.effect.prop(
  "L5 property (ticket 3668): a globs kind from a nested `.kalfa/kalfa.toml` counts its globs, `!` ones too, from that file's folder: it lists the package's matching files, and no same-named file outside the package or in the folder its `!` glob names",
  { drawn: nestedDraw },
  ({ drawn: { pkg, drop, files } }) =>
    Effect.gen(function* () {
      const paths = distinctPaths(
        files.map(({ inside, dropped, folders }) =>
          [...(inside ? [pkg] : []), ...(dropped ? [drop] : folders), "NOTE.md"].join("/"),
        ),
      );
      const disk: Record<string, string> = {
        [ROOT_SETTINGS]: blocks([{ name: "decisions", path: "decisions/", prompt: "Decisions." }]),
        [`${pkg}/${ROOT_SETTINGS}`]: blocks([
          globsKind("local", ["**/NOTE.md", `!${drop}/NOTE.md`]),
        ]),
      };

      for (const path of paths) {
        disk[path] = "# A note\n";
      }

      const expected = paths
        .filter((path) => path.startsWith(`${pkg}/`) && path !== `${pkg}/${drop}/NOTE.md`)
        .toSorted(byCodeUnits);

      expect(yield* listFrom({ files: disk }, `${ROOT}/${pkg}`, "local")).toEqual(expected);
    }),
  check,
);
