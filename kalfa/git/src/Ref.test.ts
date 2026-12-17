import { Buffer } from "node:buffer";

// G10 and G11: git's order for ref names and its rule for a ref in the way, each checked against an oracle written here.
// The oracles stay outside the code under test: Node's own `Buffer.compare` on the names' UTF-8 bytes, and a compare of
// the names' `/`-split parts.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Option, Schema } from "effect";

import { intBetween, partArb, refAccepted } from "./History.test-support.ts";
import * as Ref from "./Ref.ts";

const RUNS = { arbitrary: { runs: 200, seed: 119120 } };

const refName = (text: string): Ref.RefName => Schema.decodeSync(Ref.RefName)(text);

// The sign of git's answer: `Buffer.compare` on the UTF-8 bytes, as `strcmp` in git's ref-filter.c.
const byGit = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));

// JavaScript's own order, by UTF-16 units.
const byUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// A compare part by part, split on `/`: a wrong rule the classes must tell apart from git's.
const byParts = (a: string, b: string): number => {
  const x = a.split("/");
  const y = b.split("/");

  for (let index = 0; index < Math.min(x.length, y.length); index++) {
    const sign = byGit(x[index] ?? "", y[index] ?? "");

    if (sign !== 0) {
      return sign;
    }
  }

  return x.length - y.length;
};

const sign = (n: number): number => Math.sign(n);

// Whether `run` is a strict leading run of `whole`'s parts: `refs/heads/a` of `refs/heads/a/b`, never of itself.
const leads = (run: string, whole: string): boolean => {
  const x = run.split("/");
  const y = whole.split("/");

  return x.length < y.length && x.every((part, index) => part === y[index]);
};

// The oracle for G11: the smallest by git's bytes of the names that lead `ref` or that `ref` leads.
const expectedInTheWay = (ref: string, among: ReadonlyArray<string>): Option.Option<string> =>
  Option.fromUndefinedOr(
    among.filter((other) => leads(other, ref) || leads(ref, other)).toSorted(byGit)[0],
  );

/** The pairs of G10, by class, from drawn parts. */
const orderPairs = (
  p: string,
  q: string,
  r: string,
): ReadonlyArray<readonly [label: string, a: string, b: string]> => [
  [
    "(a) U+FF5A against a character outside the Basic Multilingual Plane",
    `refs/heads/${p}ｚ${q}`,
    `refs/heads/${p}\u{1F600}${r}`,
  ],
  [
    "(a) U+E000 against a character outside the Basic Multilingual Plane",
    `refs/heads/${p}`,
    `refs/heads/${p}\u{1D4B3}`,
  ],
  ["(b) - against /", `refs/heads/${p}-${q}`, `refs/heads/${p}/${r}`],
  ["(b) . against /", `refs/heads/${p}.${q}`, `refs/heads/${p}/${r}`],
  ["(c) a text prefix with no / between", `refs/heads/${p}`, `refs/heads/${p}${q}`],
  ["(c) the longer by length first by bytes", `refs/heads/${p}b`, `refs/heads/${p}a${q}`],
  ["(c) longer by bytes, shorter by UTF-16 units", `refs/heads/${p}设`, `refs/heads/${p}ab`],
  ["(d) the same name as two values", `refs/heads/${p}`, ["refs", "heads", p].join("/")],
];

const ORDER_CLASSES = ["(a)", "(b)", "(c)", "(d)"];

// What each class must show in the drawn pair, so a class that stops reaching its point fails the law.
const orderReach = (label: string, a: string, b: string): boolean =>
  label.startsWith("(a)")
    ? sign(byUnits(a, b)) !== sign(byGit(a, b))
    : label.startsWith("(b)")
      ? sign(byParts(a, b)) !== sign(byGit(a, b))
      : label.startsWith("(c) a text")
        ? b.startsWith(a) && !b.slice(a.length).startsWith("/") && a !== b
        : label.startsWith("(c) the longer")
          ? a.length < b.length && byGit(a, b) > 0
          : label.startsWith("(c) longer by bytes")
            ? a.length < b.length && Buffer.byteLength(a) > Buffer.byteLength(b) && byGit(a, b) > 0
            : a === b;

// Plant: `(a, b) => (a < b ? -1 : 1)`: red by (a) and (d). `a.localeCompare(b)`: red by (b). Compare part by part, split
// on `/`: red by (b). Compare lengths first: red by (c).
it.prop(
  "G10 Ref.Order is git's order: the sign of Buffer.compare on the two names' UTF-8 bytes for every pair drawn, and 0 only for the same name",
  { p: partArb, q: partArb, r: partArb },
  ({ p, q, r }) => {
    const pairs = orderPairs(p, q, r);
    expect(
      [...new Set(pairs.map(([label]) => label.slice(0, 3)))],
      "the generator reaches every class",
    ).toEqual(ORDER_CLASSES);

    for (const [label, a, b] of pairs) {
      expect(orderReach(label, a, b), `${label} reaches its point: ${a} ${b}`).toBe(true);
    }

    const every = [
      ...pairs.map(([label, a, b]) => [label, a, b] as const),
      ...refAccepted(p).flatMap(([x, a]) =>
        refAccepted(q).map(([y, b]) => [`${x} against ${y}`, a, b] as const),
      ),
    ];

    for (const [label, a, b] of every) {
      const x = refName(a);
      const y = refName(b);
      expect(Ref.Order(x, y), `${label}: ${a} against ${b}`).toBe(sign(byGit(a, b)));
      expect(Ref.Order(y, x), `${label}: ${b} against ${a}`).toBe(sign(byGit(b, a)));
      expect(Ref.Order(x, y) === 0, `${label}: 0 only for the same name`).toBe(a === b);
    }
  },
  RUNS,
);

