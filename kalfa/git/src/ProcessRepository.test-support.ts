// What two or more of the git-binary adapter's stand-in law files read: the layer on a stand-in spawner, the answers
// git gives while it opens, and git's raw lists and diffs. Each law file holds its own part (ticket 2856).
import { expect } from "@effect/vitest";
import {
  Arbitrary,
  ConfigProvider,
  Context,
  Effect,
  Layer,
  Predicate,
  Result,
  Schema,
} from "effect";
import * as FileSystem from "effect/FileSystem";

import * as CommitId from "./CommitId.ts";
import * as ProcessRepository from "./ProcessRepository.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import type * as Settings from "./Settings.ts";
import { standIn, type Call, type Reply } from "./StandIn.test-support.ts";
import * as Tree from "./Tree.ts";

export const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

export const commitIdFrom = (text: string): CommitId.CommitId =>
  Schema.decodeUnknownSync(CommitId.CommitId)(text);

export const PATH = "repo.git";

// The layer needs a file system for the folder a fetch makes. No law here fetches, so one that does nothing stands in.
export const NO_DISK = FileSystem.layerNoop({});

/** The answers git gives while a layer opens, and the cheap questions before a call; `rest` answers the call itself. */
export const script =
  (known: ReadonlyArray<string>, size: number, rest: (call: Call) => Reply = () => ({ code: 0 })) =>
  (call: Call): Reply => {
    switch (call.verb) {
      case "version":
        return { code: 0, stdout: "git version 2.40.1\n" };
      case "rev-parse":
        return {
          code: 0,
          stdout: call.rest.includes("--is-shallow-repository") ? "false\n" : ".\n",
        };
      case "cat-file":
        return call.rest.includes("--batch-check")
          ? { code: 0, stdout: known.map((id) => `${id} commit ${size}\n`).join("") }
          : rest(call);
      default:
        return rest(call);
    }
  };

export const open = (
  run: (call: Call) => Reply,
  limits: Parameters<typeof settings>[0] = {},
  env: Record<string, string> = { PATH: "/usr/bin:/bin" },
  config: Settings.Settings = settings(limits),
) =>
  Effect.gen(function* () {
    const stand = yield* standIn(run);

    const context = yield* Layer.build(
      ProcessRepository.layer({ path: PATH, settings: config }).pipe(
        Layer.provide(Layer.mergeAll(stand.layer, NO_DISK)),
      ),
    );

    return { repo: Context.get(context, Repository.Repository), stand };
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))));

export const isTimedOut = Schema.is(Repository.TimedOut);

/** The call failed with GitUnavailable, for the reason class given, holding these fields. */
export const unavailable = <E>(
  error: E,
  reason: abstract new (...args: never[]) => object,
  fields: object,
  message: string,
): void => {
  expectFailure(error, Repository.GitUnavailable, { reason: expect.any(reason) }, message);
  expectFailure(error, Repository.GitUnavailable, { reason: fields }, message);
};

export const LABELS = ["plain", "Apple", "Windows"] as const;

export const versionText = (
  label: (typeof LABELS)[number],
  major: number,
  minor: number,
  patch: number,
): string => {
  const numbers = `${major}.${minor}.${patch}`;

  switch (label) {
    case "plain":
      return `git version ${numbers}\n`;
    case "Apple":
      return `git version ${numbers} (Apple Git-145)\n`;
    case "Windows":
      return `git version ${numbers}.windows.1\n`;
  }
};

export const isNewEnough = (major: number, minor: number): boolean =>
  major > 2 || (major === 2 && minor >= 38);

/** What git's merge reads from a repository's own config, written out at git's defaults, so no config steers a merge. */
export const MERGE_PINS = [
  "merge.renames=true",
  "merge.directoryRenames=conflict",
  "merge.renormalize=false",
  "merge.renameLimit=7000",
];

/** The `-c` settings in the start of a command's arguments. */
export const startConfigs = (args: ReadonlyArray<string>): ReadonlyArray<string> =>
  args.flatMap((word, i) => (args[i - 1] === "-c" ? [word] : []));

export const START = [
  "--no-replace-objects",
  `--git-dir=${PATH}`,
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "gc.auto=0",
  "-c",
  "maintenance.auto=false",
  ...MERGE_PINS.flatMap((pin) => ["-c", pin]),
];

export const ZEROS = "0".repeat(40);

type Status = "A" | "D" | "M" | "T";

export interface Entry {
  readonly status: Status;
  readonly path: string;
  readonly mode: { readonly before: string; readonly after: string };
  readonly id: { readonly before: string; readonly after: string };
  /** What `cat-file --batch-check` says of each blob, 0 for a side the file lacks. */
  readonly size: { readonly before: number; readonly after: number };
}

const blobId = (n: number): string => n.toString(16).padStart(40, "d");

/** What the stand-in is made to say for one `patchId` call: the raw list, the blob sizes, the patch and what `patch-id` prints. */
export interface Script {
  readonly from: string;
  readonly to: string;
  readonly entries: ReadonlyArray<Entry>;
  readonly patch: Uint8Array;
  readonly printed: string;
}

export const STATUSES: ReadonlyArray<Status> = ["A", "D", "M", "T"];

