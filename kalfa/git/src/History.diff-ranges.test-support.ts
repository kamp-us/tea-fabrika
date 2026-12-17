// A diff at its limits and a diff over a range: their classes and carriers. Part of the history value;
// History.test-support.ts re-exports what the laws use.

import { numbered, replaceAt } from "./History.diff-carrier.test-support.ts";
import { changeKey } from "./History.diffs.test-support.ts";
import {
  type Texture,
  type History,
  type FileSpec,
  file,
  type Node,
  BASE_SECONDS,
  textFile,
} from "./History.draw.test-support.ts";
import { at } from "./History.values.test-support.ts";

export const LIMIT_CLASSES = [
  "exactly the files limit",
  "one file more than the limit",
  "exactly the diff limit",
  "one byte more than the limit",
  "over both limits",
] as const;

/**
 * Two commits that differ in four files (one changed, one new, one gone, one whose mode only changes) beside two files that
 * do not change and are larger than the changed ones together, so a count that includes them is seen.
 */
export const limitCarrier = (
  texture: Texture,
): {
  readonly history: History;
  readonly before: ReadonlyArray<FileSpec>;
  readonly after: ReadonlyArray<FileSpec>;
} => {
  const [a, b, c, d] = [
    at(texture.blobs, 0),
    at(texture.blobs, 1),
    at(texture.blobs, 2),
    at(texture.blobs, 3),
  ];
  const p = at(texture.parts, 0);
  const big = (k: number): Uint8Array =>
    Uint8Array.from({ length: 4000 }, (_, i) => (i * 7 + k) & 255);
  const longer = Uint8Array.from([...a, 0x41]);

  const before = [
    file(`u${p}1`, big(1)),
    file(`u${p}2`, big(2)),
    file(`c${p}`, a),
    file(`g${p}`, b),
    file(`m${p}`, d, "100644"),
  ];

  const after = [
    file(`u${p}1`, big(1)),
    file(`u${p}2`, big(2)),
    file(`c${p}`, longer),
    file(`n${p}`, c),
    file(`m${p}`, d, "100755"),
  ];

  const seedSignature = at(texture.signatures, 0);

  const nodes = [before, after].map((files, i): Node => ({
    parents: i === 0 ? [] : [0],
    author: { ...seedSignature, seconds: BASE_SECONDS + i, offset: "+0000" },
    committer: { ...seedSignature, seconds: BASE_SECONDS + i, offset: "+0000" },
    message: `limit ${i}`,
    files,
  }));

  return { history: { nodes, refs: [], shallow: [] }, before, after };
};

/** The classes of `rangePatchId`: the drawn ranges, then the shapes of history and the shallow cut the law adds. */
export const RANGE_PATCH_CLASSES = [
  "(o) the branch before the upstream moved",
  "(o) the branch rebased onto the upstream",
  "(o) the upstream merged into the branch",
  "(o) the branch's own commits, two of them",
  "(r) the tip is its merge base",
  "(r) the tip is the upstream",
  "(p) no common history",
  "(p) a criss-cross with two merge bases",
  "(q) a shallow repository",
] as const;

/** One range of the carrier below: what it is measured against, its tip, and the one merge base the model names. */
export interface RangeCase {
  readonly label: string;
  readonly classes: ReadonlyArray<string>;
  readonly upstream: number;
  readonly commit: number;
  /** The one merge base of the two, by index. */
  readonly base: number;
  /** The model's key of the change from the base to the tip: equal keys are one edit; `undefined` is no change. */
  readonly key: string | undefined;
}

export interface RangeCarrier {
  readonly history: History;
  readonly cases: ReadonlyArray<RangeCase>;
}

/**
 * A main that moves on (`M0`, then `M1` with another file changed) and one edit of a source file made in other ways: on `M0`
 * (`B1`), rebased onto `M1` (`B2`), made on `M0` and `M1` merged into it (`B3`), and made in two commits (`B4`, `B5`), beside a
 * different edit (`B6`). Every range holds the one edit or none, from its merge base.
 */
export const rangeCarrier = (texture: Texture): RangeCarrier => {
  const p = at(texture.parts, 0);
  const q = at(texture.parts, 1);
  const r = at(texture.parts, 2);
  const src = `s${p}/f${q}`;
  const base = numbered(p, 5);
  const readme = (version: string): FileSpec => textFile(`n${q}`, `${r}:${version}\n`);
  const source = (lines: ReadonlyArray<string>): FileSpec => textFile(src, lines.join(""));
  const drawn = replaceAt(base, 2, `${p}:new2\n`);
  const seed = at(texture.signatures, 0);
  const nodes: Array<Node> = [];

  const commit = (parents: ReadonlyArray<number>, files: ReadonlyArray<FileSpec>): number => {
    const i = nodes.length;

    nodes.push({
      parents,
      author: { ...seed, seconds: BASE_SECONDS + i, offset: "+0000" },
      committer: { ...seed, seconds: BASE_SECONDS + i, offset: "+0000" },
      message: `range ${i}`,
      files,
    });

    return i;
  };

  const m0 = commit([], [readme("one"), source(base)]);
  const m1 = commit([m0], [readme("two"), source(base)]);
  const b1 = commit([m0], [readme("one"), source(drawn)]);
  const b2 = commit([m1], [readme("two"), source(drawn)]);
  const b3 = commit([b1, m1], [readme("two"), source(drawn)]);
  const b4 = commit([m0], [readme("one"), source(replaceAt(base, 2, `${p}:tmp2\n`))]);
  const b5 = commit([b4], [readme("one"), source(drawn)]);
  const b6 = commit([m0], [readme("one"), source(replaceAt(base, 2, `${p}:other2\n`))]);

  const cases: ReadonlyArray<Omit<RangeCase, "key">> = [
    { label: "the branch on its own base", classes: [], upstream: m0, commit: b1, base: m0 },
    {
      label: "the branch before main moved",
      classes: ["(o) the branch before the upstream moved"],
      upstream: m1,
      commit: b1,
      base: m0,
    },
    {
      label: "the branch rebased onto the new main",
      classes: ["(o) the branch rebased onto the upstream"],
      upstream: m1,
      commit: b2,
      base: m1,
    },
    {
      label: "the new main merged into the branch",
      classes: ["(o) the upstream merged into the branch"],
      upstream: m1,
      commit: b3,
      base: m1,
    },
    {
      label: "two commits that make the one edit",
      classes: ["(o) the branch's own commits, two of them"],
      upstream: m1,
      commit: b5,
      base: m0,
    },
    { label: "another edit", classes: [], upstream: m1, commit: b6, base: m0 },
    {
      label: "the tip is the merge base",
      classes: ["(r) the tip is its merge base"],
      upstream: m1,
      commit: m0,
      base: m0,
    },
    {
      label: "the tip is the upstream",
      classes: ["(r) the tip is the upstream"],
      upstream: m1,
      commit: m1,
      base: m1,
    },
  ];

  return {
    history: { nodes, refs: [], shallow: [] },
    cases: cases.map((each) => ({
      ...each,
      key: changeKey(nodes[each.base]?.files ?? [], nodes[each.commit]?.files ?? []),
    })),
  };
};