/** One case of G11: a ref, the refs it is asked about, and what the case must show. */
interface WayCase {
  readonly label: string;
  readonly ref: string;
  readonly among: ReadonlyArray<string>;
  readonly reach: (answer: Option.Option<string>) => boolean;
}

const WAY_CLASSES = ["(e)", "(f)", "(g)", "(h)", "(i)", "(j)"];

/** The cases of G11, by class, from drawn parts. */
const wayCases = (p: string, q: string, r: string, s: string): ReadonlyArray<WayCase> => {
  const folder = `refs/heads/${p}`;
  const ref = `${folder}/${q}`;
  const deep = `${ref}/${r}`;
  const decoys = [`${ref}-${s}`, `${ref}.${s}`];
  const siblings = [`${folder}/s${r}`, `${folder}/s${s}/x`];
  const wide = [`${ref}/${s}ｚ`, `${ref}/${s}\u{1F600}`, `${ref}/${s}\u{1F600}/x`];

  return [
    {
      label: "(e) ref itself, among decoys and siblings",
      ref,
      among: [ref, ...decoys, ...siblings],
      reach: Option.isNone,
    },
    {
      label: "(f) its own folder",
      ref,
      among: [ref, folder, ...decoys, ...siblings],
      reach: (answer) => Option.getOrUndefined(answer) === folder,
    },
    {
      label: "(f) a folder two up",
      ref: deep,
      among: [deep, folder, `${ref}-${s}`, ...siblings],
      reach: (answer) => Option.getOrUndefined(answer) === folder,
    },
    {
      label: "(g) refs below it, one with U+FF5A and one outside the Basic Multilingual Plane",
      ref,
      among: [ref, ...wide, ...decoys, ...siblings],
      reach: (answer) =>
        Option.getOrUndefined(answer) === wide[0] && wide.toSorted(byUnits)[0] !== wide[0],
    },
    {
      label: "(g) a ref several folders below it and none one folder below",
      ref,
      among: [`${ref}/${s}/x/y`, ...decoys, ...siblings],
      reach: (answer) => Option.getOrUndefined(answer) === `${ref}/${s}/x/y`,
    },
    {
      label: "(h) decoys that start with its text and sort before the true one",
      ref,
      among: [`${ref}/x`, ...decoys],
      reach: (answer) =>
        Option.getOrUndefined(answer) === `${ref}/x` &&
        decoys.every((decoy) => byGit(decoy, `${ref}/x`) < 0),
    },
    {
      label: "(i) siblings in its own folder",
      ref,
      among: siblings,
      reach: Option.isNone,
    },
    { label: "(j) nothing", ref, among: [], reach: Option.isNone },
    {
      label: "(j) only decoys and siblings",
      ref,
      among: [...decoys, ...siblings],
      reach: Option.isNone,
    },
  ];
};

// Each order `among` is given in: as drawn, reversed, and largest first by bytes, so the answer is never first by luck.
const orders = (
  among: ReadonlyArray<string>,
  keys: ReadonlyArray<number>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const shuffled = among
    .map((name, index) => [keys[index % keys.length] ?? index, name] as const)
    .toSorted(([x], [y]) => x - y)
    .map(([, name]) => name);

  return [shuffled, shuffled.toReversed(), among.toSorted((a, b) => byGit(b, a))];
};

// Plant: `a.startsWith(b) || b.startsWith(a)` (no `/`): red by (h). Count `ref` itself (`a === b || ...`): red by (e).
// Only refs below `ref`: red by (f). Only one folder down: red by (g). First in `among`'s order, unsorted: red by (g).
// Sort with `<`: red by (g).
it.prop(
  "G11 Ref.inTheWay answers the smallest by bytes of the refs that are a folder of ref or sit in its folder, never ref itself nor a name that only shares its text, none when there is none, whatever order among is in",
  {
    p: partArb,
    q: partArb,
    r: partArb,
    s: partArb,
    keys: Arbitrary.array(intBetween(0, 1_000_000), { minLength: 12, maxLength: 12 }),
  },
  ({ p, q, r, s, keys }) => {
    const cases = wayCases(p, q, r, s);
    expect(
      [...new Set(cases.map(({ label }) => label.slice(0, 3)))],
      "the generator reaches every class",
    ).toEqual(WAY_CLASSES);

    const every: ReadonlyArray<Omit<WayCase, "reach">> = [
      ...cases,
      ...refAccepted(p).map(([label, ref]) => ({
        label: `${label}, among every accepted class`,
        ref,
        among: [...refAccepted(p), ...refAccepted(q), ...refAccepted(`${p}/${q}`)].map(
          ([, name]) => name,
        ),
      })),
    ];

    for (const each of cases) {
      expect(
        each.reach(expectedInTheWay(each.ref, each.among)),
        `${each.label} reaches its point`,
      ).toBe(true);
    }

    for (const { label, ref, among } of every) {
      const expected = expectedInTheWay(ref, among);

      for (const given of orders(among, keys)) {
        expect(
          Option.getOrUndefined(Ref.inTheWay(refName(ref), given.map(refName))),
          `${label}: ${ref} among ${given.join(" ")}`,
        ).toBe(Option.getOrUndefined(expected));
      }
    }
  },
  RUNS,
);
