// L5 and L8 to L11 of the Records service (ticket 2268, .kalfa/quests/records-service-2268-PLAN.md): which files of a
// kind's folder are its records and in what order, a name no kind has, a folder that is not there, and the spans. Every
// law runs `Records.list` on a repo held in memory (Records.files.test-support.ts). Ticket 3668's L3 and L4, at the end,
// add globs kinds and the walk that skips what the root `.gitignore` names.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Cause, Effect, Exit, Option, Schema, Tracer } from "effect";

import {
  blocks,
  fieldKind,
  HEADING_KIND,
  type KindText,
  kinds,
  pick,
  recordsLayer,
  SETTINGS,
  WORDS,
} from "./Records.files.test-support.ts";
import {
  byCodeUnits,
  DISK_GLOBS,
  distinctPaths,
  drawnFile,
  drawnIgnore,
  globsKind,
  ignoreText,
  placeFile,
  skipped,
} from "./Records.globs.test-support.ts";
import { Records, UnknownKind } from "./Records.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 2268, runs: runsFor({ fast, full }) },
});

const listed = (
  files: Readonly<Record<string, string>>,
  name: string,
  vanish?: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const records = yield* Records;

    return yield* records.list(name);
  }).pipe(Effect.provide(recordsLayer({ files, ...(vanish === undefined ? {} : { vanish }) })));

/** (d) One file under a kind's folder, by its shape: where it sits and whether it is a record. */
const SHAPES = [
  "md at the top",
  "md one down",
  "md two down",
  "md three down",
  "md beside a folder of its name",
  "top README",
  "nested README",
  "dot file",
  "upper-case MD",
  "markdown",
  "md.bak",
  "txt",
  "md in a folder named .md",
  "md in a sibling folder",
] as const;

const fileOf = (
  shape: (typeof SHAPES)[number],
  folder: string,
  a: string,
  b: string,
  c: string,
): ReadonlyArray<{ readonly path: string; readonly record: boolean }> => {
  switch (shape) {
    case "md at the top":
      return [{ path: `${folder}${a}.md`, record: true }];
    case "md one down":
      return [{ path: `${folder}${a}/${b}.md`, record: true }];
    case "md two down":
      return [{ path: `${folder}${a}/${b}/${c}.md`, record: true }];
    case "md three down":
      return [{ path: `${folder}${a}/${b}/${c}/${a}.md`, record: true }];
    // `a-b.md` beside `a/`: code-unit order puts `-` before `/`, a walk by folder does not.
    case "md beside a folder of its name":
      return [
        { path: `${folder}${a}-${b}.md`, record: true },
        { path: `${folder}${a}/${c}.md`, record: true },
      ];
    case "top README":
      return [{ path: `${folder}README.md`, record: false }];
    case "nested README":
      return [{ path: `${folder}${a}/README.md`, record: true }];
    case "dot file":
      return [{ path: `${folder}${a}/.draft.md`, record: true }];
    case "upper-case MD":
      return [{ path: `${folder}${a}.MD`, record: false }];
    case "markdown":
      return [{ path: `${folder}${a}.markdown`, record: false }];
    case "md.bak":
      return [{ path: `${folder}${a}.md.bak`, record: false }];
    case "txt":
      return [{ path: `${folder}${a}.txt`, record: false }];
    case "md in a folder named .md":
      return [{ path: `${folder}${b}.md/${c}.md`, record: true }];
    case "md in a sibling folder":
      return [{ path: `${folder.slice(0, -1)}-old/${a}.md`, record: false }];
  }
};

const files = Arbitrary.array(
  Arbitrary.all({ shape: pick(SHAPES), a: pick(WORDS), b: pick(WORDS), c: pick(WORDS) }),
  {
    minLength: 1,
    maxLength: 12,
  },
);

// Plants: drop a nested `README.md`; keep the top one; leave `dot` out, so `.draft.md` is lost; keep the walk's order.
it.effect.prop(
  "L5: `list` gives exactly the `.md` files under the kind's folder at any depth, dot names too, without the top `README.md` and without any other type or a folder, in code-unit path order, each path the folder plus the path under it",
  { drawn: kinds, chosen: pick([0, 1, 2, 3, 4, 5]), shapes: files },
  ({ drawn, chosen, shapes }) =>
    Effect.gen(function* () {
      const all: ReadonlyArray<KindText> = drawn.length === 0 ? [HEADING_KIND] : drawn;
      const kind = Arr.getUnsafe(all, chosen % all.length);
      const drawnFiles = shapes.flatMap(({ shape, a, b, c }) => fileOf(shape, kind.path, a, b, c));
      // A path that is another drawn path's folder stays a folder: a disk holds no file and folder of one name.
      const kept = drawnFiles.filter(
        ({ path }) => !drawnFiles.some((other) => other.path.startsWith(`${path}/`)),
      );
      const disk: Record<string, string> = { [SETTINGS]: blocks(all) };

      for (const { path } of kept) {
        disk[path] = "# A record\n";
      }

      // Every other kind holds a record of its own, which is never in this kind's list.
      for (const other of all) {
        if (other !== kind) {
          disk[`${other.path}other.md`] = "# Other\n";
        }
      }

      const expected = [
        ...new Set(kept.filter((file) => file.record).map((file) => file.path)),
      ].sort(byCodeUnits);
      const got = yield* listed(disk, kind.name);

      expect(got.map((record) => record.path)).toEqual(expected);
    }),
  check(50, 200),
);

