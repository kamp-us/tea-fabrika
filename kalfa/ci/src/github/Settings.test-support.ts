// What the settings laws read (B2, A14, A15): a repo file of `[ci.github]` settings, a group started on it in memory, the values the laws draw, the
// prefixes the setting takes and refuses, the plan's classes (c) and (d), which the branch law (B1) also names its branches under, and the look-backs of
// ticket 2987: today's rule (`boundedRule`), the edges every run reads (k), the drawn texts that reach the 400-day bound (l) and the texts the duration
// text refuses first (m).
import { Setting, SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
} from "effect";

import { between, DIGITS, JOB_FIRST, pick, text } from "../BuildHost.test-support.ts";
import { type BranchTexture, branchTexture } from "./Branch.test-support.ts";
import * as Settings from "./Settings.ts";

// ---- settings: the plan's classes (c), (d) and the table's defaults

/** The plan's class (c): prefixes the setting takes, the two the plan names and one drawn. */
export const goodPrefixes = (texture: BranchTexture): ReadonlyArray<string> => [
  "kalfa-ci",
  "a/b-c",
  Array.from(
    { length: texture.parts },
    (_, index) => `${Arr.getUnsafe(JOB_FIRST, index * 7)}${texture.part}`,
  ).join("/"),
];

/** The plan's class (d): prefixes the setting refuses, each with what it breaks. */
export const badPrefixes: ReadonlyArray<{ readonly label: string; readonly value: string }> = [
  { label: "empty", value: "" },
  { label: "an empty part", value: "a//b" },
  { label: "a part that starts with a dot", value: ".a" },
  { label: "a part that ends .lock", value: "a.lock" },
  { label: "a colon", value: "a:b" },
  { label: "a trailing slash", value: "-a/" },
];

/** The `[ci.github]` settings as the plain data a file holds. A key left out is left out of the file. */
interface FileSettings {
  readonly workflow?: string;
  readonly "branch-prefix"?: string;
  readonly "page-size"?: number;
  readonly lookback?: string;
}

const quote = (value: string): string => JSON.stringify(value);

/** The text of a repo configuration file that holds these settings under `[ci.github]`. */
export const toToml = (settings: FileSettings): string =>
  [
    "[ci.github]",
    ...Object.entries(settings).map(
      ([key, value]) => `${key} = ${Predicate.isNumber(value) ? String(value) : quote(value)}`,
    ),
    "",
  ].join("\n");

const group = SettingGroup.make("demo", ...Settings.all);

/** A group started on a file held in memory and no environment: the exit of its start, with the values or the one error. */
export const started = (toml: string) =>
  group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({
                exists: (path) => Effect.succeed(path === "/work/.demo/demo.toml"),
                readFileString: (path) =>
                  path === "/work/.demo/demo.toml"
                    ? Effect.succeed(toml)
                    : Effect.die(`no file at ${path}`),
              }),
            ),
            Path.layer,
          ),
        ),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
      ),
    ),
    Effect.exit,
  );

/** What a settings law draws once: a workflow file's name, a page size, a length of time and the prefix pieces. */
export const settingsTexture = Arbitrary.all({
  file: text([...JOB_FIRST, "_", ".", "-"], 1, 30),
  yml: pick([".yml", ".yaml"]),
  pageSize: between(1, 100),
  amount: between(1, 48),
  unit: pick(["minutes", "hours"]),
  branch: branchTexture,
});

// ---- the look-back: the plan's classes (k), (l), (m) and the rule they are read against

const LONGEST = Duration.days(400);

const isDurationText = Schema.is(Setting.DurationText);

const readDuration = Schema.decodeUnknownOption(Schema.DurationFromString);

/** Today's rule for the look-back: config's duration text, and at most 400 days as Effect reads it. */
export const boundedRule = (lookback: string): boolean =>
  isDurationText(lookback) &&
  Option.exists(readDuration(lookback), (length) => Duration.isLessThanOrEqualTo(length, LONGEST));

/** Each unit spelling the duration text takes, singular and plural. */
const SPELLINGS = (
  ["nano", "micro", "milli", "second", "minute", "hour", "day", "week"] as const
).flatMap((unit): ReadonlyArray<Duration.Unit> => [unit, `${unit}s`]);

/** The most whole units of a spelling within 400 days. */
const wholeLimit = (spelling: Duration.Unit): bigint =>
  Duration.toNanosUnsafe(LONGEST) / Duration.toNanosUnsafe(`1 ${spelling}`);

const PLACES = ["", ".0", ".000", ".001", ".1", ".14", ".142", ".143", ".15", ".5", ".999"];

const ZEROS = ["", "0", "00"];

/** The plan's class (k): the edges, the same every run. Each spelling at 1, half its limit, its limit and one either side, with each kind of places and leading zeros. */
export const edgeLookbacks: ReadonlyArray<string> = [
  ...SPELLINGS.flatMap((spelling) => {
    const limit = wholeLimit(spelling);

    return [1n, limit / 2n, limit - 1n, limit, limit + 1n].flatMap((amount) =>
      PLACES.flatMap((places) => ZEROS.map((zeros) => `${zeros}${amount}${places} ${spelling}`)),
    );
  }),
  ...SPELLINGS.flatMap((spelling) => [
    `0.5 ${spelling}`,
    `0.001 ${spelling}`,
    `00.9 ${spelling}`,
    `${wholeLimit(spelling)}\t${spelling}`,
    `${wholeLimit(spelling)}  ${spelling}`,
  ]),
  "999999999999999 nanos",
];

/** The plan's class (l): a drawn text that reaches the bound, an amount from 0 to 1.3 times its unit's limit. */
export const drawnLookback = Arbitrary.all({
  spelling: pick(SPELLINGS),
  scale: between(0, 1300),
  jitter: between(-50, 50),
  places: text(DIGITS, 0, 3),
  zeros: pick(ZEROS),
  space: pick([" ", "\t", "  "]),
}).pipe(
  Arbitrary.map(({ spelling, scale, jitter, places, zeros, space }) => {
    const scaled = (wholeLimit(spelling) * BigInt(scale)) / 1000n + BigInt(jitter);
    const amount = scaled < 0n ? 0n : scaled;

    return `${zeros}${amount}${places === "" ? "" : `.${places}`}${space}${spelling}`;
  }),
);

/** The plan's class (m): refused texts, B2's seven and two more. All but `999999999999999 weeks` and `401 days` are refused by the duration text before the bound reads them. */
export const refusedLookbacks: ReadonlyArray<string> = [
  "six",
  "Infinity",
  "-6 hours",
  "99999999999999999 weeks",
  "999999999999999 weeks",
  "401 days",
  "0 seconds",
  "1.5 nanos",
  "1.0001 days",
];
