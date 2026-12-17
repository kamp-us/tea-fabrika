import { runsFor } from "@kampus/vitest";
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { keep, run } from "./mutants.ts";

// Today's CI, serving both versions. Covers mutants.ts, the mutation workflow's step that hands Stryker only the files
// whose changed lines make a mutant (ticket 2696, laws 1 to 7 of .kalfa/quests/stryker-dry-run-PLAN.md; law 8 reads the
// root's Stryker config, so it is mutants.repo.test.ts). The oracle is the real instrumenter inside `keep`; the model is
// "a range holds a line that makes a mutant", since each source holds one statement per line. Files are read through a
// stand-in FileSystem, so no law writes to disk. Plants are in the commit body.

const options = { seed: 2696, numRuns: runsFor({ fast: 60, full: 200 }) };

/** One law: a property over `arbitrary`, each case an Effect run to its end. */
const law = <A, E>(
  name: string,
  arbitrary: fc.Arbitrary<A>,
  check: (input: A) => Effect.Effect<void, E>,
  examples: [A][] = [],
) =>
  it(name, async () => {
    await fc.assert(
      fc.asyncProperty(arbitrary, (input) => Effect.runPromise(check(input))),
      { ...options, examples },
    );
  });

const ROOT = "/memory/root";

/** One source line, and whether the instrumenter has a mutant on it that Stryker will test. */
type Line = { readonly text: string; readonly mutant: boolean };

type Extension = ".ts" | ".tsx" | ".mts" | ".js";

/** A file as the laws draw it: its lines and its changed ranges, counted from 1 as the workflow's awk writes them. */
type Drawn = {
  readonly state: "readable" | "broken" | "missing";
  readonly extension: Extension;
  readonly lines: readonly Line[];
  readonly ranges: readonly (readonly [number, number])[];
};

/** A drawn file with its name, its entries and what the instrumenter should say of it. */
type Named = Drawn & {
  readonly name: string;
  readonly entries: readonly string[];
  readonly verdict: Verdict;
};

type Verdict = "kept" | "dropped" | "unread";

const quiet = (text: string): Line => ({ text, mutant: false });

// (a) Lines that make no mutant.
const plain = fc.constantFrom("// note", "/** doc */", "").map(quiet);

// (b) Type-level and import lines: a real program change with no mutant. Only TypeScript files hold them.
const typed = (i: number) =>
  fc
    .constantFrom(
      `export type T${i} = string;`,
      `export interface I${i} { a: string }`,
      `import type { A${i} } from "./a${i}.ts";`,
      `import { b${i} } from "./b${i}.ts";`,
    )
    .map(quiet);

// (c) Lines that each make at least one mutant.
const mutant = (i: number) =>
  fc
    .constantFrom(
      `export const v${i} = 2 + 3;`,
      `export const s${i} = "x";`,
      `export const b${i} = true;`,
    )
    .map((text): Line => ({ text, mutant: true }));

// (f) A mutant under a disable comment: the instrumenter marks it `Ignored`, so Stryker never tests it.
const disabled = (i: number) =>
  fc
    .constantFrom(`export const d${i} = 2 + 3;`, `export const e${i} = "y";`)
    .map((text) => [quiet("// Stryker disable next-line all"), quiet(text)]);

const block = (i: number, extension: Extension): fc.Arbitrary<Line[]> =>
  fc.oneof(
    plain.map((line) => [line]),
    ...(extension === ".js" ? [] : [typed(i).map((line) => [line])]),
    mutant(i).map((line) => [line]),
    disabled(i),
  );

const extension = fc.constantFrom<Extension>(".ts", ".tsx", ".mts", ".js");

/** Lines of one file: each statement names its own `i`, so no two lines declare the same name. */
const linesOf = (extension: Extension, length: { min: number; max: number }) =>
  fc
    .integer(length)
    .chain((count) => fc.tuple(...Array.from({ length: count }, (_, i) => block(i, extension))))
    .map((blocks) => blocks.flat());

/** The changed lines as git's hunks give them: maximal runs of changed lines, so two ranges never touch. */
const rangesOf = (count: number) =>
  fc
    .array(fc.boolean(), { minLength: count, maxLength: count })
    .filter((changed) => changed.some(Boolean))
    .map((changed) => {
      const ranges: [number, number][] = [];

      changed.forEach((on, index) => {
        const line = index + 1;
        const last = ranges.at(-1);

        if (on && last !== undefined && last[1] === line - 1) {
          last[1] = line;
        } else if (on) {
          ranges.push([line, line]);
        }
      });

      return ranges;
    });

