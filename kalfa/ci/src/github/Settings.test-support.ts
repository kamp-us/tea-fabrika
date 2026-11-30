// What the settings law reads (B2): a repo file of `[ci.github]` settings, a group started on it in memory, the values the law draws, and the prefixes
// the setting takes and refuses, the plan's classes (c) and (d), which the branch law (B1) also names its branches under.
import { SettingGroup } from "@kalfa/config";
import { Arbitrary, Array as Arr, ConfigProvider, Effect, FileSystem, Layer, Path, Predicate } from "effect";
import { between, JOB_FIRST, pick, text } from "../BuildHost.test-support.ts";
import { type BranchTexture, branchTexture } from "./Branch.test-support.ts";
import * as Settings from "./Settings.ts";

// ---- settings: the plan's classes (c), (d) and the table's defaults

/** The plan's class (c): prefixes the setting takes, the two the plan names and one drawn. */
export const goodPrefixes = (texture: BranchTexture): ReadonlyArray<string> => [
  "kalfa-ci",
  "a/b-c",
  Array.from({ length: texture.parts }, (_, index) => `${Arr.getUnsafe(JOB_FIRST, index * 7)}${texture.part}`).join(
    "/",
  ),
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
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(
      Layer.merge(
        Layer.succeed(FileSystem.FileSystem)(
          FileSystem.makeNoop({
            exists: (path) => Effect.succeed(path === "/work/.demo/demo.toml"),
            readFileString: (path) =>
              path === "/work/.demo/demo.toml" ? Effect.succeed(toml) : Effect.die(`no file at ${path}`),
          }),
        ),
        Path.layer,
      ),
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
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
