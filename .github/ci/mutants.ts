// Today's CI, serving both versions. The mutation workflow's `--mutate` list, less the files whose changed lines make no
// mutant (ticket 2696). Stryker's dry run runs every test that reaches a file in `--mutate`, whatever its ranges hold, so
// a doc comment in a widely imported file cost a 13 minute dry run for 0 mutants. Stryker has no option that skips such
// a file, so this step asks Stryker's own instrumenter, with Stryker's own range rule and its default mutator options,
// and passes on only the files that get a mutant Stryker will test. stryker.config.json sets none of those options
// (law 8, mutants.repo.test.ts).
//
//   MUTATE=<file:from-to,...> node .github/ci/mutants.ts
import { fileURLToPath } from "node:url";

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Instrumenter } from "@stryker-mutator/instrumenter";
import { Config, Effect, FileSystem, Path, type PlatformError, Schema } from "effect";

import { readEnv, stepFiles } from "./step-env.ts";

/** One `--mutate` entry as the workflow writes it: a file and its changed lines, counted from 1. */
type Range = { readonly file: string; readonly from: number; readonly to: number };

/** What the instrumenter said about one file's changed lines. */
type Answer =
  | { readonly _tag: "mutants" } // kept: Stryker has work here
  | { readonly _tag: "none" } // dropped: Stryker would test nothing
  | { readonly _tag: "unread"; readonly reason: string }; // kept: Stryker says why, in its own words

/** The entries in their first order, split by what the instrumenter said of each one's file. */
export type Kept = {
  /** What Stryker gets: the entries of files with a mutant or that could not be read, and every other entry. */
  readonly kept: readonly string[];
  /** The entries of files whose changed lines make no mutant Stryker will test. */
  readonly dropped: readonly string[];
  /** The files that could not be read or parsed, once each in first-seen order, with the first line of why. */
  readonly unread: readonly { readonly file: string; readonly reason: string }[];
};

/** `file:from-to` only, as the workflow's awk writes it. Stryker reads anything else as a glob or a column range. */
const RANGE = /^(?<file>.+):(?<from>\d+)-(?<to>\d+)$/;

const rangeOf = (entry: string): Range | undefined => {
  const groups = RANGE.exec(entry)?.groups;

  return groups?.file === undefined
    ? undefined
    : { file: groups.file, from: Number(groups.from), to: Number(groups.to) };
};

const no = () => false;

const nothing = () => {};

/** The instrumenter logs each file it reads; the summary says what matters, so its log stays quiet. */
const quiet: ConstructorParameters<typeof Instrumenter>[0] = {
  isTraceEnabled: no,
  isDebugEnabled: no,
  isInfoEnabled: no,
  isWarnEnabled: no,
  isErrorEnabled: no,
  isFatalEnabled: no,
  trace: nothing,
  debug: nothing,
  info: nothing,
  warn: nothing,
  error: nothing,
  fatal: nothing,
};

/** Stryker's defaults for `mutator` and `ignorers`, as core passes them: `{ ignorers, ...options.mutator }`. */
const DEFAULTS = { plugins: null, excludedMutations: [], ignorers: [] };

/** The instrumenter threw: most often a file it cannot parse. */
class Uninstrumented extends Schema.TaggedError<
  Uninstrumented,
  { readonly brand: unique symbol }
>()("Uninstrumented", {
  cause: Schema.Unknown,
}) {}

/** The first line of why a file could not be read or parsed, for one summary line. */
const firstLine = (error: PlatformError.PlatformError | Uninstrumented) =>
  (error._tag === "Uninstrumented" && error.cause instanceof Error
    ? error.cause.message
    : error.message
  ).split("\n")[0] ?? "";