// (a) to (c), (e) and (f): a readable file and its changed ranges. A range's last line, or the line after it, holds a
// mutant line as often as any other line does.
const readable: fc.Arbitrary<Drawn> = extension.chain((ext) =>
  linesOf(ext, { min: 1, max: 6 }).chain((lines) =>
    rangesOf(lines.length).map((ranges) => ({
      state: "readable" as const,
      extension: ext,
      lines,
      ranges,
    })),
  ),
);

// (g) A file that does not parse, and an entry naming a file that is not there.
const unreadable: fc.Arbitrary<Drawn> = fc
  .tuple(
    fc.constantFrom("broken" as const, "missing" as const),
    extension,
    fc.integer({ min: 1, max: 3 }),
  )
  .chain(([state, ext, count]) =>
    rangesOf(count).map((ranges) => ({
      state,
      extension: ext,
      lines: [
        quiet("export const = ;"),
        ...Array.from({ length: count - 1 }, () => quiet("export const ok = 1;")),
      ],
      ranges,
    })),
  );

// (h) Entries that are not `file:from-to`: Stryker reads them as globs, so the step passes them through.
const passthrough = fc.uniqueArray(
  fc.constantFrom("src/**/*.ts", "a.ts:5", "kalfa/**/*.mts", "b.ts:5:4-6:4"),
  {
    maxLength: 2,
  },
);

const holds = (file: Drawn) =>
  file.ranges.some(([from, to]) => file.lines.slice(from - 1, to).some((line) => line.mutant));

const verdictOf = (file: Drawn): Verdict =>
  file.state !== "readable" ? "unread" : holds(file) ? "kept" : "dropped";

const named = (files: readonly Drawn[]): Named[] =>
  files.map((file, i) => {
    const name = `pkg${i}/src/f${i}${file.extension}`;

    return {
      ...file,
      name,
      entries: file.ranges.map(([from, to]) => `${name}:${from}-${to}`),
      verdict: verdictOf(file),
    };
  });

/** What a step is handed: files and pass-through entries, the entries interleaved in a random order (i). */
type World = {
  readonly files: readonly Named[];
  readonly passthrough: readonly string[];
  readonly input: string[];
};

/**
 * A drawn file below a drawn count of lines with no mutant, its ranges moved down to match, so line numbers reach
 * past one digit as real files' do.
 */
const padded = (file: Drawn): fc.Arbitrary<Drawn> =>
  fc.integer({ min: 0, max: 200 }).map((lead) => ({
    ...file,
    lines: [...Array.from({ length: lead }, () => quiet("// lead")), ...file.lines],
    ranges: file.ranges.map(([from, to]) => [from + lead, to + lead] as const),
  }));

const worldOf = (
  files: fc.Arbitrary<Drawn[]>,
  extra: fc.Arbitrary<string[]> = passthrough,
): fc.Arbitrary<World> =>
  fc
    .tuple(files.chain((drawn) => fc.tuple(...drawn.map(padded))).map(named), extra)
    .chain(([drawn, through]) => {
      const all = [...drawn.flatMap((file) => file.entries), ...through];

      return fc
        .shuffledSubarray(all, { minLength: all.length, maxLength: all.length })
        .map((input) => ({ files: drawn, passthrough: through, input }));
    });

// (i) Several files of every class above.
const world = worldOf(
  fc.array(fc.oneof({ weight: 4, arbitrary: readable }, unreadable), { maxLength: 4 }),
);

/** The FileSystem the step reads through: every file of the world but the missing ones, and the files it wrote. */
const standIn = (files: readonly Named[]) => {
  const contents = new Map(
    files
      .filter((file) => file.state !== "missing")
      .map((file) => [`${ROOT}/${file.name}`, file.lines.map((line) => line.text).join("\n")]),
  );
  const written = new Map<string, string>();

  const fs = FileSystem.makeNoop({
    readFileString: (path) => {
      const text = contents.get(path);

      return text === undefined
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method: "readFileString",
              pathOrDescriptor: path,
            }),
          )
        : Effect.succeed(text);
    },
    writeFileString: (path, data) =>
      Effect.sync(() => {
        written.set(path, (written.get(path) ?? "") + data);
      }),
  });

  return { layer: Layer.merge(Path.layer, Layer.succeed(FileSystem.FileSystem, fs)), written };
};

const keepIn = (input: World) =>
  keep(ROOT, input.input).pipe(Effect.provide(standIn(input.files).layer));

