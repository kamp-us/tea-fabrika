// Decision 0097's home path rule, in code (oxlint, through plant.ts) and in every other tracked text file
// (tracked-text.ts on a planted git tree). The generators are the plan's (.kalfa/quests/no-leakgrep-PLAN.md): (a) the
// Linux shape, (b) the Mac shape, (c) the Windows shape with each separator and a drawn case of `users`, (d) the
// places, (e) the look-alikes that pass, and (f) an allowed path beside a neighbor one character off.
//
// This file is the one entry on the rule's own allow list, since its laws spell the shapes: /home/a/, /Users/a/.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Array as Arr, Record as Rec, Result, Schema } from "effect";
import * as fc from "fast-check";
import { homePaths } from "./no-home-path.ts";
import { plant } from "./plant.ts";
import { type Place, PLACES, placed, trees } from "./tracked-text.test-support.ts";
import { trackedText } from "./tracked-text.ts";

const CODE = "fabrika(no-home-path)";

const RULE = "fabrika/no-home-path";

const ROOT = join(import.meta.dirname, "..");

const made = trees();

afterAll(made.remove);

const SEPARATORS = ["\\", "\\\\", "/"] as const;

/** One drawn home path: its kind and its parts. A Windows separator is `\`, `\\` or `/`. */
type Shape =
  | { readonly _tag: "linux" | "mac"; readonly name: string }
  | {
      readonly _tag: "windows";
      readonly drive: string;
      readonly separator: (typeof SEPARATORS)[number];
      readonly users: string;
      readonly name: string;
    };

// Source text has no domain Schema: a name is the rule's own name class, drawn whole.
const name = fc.stringMatching(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,7}$/);

/** `users` with each letter's case drawn. */
const users = fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }).map((upper) =>
  Arr.join(
    Arr.map([..."users"], (c, i) => (upper[i] === true ? c.toUpperCase() : c)),
    "",
  ),
);

const windows: fc.Arbitrary<Shape> = fc
  .record({
    drive: fc.stringMatching(/^[A-Za-z]$/),
    separator: fc.constantFrom(...SEPARATORS),
    users,
    name,
  })
  .map((w): Shape => ({ _tag: "windows", ...w }));

const shape: fc.Arbitrary<Shape> = fc.oneof(
  name.map((n): Shape => ({ _tag: "linux", name: n })),
  name.map((n): Shape => ({ _tag: "mac", name: n })),
  windows,
);

/** The path as a place holds it. In a quoted string a lone backslash is written doubled, as JS and JSON need. */
const written = (s: Shape, place: Place): string => {
  switch (s._tag) {
    case "linux":
      return `/home/${s.name}`;
    case "mac":
      return `/Users/${s.name}`;
    default: {
      const sep = place.quoted && s.separator === "\\" ? "\\\\" : s.separator;

      return `${s.drive}:${sep}${s.users}${sep}${s.name}`;
    }
  }
};

const kindOf = (s: Shape): string => (s._tag === "windows" ? `windows ${s.separator}` : s._tag);

/** Places each drawn shape at its place, one shape per place. */
const shapesPlaced = (shapes: ReadonlyArray<Shape>) => {
  const at = new Map(Arr.map(PLACES, (place, i) => [place.name, shapes[i]] as const));

  return placed(
    Arr.map(PLACES, (place) => place.name),
    (placeName, place) => {
      const s = at.get(placeName);

      return s === undefined ? "" : written(s, place);
    },
    () => [0],
  );
};

/** The rule's fires in each planted file, oxlint's for code and tracked-text.ts's for the rest, as `line:column`. */
const fired = async (files: Readonly<Record<string, string>>) => {
  const code = Rec.filter(files, (_, file) => /\.tsx?$/.test(file));
  const text = Rec.filter(files, (_, file) => !/\.tsx?$/.test(file));
  const linted = await plant(code, (f) => `${f.line}:${f.column}`);
  const pass = Result.getOrThrow(trackedText(made.tree({ files: text }), Rec.keys(text)));

  return Rec.map(files, (_, file) =>
    /\.tsx?$/.test(file)
      ? linted(CODE, file)
      : Arr.map(
          Arr.filter(pass.hits, (h) => h.file === file && h.rule === RULE),
          (h) => `${h.line}:${h.column}`,
        ),
  );
};