/** One instrument call per file, so one bad file cannot hide the answer for the others. */
const answer = Effect.fnUntraced(function* (
  root: string,
  file: string,
  ranges: readonly Range[],
): Effect.fn.Return<Answer, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const name = path.join(root, file);

  return yield* fs.readFileString(name).pipe(
    Effect.flatMap((content) =>
      Effect.tryPromise({
        // The range as core's project-reader builds it from `file:from-to`: lines from 0, the last line whole.
        try: () =>
          new Instrumenter(quiet).instrument(
            [
              {
                name,
                content,
                mutate: ranges.map(({ from, to }) => ({
                  start: { line: from - 1, column: 0 },
                  end: { line: to - 1, column: Number.MAX_SAFE_INTEGER },
                })),
              },
            ],
            DEFAULTS,
          ),
        catch: (cause) => Uninstrumented.make({ cause }),
      }),
    ),
    // A mutant with a status, such as `Ignored` under a `// Stryker disable` comment, is one Stryker never tests.
    Effect.map(({ mutants }): Answer => ({
      _tag: mutants.some((mutant) => mutant.status === undefined) ? "mutants" : "none",
    })),
    Effect.catch((error) => Effect.succeed<Answer>({ _tag: "unread", reason: firstLine(error) })),
  );
});

/**
 * The entries that still need Stryker. A file's ranges are asked together, as Stryker joins them, and every entry of a
 * file with a mutant is kept, since the dry run's cost is per file. An entry not in `file:from-to` form, and a file
 * that cannot be read or parsed, pass through, so Stryker reads them and reports any error itself.
 */
export const keep = Effect.fnUntraced(function* (
  root: string,
  entries: readonly string[],
): Effect.fn.Return<Kept, never, FileSystem.FileSystem | Path.Path> {
  const parsed = entries.map((entry) => ({ entry, range: rangeOf(entry) }));
  const byFile = new Map<string, Range[]>();

  for (const { range } of parsed) {
    if (range !== undefined) {
      byFile.set(range.file, [...(byFile.get(range.file) ?? []), range]);
    }
  }

  const answers = new Map<string, Answer>();

  for (const [file, ranges] of byFile) {
    answers.set(file, yield* answer(root, file, ranges));
  }

  const none = ({ range }: (typeof parsed)[number]) =>
    range !== undefined && answers.get(range.file)?._tag === "none";

  return {
    kept: parsed.filter((each) => !none(each)).map((each) => each.entry),
    dropped: parsed.filter(none).map((each) => each.entry),
    unread: [...answers].flatMap(([file, found]) =>
      found._tag === "unread" ? [{ file, reason: found.reason }] : [],
    ),
  };
});

/** The step: `mutate=<kept>` to the output file, and to the summary a line for each file left out or passed unread. */
export const run = Effect.fnUntraced(function* (
  env: {
    readonly mutate: string;
    readonly output?: string | undefined;
    readonly summary?: string | undefined;
  },
  root: string,
): Effect.fn.Return<void, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const found = yield* keep(
    root,
    env.mutate.split(",").filter((entry) => entry !== ""),
  );

  const dropped = [...new Set(found.dropped.flatMap((entry) => rangeOf(entry)?.file ?? []))];

  const lines = [
    ...dropped.map(
      (file) => `- \`${file}\`: no mutant on its changed lines, so its tests did not run.`,
    ),
    ...found.unread.map(
      ({ file, reason }) => `- \`${file}\`: could not be read here, so Stryker gets it: ${reason}`,
    ),
    ...(found.kept.length === 0 ? ["No changed line makes a mutant, so no mutants ran."] : []),
  ];

  if (env.output !== undefined) {
    yield* fs.writeFileString(env.output, `mutate=${found.kept.join(",")}\n`, { flag: "a" });
  }

  if (env.summary !== undefined && lines.length > 0) {
    yield* fs.writeFileString(env.summary, lines.map((line) => `${line}\n`).join(""), {
      flag: "a",
    });
  }
});

// Under Vitest `import.meta.main` is false, so a test that imports this file never reads its step's variables.
if (import.meta.main) {
  const env = readEnv(Config.all({ mutate: Config.String("MUTATE"), ...stepFiles }));

  NodeRuntime.runMain(
    run(env, fileURLToPath(new URL("../../", import.meta.url))).pipe(
      Effect.provide(NodeServices.layer),
    ),
  );
}