const entryFor = (
  status: Status,
  n: number,
  part: string,
  before: number,
  after: number,
): Entry => {
  const gone = { mode: "000000", id: ZEROS };

  switch (status) {
    case "A":
      return {
        status,
        path: `a${part}`,
        mode: { before: gone.mode, after: "100644" },
        id: { before: gone.id, after: blobId(2 * n + 1) },
        size: { before: 0, after },
      };
    case "D":
      return {
        status,
        path: `d${part}`,
        mode: { before: "100644", after: gone.mode },
        id: { before: blobId(2 * n), after: gone.id },
        size: { before, after: 0 },
      };
    case "M":
      return {
        status,
        path: `m${part}`,
        mode: { before: "100644", after: "100755" },
        id: { before: blobId(2 * n), after: blobId(2 * n + 1) },
        size: { before, after },
      };
    case "T":
      return {
        status,
        path: `t${part}`,
        mode: { before: "100644", after: "120000" },
        id: { before: blobId(2 * n), after: blobId(2 * n + 1) },
        size: { before, after },
      };
  }
};

export const GITLINK: Entry = {
  status: "A",
  path: "sub-module",
  mode: { before: "000000", after: "160000" },
  id: { before: ZEROS, after: `${"c".repeat(39)}1` },
  size: { before: 0, after: 0 },
};

// A file made a submodule and a submodule made a file: one `T` entry each, with a file on one side and a submodule on the other.
// The file's bytes count against `limits.diff`, and the submodule's id is never asked about.
export const submodules = (before: number, after: number): ReadonlyArray<Entry> => [
  {
    status: "T",
    path: "file-made-submodule",
    mode: { before: "100644", after: "160000" },
    id: { before: blobId(1001), after: `${"c".repeat(39)}2` },
    size: { before, after: 0 },
  },
  {
    status: "T",
    path: "submodule-made-file",
    mode: { before: "160000", after: "100755" },
    id: { before: `${"c".repeat(39)}3`, after: blobId(1002) },
    size: { before: 0, after },
  },
];

// The sides of an entry that hold a file: the blobs git is asked the size of, and the bytes that count against `limits.diff`.
export const fileSides = (
  entry: Entry,
): ReadonlyArray<{ readonly id: string; readonly size: number }> => [
  ...(entry.mode.before === "000000" || entry.mode.before === "160000"
    ? []
    : [{ id: entry.id.before, size: entry.size.before }]),
  ...(entry.mode.after === "000000" || entry.mode.after === "160000"
    ? []
    : [{ id: entry.id.after, size: entry.size.after }]),
];

export interface Spec {
  readonly from: string;
  readonly parts: ReadonlyArray<string>;
  readonly sizes: ReadonlyArray<number>;
  readonly count: number;
  readonly shift: number;
  readonly patch: Uint8Array;
  readonly printed: string;
}

// One `patchId` call to make: two commits, the raw list git prints for them, which holds files, a submodule added and a file and a
// submodule made each other, and the limits that fit it exactly.
export const scene = ({ from, parts, sizes, count, shift, patch, printed }: Spec) => {
  const first = commitIdFrom(from);
  const second = commitIdFrom(`b${from.slice(1)}`);

  const real = Array.from({ length: count }, (_, i) =>
    entryFor(
      STATUSES[(shift + i) % STATUSES.length] ?? "M",
      i,
      parts[i] ?? "p",
      sizes[2 * i] ?? 1,
      sizes[2 * i + 1] ?? 1,
    ),
  );

  const entries = [...real, GITLINK, ...submodules(sizes[12] ?? 1, sizes[13] ?? 1)];
  const script: Script = {
    from: first,
    to: second,
    entries,
    patch,
    printed: `${printed} ${ZEROS}\n`,
  };
  const sides = entries.flatMap(fileSides);

  return {
    first,
    second,
    real,
    entries,
    script,
    files: entries.length,
    bytes: sides.reduce((total, side) => total + side.size, 0),
    blobs: new Set(sides.map((side) => side.id)),
  };
};

export const CHECK = ["cat-file", "--batch-check"];

// The lines a command was given on stdin, as a set.
export const asked = (call: Call | undefined): ReadonlySet<string> =>
  new Set(
    new TextDecoder()
      .decode(call?.input)
      .split("\n")
      .filter((line) => line !== ""),
  );

export const encoder = new TextEncoder();

export const concat = (...parts: ReadonlyArray<string | Uint8Array>): Uint8Array => {
  const chunks = parts.map((part) => (Predicate.isString(part) ? encoder.encode(part) : part));
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let at = 0;

  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }

  return out;
};

export const treeIdFrom = (text: string): Tree.TreeId =>
  Schema.decodeUnknownSync(Tree.TreeId)(text);

/** The failure of an answer that must be one: an answer is a thrown mistake with the law's words. */
export const answerFailure = <A, E>(answer: Result.Result<A, E>, place: string): E => {
  if (Result.isFailure(answer)) {
    return answer.failure;
  }

  throw new Error(`${place}: the call answered, and it must fail`);
};

export const SHALLOW = ["rev-parse", "--is-shallow-repository"];

export const hexId = (tag: string, n: number): string =>
  `${tag}${n.toString(16)}`.padStart(40, tag);