/** The cases H1 draws, each one holding every place. The mutation box caps a property's count to `MUTATE_RUNS`, so the tally is read only after all of these. */
const H1_RUNS = 12;

describe("H1: each home path shape fires once per place, in code and in text files", () => {
  // Each run puts a drawn shape at every place of (d), so 12 runs hold 240 shape and place pairs, past the plan's 100,
  // in 12 oxlint starts. Plants, each run once in a scratch copy: match only the Linux shape, (b) red; take one
  // backslash only as a Windows separator, (c) red; skip comments, (d) red; read strings by their value, (d) red;
  // no line-start case (a lookbehind that needs a character), (a) red.
  it("property: a drawn shape at every place fires once there, at the shape's line and column", async () => {
    const reached = new Set<string>();
    let drawn = 0;

    await fc.assert(
      fc.asyncProperty(fc.array(shape, { minLength: PLACES.length, maxLength: PLACES.length }), async (shapes) => {
        drawn += 1;

        for (const s of shapes) {
          reached.add(kindOf(s));
        }

        const { files, fires } = shapesPlaced(shapes);

        expect(await fired(files)).toEqual(fires);
      }),
      { seed: 270190, numRuns: H1_RUNS },
    );

    // A capped run draws too few cases to reach every kind, so only a full run reads the tally; both numbers are asserted.
    const cap = Number(process.env.MUTATE_RUNS) || H1_RUNS;

    expect(drawn, "H1 drew its cases").toBe(Math.min(H1_RUNS, cap));
    expect(drawn >= H1_RUNS, "H1's reach is read at full depth only").toBe(cap >= H1_RUNS);

    if (drawn >= H1_RUNS) {
      expect([...reached].toSorted()).toEqual(["linux", "mac", "windows /", "windows \\", "windows \\\\"].toSorted());
    }
  }, 120_000);
});

/** Look-alikes that hold no home path (e): each is written whole at a place. */
const lookAlike: fc.Arbitrary<string> = fc.oneof(
  // The bare prefixes, with nothing of the name class after them.
  fc.constantFrom("/home/", "/Users/", "C:\\Users\\", "c:/users/", "/home/ ", "/Users/'"),
  // A stand-in for the name.
  fc.constantFrom("/home/<name>/", "/Users/<name>/", "C:\\Users\\<name>\\", "D:/users/<you>/"),
  // A shell variable for the name, as a script writes it (built here so no plain string holds a template mark).
  fc
    .tuple(fc.constantFrom("/home/", "/Users/", "C:\\Users\\"), fc.constantFrom("user", "USER"))
    .map(([prefix, v]) => `${prefix}${"$"}{${v}}/`),
  // GitHub's API route, lowercase, with a real-looking name after it.
  name.map((n) => `https://api.github.com/users/${n}`),
  // A host name, or `~`, before a home-like path.
  fc
    .tuple(fc.constantFrom("example.com", "github.com", "box-1", "a.b"), fc.constantFrom("/home/", "/Users/"), name)
    .map(([host, prefix, n]) => `${host}${prefix}${n}`),
  fc.tuple(fc.constantFrom("~/home/", "~/Users/"), name).map(([prefix, n]) => `${prefix}${n}`),
  // The Linux and Mac shapes in any case but their own.
  fc
    .tuple(fc.constantFrom("home", "Users"), fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }), name)
    .map(([word, flips, n]) => {
      const cased = Arr.join(
        Arr.map([...word], (c, i) =>
          flips[i] === true ? (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()) : c,
        ),
        "",
      );

      return `/${cased === word ? word.toUpperCase() : cased}/${n}`;
    }),
);