/** The input entries in their first order whose verdict is one of these; pass-through entries count as kept. */
const expected = (input: World, verdicts: readonly Verdict[]) => {
  const of = new Map(
    input.files.flatMap((file) => file.entries.map((entry) => [entry, file.verdict] as const)),
  );

  return input.input.filter((entry) => verdicts.includes(of.get(entry) ?? "kept"));
};

law(
  "law 1: an entry is kept exactly when its file has a range holding a mutant line, or is unread, or the entry is not file:from-to",
  world,
  (input) =>
    Effect.gen(function* () {
      const found = yield* keepIn(input);

      expect([...found.kept].sort()).toEqual(expected(input, ["kept", "unread"]).sort());
      expect([...found.dropped].sort()).toEqual(expected(input, ["dropped"]).sort());
    }),
  [
    // pinned: run 46347981319, where a doc comment on line 3 of a widely imported file cost a 13 minute dry run.
    [
      {
        files: named([
          {
            state: "readable",
            extension: ".ts",
            lines: [quiet(""), quiet(""), quiet("/** doc */")],
            ranges: [[3, 3]],
          },
          {
            state: "readable",
            extension: ".ts",
            lines: [quiet("// note"), { text: "export const v1 = 2 + 3;", mutant: true }],
            ranges: [[1, 2]],
          },
        ]),
        passthrough: [],
        input: ["pkg0/src/f0.ts:3-3", "pkg1/src/f1.ts:1-2"],
      },
    ],
  ],
);

/** A line with no mutant: a plain line, or in TypeScript a type or import line too. */
const quietLine = (ext: Extension, i: number) =>
  ext === ".js" ? plain : fc.oneof(plain, typed(i));

// (d) A file of two or three ranges where only the last holds a mutant line; a mutant line in an unchanged gap never
// counts. The other ranges hold only lines with no mutant.
const later: fc.Arbitrary<Drawn> = fc
  .tuple(extension, fc.integer({ min: 2, max: 3 }))
  .chain(([ext, count]) =>
    fc
      .tuple(
        ...Array.from({ length: count }, (_, r) =>
          fc.tuple(
            r === count - 1
              ? fc
                  .tuple(fc.array(plain, { maxLength: 2 }), mutant(r * 10))
                  .map(([rest, line]) => [...rest, line])
              : fc
                  .tuple(
                    quietLine(ext, r * 10),
                    fc.array(quietLine(ext, r * 10 + 2), { maxLength: 1 }),
                  )
                  .map(([line, rest]) => [line, ...rest]),
            fc.oneof(plain, mutant(r * 10 + 1)),
          ),
        ),
      )
      .map((parts) => {
        const lines: Line[] = [];
        const ranges: [number, number][] = [];

        for (const [changed, gap] of parts) {
          ranges.push([lines.length + 1, lines.length + changed.length]);
          lines.push(...changed, gap);
        }

        return { state: "readable" as const, extension: ext, lines, ranges };
      }),
  );

law(
  "law 2: every entry of a kept file is kept, so Stryker sees all its changed lines",
  worldOf(
    fc.tuple(later, fc.array(readable, { maxLength: 2 })).map(([file, rest]) => [file, ...rest]),
  ),
  (input) =>
    Effect.gen(function* () {
      const found = yield* keepIn(input);

      for (const file of input.files.filter((each) => each.verdict === "kept")) {
        expect(found.kept, file.name).toEqual(expect.arrayContaining([...file.entries]));
      }
    }),
);

// (f) A file whose changed lines hold only mutants under a disable comment, beside lines with no mutant.
const ignored: fc.Arbitrary<Drawn> = extension.chain((ext) =>
  fc
    .tuple(fc.array(plain, { maxLength: 2 }), disabled(0), fc.array(plain, { maxLength: 2 }))
    .map(([before, marked, after]) => {
      const lines = [...before, ...marked, ...after];

      return {
        state: "readable" as const,
        extension: ext,
        lines,
        ranges: [[1, lines.length] as const],
      };
    }),
);

law(
  "law 3: a mutant the instrumenter already marks does not count",
  worldOf(
    fc.tuple(ignored, fc.array(readable, { maxLength: 2 })).map(([file, rest]) => [file, ...rest]),
  ),
  (input) =>
    Effect.gen(function* () {
      const found = yield* keepIn(input);
      const [file] = input.files;

      expect(file?.verdict).toBe("dropped");
      expect(found.dropped).toEqual(expect.arrayContaining([...(file?.entries ?? [])]));
      expect(found.kept).not.toEqual(expect.arrayContaining([...(file?.entries ?? [])]));
    }),
);