/** (g) A name no kind has, made from the kinds there are. */
const unknownName = (names: ReadonlyArray<string>, how: string, other: string) => {
  const name = names[0] ?? other;

  switch (how) {
    case "another word":
      return other;
    case "capitals":
      return name.toUpperCase();
    case "a letter dropped":
      return name.slice(1);
    case "empty":
      return "";
    default:
      return `${name} `;
  }
};

// Plant: look a kind up by its name in lower case, so `Patterns` lists `patterns`.
it.effect.prop(
  "L8: `list` of a name no kind has fails with UnknownKind carrying the name exactly as asked, as `kind`, and with nothing else",
  {
    drawn: kinds,
    how: pick(["another word", "capitals", "a letter dropped", "empty", "a trailing space"]),
    other: pick([...WORDS, "decisions", "retro"]),
  },
  ({ drawn, how, other }) =>
    Effect.gen(function* () {
      const names = drawn.map((kind) => kind.name);
      const name = unknownName(names, how, other);

      if (names.includes(name)) {
        return;
      }

      const exit = yield* Effect.exit(listed({ [SETTINGS]: blocks(drawn) }, name));

      expect(Exit.isFailure(exit)).toBe(true);

      if (Exit.isFailure(exit)) {
        expect(Cause.hasDies(exit.cause), "no defect").toBe(false);

        const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

        expect(Schema.is(UnknownKind)(error), String(error)).toBe(true);
        expect(Schema.is(UnknownKind)(error) ? error.kind : undefined).toBe(name);
      }
    }),
  check(50, 200),
);

// Plant: read the folder with a call that fails when it is not there, and let the failure through as a defect.
it.effect.prop(
  "L9: `list` of a kind whose folder is not there, or whose folder is a file, succeeds with no records",
  { drawn: kinds, file: pick([true, false]) },
  ({ drawn, file }) =>
    Effect.gen(function* () {
      const all: ReadonlyArray<KindText> = drawn.length === 0 ? [HEADING_KIND] : drawn;

      for (const kind of all) {
        const disk: Record<string, string> = { [SETTINGS]: blocks(all) };

        if (file) {
          disk[kind.path.slice(0, -1)] = "# I am a file\n";
        }

        expect(yield* listed(disk, kind.name), kind.path).toEqual([]);
      }
    }),
  check(20, 100),
);

// Plant: let a `NotFound` on a record's read through as a defect.
it.effect.prop(
  "L10: a record whose file is gone between the walk and the read is left out, and the others are listed",
  {
    names: Arbitrary.array(pick(WORDS), { minLength: 2, maxLength: 6 }),
    gone: pick([0, 1, 2, 3, 4, 5]),
  },
  ({ names, gone }) =>
    Effect.gen(function* () {
      const paths = [...new Set(names)]
        .map((name) => `${HEADING_KIND.path}${name}.md`)
        .sort(byCodeUnits);
      const lost = Arr.getUnsafe(paths, gone % paths.length);
      const disk: Record<string, string> = { [SETTINGS]: blocks([HEADING_KIND]) };

      for (const path of paths) {
        disk[path] = "# A note\n";
      }

      const got = yield* listed(disk, HEADING_KIND.name, [lost]);

      expect(got.map((record) => record.path)).toEqual(paths.filter((path) => path !== lost));
    }),
  check(20, 100),
);

// Plants: make `list` with `Effect.fnUntraced`; run `kinds` once at the layer's start, with its span there.
it.effect(
  "L11 scenario: each run of `kinds` makes one `records.kinds` span and each `list` one `records.list` span with `kalfa.records.kind`, and no Records span holds a file's text, a prompt or a summary",
  () =>
    Effect.gen(function* () {
      const marker = "teaMarker";
      const kind = { ...fieldKind("summary"), prompt: `A ${marker} prompt.` };
      const disk = {
        [SETTINGS]: blocks([kind, HEADING_KIND]),
        [`${kind.path}a.md`]: `---\nsummary: ${marker} summary\n---\n# ${marker}\n`,
        [`${HEADING_KIND.path}b.md`]: `# ${marker} heading\n`,
      };
      const spans: Array<Tracer.NativeSpan> = [];
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);

          spans.push(span);

          return span;
        },
      });

      yield* Effect.gen(function* () {
        const records = yield* Records;

        yield* records.kinds;
        yield* records.kinds;
        yield* records.list(kind.name);
        yield* records.list(HEADING_KIND.name);
        yield* Effect.exit(records.list("absent"));
      }).pipe(Effect.provide(recordsLayer({ files: disk })), Effect.withTracer(tracer));

      const own = spans.filter((span) => span.name.startsWith("records."));

      expect(own.map((span) => span.name)).toEqual([
        "records.kinds",
        "records.kinds",
        "records.list",
        "records.list",
        "records.list",
      ]);
      expect(
        own
          .filter((span) => span.name === "records.list")
          .map((span) => span.attributes.get("kalfa.records.kind")),
      ).toEqual([kind.name, HEADING_KIND.name, "absent"]);

      for (const span of spans) {
        for (const [attribute, value] of span.attributes) {
          expect(
            `${attribute}=${String(value)}`.includes(marker),
            `${span.name}: ${attribute}`,
          ).toBe(false);
        }

        for (const [event, , attributes] of span.events) {
          expect(
            `${event} ${JSON.stringify(attributes)}`.includes(marker),
            `${span.name}: ${event}`,
          ).toBe(false);
        }
      }
    }),
);