describe("H2: every look-alike passes; the Unix shapes keep their case, the Windows shape takes any", () => {
  // The matcher is the rule's and the pass's own, so this law reads it on the planted files' whole text, every place
  // at once, 100 runs. Plants, each run once: drop the name class (any character after the prefix), (e) red; read
  // the Unix shapes case-insensitively, (e) red; read `users` in one case only, (c) red.
  it("property: look-alikes at every place give no hit, and a drawn-case Windows path at every place gives one each", () => {
    fc.assert(
      fc.property(
        fc.array(lookAlike, { minLength: PLACES.length, maxLength: PLACES.length }),
        fc.array(windows, { minLength: PLACES.length, maxLength: PLACES.length }),
        (alikes, drawnWindows) => {
          const quiet = placed(
            alikes,
            (hit) => hit,
            () => [],
          );

          for (const [file, text] of Rec.toEntries(quiet.files)) {
            expect(homePaths(text), `${file}:\n${text}`).toEqual([]);
          }

          const loud = shapesPlaced(drawnWindows);

          for (const [file, text] of Rec.toEntries(loud.files)) {
            expect(
              Arr.map(homePaths(text), (p) => `${p.line}:${p.column}`),
              file,
            ).toEqual(loud.fires[file]);
          }
        },
      ),
      { seed: 270191, numRuns: 100 },
    );
  });
});

const Report = Schema.fromJsonString(
  Schema.Struct({
    number_of_files: Schema.Finite,
    diagnostics: Schema.Array(Schema.Struct({ code: Schema.optional(Schema.String), filename: Schema.String })),
  }),
);

/**
 * Lints files at paths inside `oxlint-plugins/` with the repo's own config. plant.ts links that folder into its
 * temp tree, so a file planted there would land in the repo itself; here the config names the plugins by their
 * full path instead, and the temp tree's folder is its own.
 */
const lintInPlugins = (files: Readonly<Record<string, string>>) => {
  const at = mkdtempSync(join(tmpdir(), "home-path-"));

  const config = readFileSync(join(ROOT, ".oxlintrc.json"), "utf8")
    .replace('"./oxlint-plugins/', JSON.stringify(`${ROOT}/oxlint-plugins/`).slice(0, -1))
    .replaceAll('"./vendor/', JSON.stringify(`${ROOT}/vendor/`).slice(0, -1));

  writeFileSync(join(at, ".oxlintrc.json"), config);

  for (const [file, body] of Rec.toEntries(files)) {
    mkdirSync(dirname(join(at, file)), { recursive: true });
    writeFileSync(join(at, file), body);
  }

  const ran = spawnSync(
    join(ROOT, "node_modules", ".bin", "oxlint"),
    [
      `--config=${join(at, ".oxlintrc.json")}`,
      "--disable-nested-config",
      "--no-ignore",
      "--format=json",
      ...Rec.keys(files),
    ],
    { cwd: at, encoding: "utf8" },
  );

  rmSync(at, { recursive: true, force: true });

  const report = Schema.decodeUnknownSync(Report)(ran.stdout);

  expect(report.number_of_files, ran.stderr).toBe(Rec.size(files));

  return (code: string, file: string) =>
    Arr.filter(report.diagnostics, (d) => d.code === code && d.filename === file).length;
};

describe("H3: an allowed file is silent for its own rule only, and its neighbor fires", () => {
  // scenario: the config's one home path entry is this file, so a planted twin of it at that path, a neighbor one
  // character off and both rules are the inputs. Plants, each run once: match the allow entry as a prefix (the
  // neighbor goes silent), (f) red; apply one allow list to both rules (the em dash in the allowed file goes
  // silent), (f) red.
  it("scenario: the allowed path keeps its em dash fire, and the neighbor path keeps both", () => {
    const body = `// /home/a/work and a ${String.fromCodePoint(0x2014)} dash\nexport const x = 1;\n`;
    const allowed = "oxlint-plugins/no-home-path.test.ts";
    const neighbor = "oxlint-plugins/no-home-path.test.tsx";
    const fires = lintInPlugins({ [allowed]: body, [neighbor]: body });

    expect({
      allowed: { home: fires(CODE, allowed), dash: fires("fabrika(no-em-dash)", allowed) },
      neighbor: { home: fires(CODE, neighbor), dash: fires("fabrika(no-em-dash)", neighbor) },
    }).toEqual({ allowed: { home: 0, dash: 1 }, neighbor: { home: 1, dash: 1 } });
  });
});