law(
  "law 4: a file that cannot be read or parsed is kept, with its reason in unread",
  worldOf(
    fc
      .tuple(
        unreadable.map((file) => ({ ...file, state: "broken" as const })),
        unreadable.map((file) => ({ ...file, state: "missing" as const })),
        fc.array(readable, { maxLength: 2 }),
      )
      .map(([broken, missing, rest]) => [broken, missing, ...rest]),
  ),
  (input) =>
    Effect.gen(function* () {
      const found = yield* keepIn(input);
      const unread = input.files.filter((file) => file.verdict === "unread");

      expect(found.unread.map((each) => each.file).sort()).toEqual(
        unread.map((file) => file.name).sort(),
      );

      for (const each of found.unread) {
        expect(each.reason.trim(), each.file).not.toBe("");
      }

      // The reason names its cause: the file system's NotFound for a missing file, the parser's error for a broken one.
      for (const file of unread) {
        const reason = found.unread.find((each) => each.file === file.name)?.reason ?? "";
        expect(reason, file.name).toMatch(
          file.state === "missing" ? /NotFound/ : /Unexpected token/,
        );
      }

      for (const file of unread) {
        expect(found.kept, file.name).toEqual(expect.arrayContaining([...file.entries]));
      }
    }),
);

law(
  "law 5: an entry not in file:from-to form is kept unchanged",
  worldOf(
    fc.array(readable, { maxLength: 3 }),
    fc.uniqueArray(
      fc.constantFrom("src/**/*.ts", "a.ts:5", "kalfa/**/*.mts", "b.ts:5:4-6:4", "c.ts:x-2"),
      {
        minLength: 1,
        maxLength: 3,
      },
    ),
  ),
  (input) =>
    Effect.gen(function* () {
      const found = yield* keepIn(input);

      expect(found.kept).toEqual(expect.arrayContaining([...input.passthrough]));
      expect(found.dropped).not.toEqual(expect.arrayContaining(input.passthrough.slice(0, 1)));
      expect(found.unread.map((each) => each.file)).toEqual(
        input.files.filter((file) => file.verdict === "unread").map((file) => file.name),
      );
    }),
);

law(
  "law 6: kept and dropped together are the input, each entry once, each list in the input's first order; unread names each unread file once, in first-seen order",
  world,
  (input) =>
    Effect.gen(function* () {
      const found = yield* keepIn(input);

      expect(found.kept).toEqual(expected(input, ["kept", "unread"]));
      expect(found.dropped).toEqual(expected(input, ["dropped"]));
      expect([...found.kept, ...found.dropped].sort()).toEqual([...input.input].sort());

      const firstSeen = [...new Set(input.input.map((entry) => entry.replace(/:\d+-\d+$/, "")))];
      const unread = new Set(
        input.files.filter((file) => file.verdict === "unread").map((file) => file.name),
      );
      expect(found.unread.map((each) => each.file)).toEqual(
        firstSeen.filter((file) => unread.has(file)),
      );
    }),
);

// A world with no mutant line, no pass-through entry and no unreadable file, so nothing is kept.
const empty = worldOf(
  fc.array(
    readable.map((file) => ({
      ...file,
      lines: file.lines.map((line) => quiet(line.mutant ? "// was a mutant" : line.text)),
    })),
    { maxLength: 3 },
  ),
  fc.constant([]),
);

law(
  "law 7: run writes mutate=<kept, joined by commas> to the output file, one summary line per dropped and unread file, and the nothing-ran line only when nothing is kept",
  fc.oneof(world, empty),
  (input) =>
    Effect.gen(function* () {
      const { layer, written } = standIn(input.files);
      const output = "/memory/output";
      const summary = "/memory/summary";

      yield* run({ mutate: input.input.join(","), output, summary }, ROOT).pipe(
        Effect.provide(layer),
      );

      const kept = expected(input, ["kept", "unread"]);
      expect(written.get(output)).toBe(`mutate=${kept.join(",")}\n`);

      const lines = (written.get(summary) ?? "").split("\n").filter((line) => line.trim() !== "");
      const told = input.files.filter((file) => file.verdict !== "kept");
      const nothing = kept.length === 0 ? 1 : 0;

      expect(lines).toHaveLength(told.length + nothing);

      for (const file of told) {
        expect(
          lines.filter((line) => line.includes(file.name)),
          file.name,
        ).toHaveLength(1);
      }

      expect(
        lines.filter((line) => !input.files.some((file) => line.includes(file.name))),
      ).toHaveLength(nothing);
    }),
);