// Plant: let Effect's walk skip a folder whose listing is refused, as its `glob` does.
it.effect.prop(
  "L18: a folder inside a kind's folder that cannot be listed makes `list` die, never a shorter list",
  {
    names: Arbitrary.array(pick(WORDS), { minLength: 1, maxLength: 5 }),
    lockedAt: pick([0, 1, 2, 3, 4]),
  },
  ({ names, lockedAt }) =>
    Effect.gen(function* () {
      const folders = [...new Set(names)];
      const locked = `${HEADING_KIND.path}${Arr.getUnsafe(folders, lockedAt % folders.length)}`;
      const disk: Record<string, string> = {
        [SETTINGS]: blocks([HEADING_KIND]),
        [`${HEADING_KIND.path}top.md`]: "# Top\n",
      };

      for (const folder of folders) {
        disk[`${HEADING_KIND.path}${folder}/a.md`] = "# A note\n";
      }

      const exit = yield* Effect.exit(
        Effect.gen(function* () {
          return yield* (yield* Records).list(HEADING_KIND.name);
        }).pipe(Effect.provide(recordsLayer({ files: disk, locked: [locked] }))),
      );

      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), `${locked}: ${String(exit)}`).toBe(
        true,
      );
    }),
  check(20, 100),
);

// Plants (ticket 3668): walk without `PathFilter.restrict`, so ignored folders are listed; leave out the `.git` exclude.
it.effect.prop(
  "L3 property (ticket 3668): `list` of a globs kind gives exactly the files its globs keep, `!` globs too, as paths from the root in code-unit order, none inside `.git/` or a folder the root `.gitignore` names; with no `.gitignore`, only `.git/` is skipped",
  { drawn: Arbitrary.array(drawnFile, { minLength: 1, maxLength: 12 }), ignore: drawnIgnore },
  ({ drawn, ignore }) =>
    Effect.gen(function* () {
      const paths = distinctPaths(drawn.map((file) => placeFile(file)));
      const disk: Record<string, string> = {
        [SETTINGS]: blocks([globsKind("glossary", DISK_GLOBS)]),
      };

      for (const path of paths) {
        disk[path] = "# A record\n";
      }

      if (Option.isSome(ignore)) {
        disk[".gitignore"] = ignoreText(ignore.value);
      }

      const expected = paths
        .filter((path) => !path.endsWith("/drop.md") && path !== "drop.md")
        .filter((path) => !skipped(path, ignore))
        .toSorted(byCodeUnits);
      const got = yield* listed(disk, "glossary");

      expect(got.map((record) => record.path)).toEqual(expected);
    }),
  check(50, 200),
);

// Plant (ticket 3668): restrict only globs kinds, so a folder kind lists records in ignored folders.
it.effect.prop(
  "L4 property (ticket 3668): `list` of a folder kind leaves out a record inside a folder the root `.gitignore` names, and with no `.gitignore` lists every record under its folder",
  { drawn: Arbitrary.array(drawnFile, { minLength: 1, maxLength: 12 }), ignore: drawnIgnore },
  ({ drawn, ignore }) =>
    Effect.gen(function* () {
      // Under the kind's folder only: `.git/` and `.claude/worktrees/` sit at the root, so they are drawn as plain.
      const paths = distinctPaths(
        drawn.map((file) =>
          placeFile(
            {
              ...file,
              under: file.under === ".git" || file.under === "worktree" ? "plain" : file.under,
            },
            HEADING_KIND.path,
          ),
        ),
      ).filter((path) => path !== `${HEADING_KIND.path}README.md`);
      const disk: Record<string, string> = { [SETTINGS]: blocks([HEADING_KIND]) };

      for (const path of paths) {
        disk[path] = "# A record\n";
      }

      if (Option.isSome(ignore)) {
        disk[".gitignore"] = ignoreText(ignore.value);
      }

      const expected = paths.filter((path) => !skipped(path, ignore)).toSorted(byCodeUnits);
      const got = yield* listed(disk, HEADING_KIND.name);

      expect(got.map((record) => record.path)).toEqual(expected);
    }),
  check(50, 200),
);
