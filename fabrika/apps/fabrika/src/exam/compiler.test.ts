// B3 (ticket 3197): `pnpm lint:compiler` reads the files its filter keeps. On effect 4.2 `FileSystem.glob` takes one
// `PathFilter.Input`, so the filter is a named value, judged here on generated paths with `PathFilter.excludes`, the
// same test `glob` runs on each path it walks.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { PathFilter } from "effect";
import * as fc from "fast-check";

import { sourceFiles } from "./compiler.ts";

const runs = { numRuns: runsFor({ fast: 100, full: 1000 }) };

/** A plain folder or file name: no leading dot, never `node_modules`. */
const plain = fc.stringMatching(/^[a-z][a-z0-9_-]{0,7}$/u);

/** (q) A `.tsx` file under `fabrika/`, every name on its way plain. */
const kept = fc
  .record({ folders: fc.array(plain, { maxLength: 4 }), file: plain })
  .map(({ folders, file }) => ["fabrika", ...folders, `${file}.tsx`]);

/** Inserts `name` among the folders of a kept path, at a drawn depth below `fabrika/`. */
const withFolder = (name: fc.Arbitrary<string>) =>
  fc.record({ path: kept, name, at: fc.nat() }).map(({ path, name, at }) => {
    const i = 1 + (at % (path.length - 1));

    return [...path.slice(0, i), name, ...path.slice(i)];
  });

/** (p) A kept path with a dot-named folder at a drawn depth. */
const underDotFolder = withFolder(plain.map((name) => `.${name}`));

/** (p) A kept path whose file name starts with a dot. */
const dotFile = kept.map((path) => [...path.slice(0, -1), `.${path.at(-1)}`]);

/** (r) A kept path with a `node_modules` folder at a drawn depth. */
const underNodeModules = withFolder(fc.constant("node_modules"));

/** A kept path moved out of `fabrika/`, or given another extension. */
const elsewhere = fc.oneof(
  kept.chain((path) =>
    fc
      .constantFrom("kalfa", "apps", "fabrikalfa", "next", "fabrikas")
      .map((top) => [top, ...path.slice(1)]),
  ),
  kept.chain((path) =>
    fc
      .constantFrom(".ts", ".jsx", ".tsx.map", ".TSX")
      .map((ext) => [...path.slice(0, -1), path.at(-1)!.replace(/\.tsx$/u, ext)]),
  ),
);

const excluded = (path: ReadonlyArray<string>) => PathFilter.excludes(sourceFiles, path.join("/"));

describe("B3: the compiler lint's file filter", () => {
  it("B3: keeps every .tsx under fabrika/ below no dot-named folder and no node_modules, and nothing else", () => {
    fc.assert(
      fc.property(kept, (path) => {
        expect(excluded(path)).toBe(false);
      }),
      runs,
    );

    fc.assert(
      fc.property(fc.oneof(underDotFolder, dotFile, underNodeModules, elsewhere), (path) => {
        expect(excluded(path)).toBe(true);
      }),
      runs,
    );
  });
});
