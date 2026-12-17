// The git-binary adapter's laws on a stand-in spawner, for diffs (P14, P14b, P14c, P16): the commands of a patch id
// and of a diff, a blob git cannot size and what a patch-id line means.
// The adapter's stand-in laws run in six files by part, so each runs in its own worker (ticket 2856).
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";

import * as Diff from "./Diff.ts";
import { commitIdArb, ModelDiff, partArb } from "./History.test-support.ts";
import { byBytes } from "./internal/object.ts";
import {
  int,
  open,
  unavailable,
  START,
  ZEROS,
  Entry,
  Script,
  STATUSES,
  GITLINK,
  submodules,
  fileSides,
  Spec,
  scene,
  CHECK,
  asked,
  concat,
} from "./ProcessRepository.test-support.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import { type Call, type Reply } from "./StandIn.test-support.ts";

// git's raw list, as `diff-tree -r -z --no-renames` prints it: `:<mode> <mode> <id> <id> <status>`, a NUL, the path, a NUL.
const rawList = (entries: ReadonlyArray<Entry>): string =>
  entries
    .map(
      (e) =>
        `:${e.mode.before} ${e.mode.after} ${e.id.before} ${e.id.after} ${e.status}\0${e.path}\0`,
    )
    .join("");

// The sizes of the blobs git is asked about, and the commits it is asked about, as `cat-file --batch-check` answers.
const checking = (script: Script, call: Call): Reply => {
  const sizes = new Map(
    script.entries.flatMap((e) => [
      [e.id.before, e.size.before] as const,
      [e.id.after, e.size.after] as const,
    ]),
  );

  const asked = new TextDecoder()
    .decode(call.input)
    .split("\n")
    .filter((line) => line !== "");

  return {
    code: 0,
    stdout: asked
      .map((id) => (sizes.has(id) ? `${id} blob ${sizes.get(id)}\n` : `${id} commit 200\n`))
      .join(""),
  };
};

const patchScript =
  (script: Script, rest: (call: Call) => Reply | undefined = () => undefined) =>
  (call: Call): Reply => {
    const mine = rest(call);

    if (mine !== undefined) {
      return mine;
    }

    switch (call.verb) {
      case "version":
        return { code: 0, stdout: "git version 2.40.1\n" };
      case "rev-parse":
        return { code: 0, stdout: ".\n" };
      case "cat-file":
        return checking(script, call);
      case "diff-tree":
        return call.rest.includes("-z")
          ? { code: 0, stdout: rawList(script.entries) }
          : { code: 0, stdout: script.patch };
      case "patch-id":
        return { code: 0, stdout: script.printed };
      default:
        return { code: 0 };
    }
  };

const SPEC = {
  from: commitIdArb,
  parts: Arbitrary.array(partArb, { minLength: 8, maxLength: 8 }),
  sizes: Arbitrary.array(int(1, 40), { minLength: 16, maxLength: 16 }),
  count: int(4, 6),
  shift: int(0, 3),
  patch: Arbitrary.array(int(0, 255), { minLength: 1, maxLength: 60 }).pipe(
    Arbitrary.map((octets) => Uint8Array.from(octets)),
  ),
  printed: commitIdArb,
};

const OPENING = [["version"], ["rev-parse", "--absolute-git-dir"]];

const commandsSeen = (calls: ReadonlyArray<Call>): ReadonlyArray<ReadonlyArray<string>> =>
  calls.map((seen) => seen.args);

// Plant: read empty `patch-id` output as none, red; add `--stable`, red; run `diff-tree -p` before the size check, red; pipe
// `diff-tree` into `patch-id`: the stand-in sees one piped command, red; ask `cat-file` the size of a gitlink's id, (j) red;
// ignore the exit code of `diff-tree -r -z` or of `diff-tree -p`, so a failure answers none, red; count `>=` for `>` on `files`,
// red; delete the files check or the size check, (h) red; run the later commands after an empty raw list, red; delete the check
// that both commits are known, (i) red.
it.effect.prop(
  "P14 a patch id's commands: known, the raw list, the sizes, the patch and `patch-id --verbatim`, in that order, with the limits checked before the content is read",
  SPEC,
  (spec) =>
    Effect.gen(function* () {
      const { first, second, real, script, files, bytes, blobs } = scene(spec);
      const { patch, printed } = spec;
      expect(
        real.map((e) => e.status),
        "every status of the raw list is read",
      ).toEqual(expect.arrayContaining([...STATUSES]));

      const RAW = ["diff-tree", "-r", "-z", "--no-renames", first, second];

      // The two pins before the command: no file passes the content limit, and no attributes file marks a file binary.
      const PATCH = [
        "-c",
        `core.bigFileThreshold=${bytes + 1}`,
        "-c",
        "core.attributesFile=/dev/null",
        "diff-tree",
        "-r",
        "-p",
        "-U0",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "--full-index",
        first,
        second,
      ];

      const PATCH_ID = ["patch-id", "--verbatim"];

      const ask = (
        limits: Parameters<typeof settings>[0],
        rest?: (call: Call) => Reply | undefined,
      ) =>
        Effect.gen(function* () {
          const { repo, stand } = yield* open(patchScript(script, rest), limits);

          return {
            result: yield* Effect.result(repo.patchId(first, second)),
            seen: yield* stand.calls,
          };
        });

      // Exactly at both limits: every command, in order, and the patch reaches `patch-id` byte for byte.
      const whole = yield* ask({ files, diff: bytes });
      expect(Result.isSuccess(whole.result), "at both limits it answers").toBe(true);

      if (Result.isSuccess(whole.result)) {
        expect(whole.result.success, "what patch-id printed").toEqual(Option.some(printed));
      }

      expect(commandsSeen(whole.seen), "every command, in order").toEqual(
        [...OPENING, CHECK, RAW, CHECK, PATCH, PATCH_ID].map((rest) => [...START, ...rest]),
      );
      expect(
        whole.seen.some((seen) => seen.piped),
        "no command is a pipe",
      ).toBe(false);
      const [known, , sizesCall, , idCall] = whole.seen.slice(2);

      expect(asked(known), "known is asked about both commits").toEqual(new Set([first, second]));
      expect(idCall?.input, "the patch reaches patch-id byte for byte").toEqual(patch);
      expect(
        asked(sizesCall),
        "the sizes are asked of each blob of the raw list, and of no submodule",
      ).toEqual(blobs);

      // One entry more than `files`: TooMany, and no size is asked.
      const crowded = yield* ask({ files: files - 1, diff: bytes });
      expect(Result.isFailure(crowded.result), "one file too many fails").toBe(true);

      if (Result.isFailure(crowded.result)) {
        expectFailure(
          crowded.result.failure,
          Repository.TooMany,
          { limit: "files", most: files - 1 },
          "the files limit",
        );
      }

      expect(
        commandsSeen(crowded.seen),
        "no size is asked before the files limit is checked",
      ).toEqual([...OPENING, CHECK, RAW].map((rest) => [...START, ...rest]));

      // One byte more than `diff`: DiffTooLarge, and no patch is printed.
      const heavy = yield* ask({ files, diff: bytes - 1 });
      expect(Result.isFailure(heavy.result), "one byte too many fails").toBe(true);

      if (Result.isFailure(heavy.result)) {
        expectFailure(
          heavy.result.failure,
          Repository.DiffTooLarge,
          { most: bytes - 1 },
          "the diff limit",
        );
      }

      expect(
        commandsSeen(heavy.seen),
        "no patch is printed before the size limit is checked",
      ).toEqual([...OPENING, CHECK, RAW, CHECK].map((rest) => [...START, ...rest]));

      // Nothing changed: the raw list is empty, the answer is none, and no later command runs.
      const quiet = yield* Effect.gen(function* () {
        const { repo, stand } = yield* open(patchScript({ ...script, entries: [] }), {
          files,
          diff: bytes,
        });

        return {
          result: yield* Effect.result(repo.patchId(first, second)),
          seen: yield* stand.calls,
        };
      });

      expect(Result.isSuccess(quiet.result), "an empty raw list answers").toBe(true);

      if (Result.isSuccess(quiet.result)) {
        expect(Option.isNone(quiet.result.success), "an empty raw list is none").toBe(true);
      }

      expect(commandsSeen(quiet.seen), "nothing runs after an empty raw list").toEqual(
        [...OPENING, CHECK, RAW].map((rest) => [...START, ...rest]),
      );

      // A raw list of submodules only holds no blob: git is asked no size, and the patch goes on to `patch-id`.
      const linked = yield* Effect.gen(function* () {
        const { repo, stand } = yield* open(patchScript({ ...script, entries: [GITLINK] }), {
          files,
          diff: bytes,
        });

        return {
          result: yield* Effect.result(repo.patchId(first, second)),
          seen: yield* stand.calls,
        };
      });

      expect(Result.isSuccess(linked.result), "a list of submodules answers").toBe(true);
      expect(commandsSeen(linked.seen), "no size is asked of a list with no blob").toEqual(
        [...OPENING, CHECK, RAW, PATCH, PATCH_ID].map((rest) => [...START, ...rest]),
      );

      // A raw list with entries and a `patch-id` that prints nothing is no answer, never none.
      const silent = yield* ask({ files, diff: bytes }, (call) =>
        call.verb === "patch-id" ? { code: 0, stdout: "" } : undefined,
      );

      expect(Result.isFailure(silent.result), "an id that is missing after changes fails").toBe(
        true,
      );

      if (Result.isFailure(silent.result)) {
        unavailable(silent.result.failure, Repository.Unreadable, {}, "patch-id printed nothing");
      }

      // A command that fails is never no change: its exit code ends the call.
      const fails: ReadonlyArray<readonly [string, (call: Call) => boolean]> = [
        ["the raw list", (call) => call.verb === "diff-tree" && call.rest.includes("-z")],
        ["the patch", (call) => call.verb === "diff-tree" && call.rest.includes("-p")],
        ["patch-id", (call) => call.verb === "patch-id"],
      ];

      for (const [label, is] of fails) {
        const failing = yield* ask({ files, diff: bytes }, (call) =>
          is(call) ? { code: 128, stderr: "fatal" } : undefined,
        );

        expect(Result.isFailure(failing.result), `${label} that exits 128 fails the call`).toBe(
          true,
        );

        if (Result.isFailure(failing.result)) {
          unavailable(
            failing.result.failure,
            Repository.Exited,
            { code: 128 },
            `${label} exits 128`,
          );
        }
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// A call to `patchId` on the stand-in, with the limits and the answers that the scene's script is told to change.
const patching = (
  made: ReturnType<typeof scene>,
  limits: Parameters<typeof settings>[0],
  rest?: (call: Call) => Reply | undefined,
) =>
  Effect.gen(function* () {
    const { repo, stand } = yield* open(patchScript(made.script, rest), limits);

    return {
      result: yield* Effect.result(repo.patchId(made.first, made.second)),
      seen: yield* stand.calls,
    };
  });

// Plant: delete the check that each blob of the raw list is a blob git found (a missing one counts as 0 bytes); accept any type
// of object as a blob.
it.effect.prop(
  "P14b a blob git cannot size: a blob it does not find, or finds as another object, fails the call and no patch is printed",
  SPEC,
  (spec) =>
    Effect.gen(function* () {
      const made = scene(spec);

      const sizing = (call: Call): boolean =>
        call.verb === "cat-file" && [...made.blobs].some((id) => asked(call).has(id));

      for (const found of ["missing", "tree", "tag"] as const) {
        // The first blob asked is the one git cannot size as a blob; every other is a small blob. The limits leave room.
        const answer = (call: Call): Reply | undefined =>
          sizing(call)
            ? {
                code: 0,
                stdout: [...asked(call)]
                  .map((id, i) =>
                    i === 0
                      ? `${id} ${found}${found === "missing" ? "" : " 1"}\n`
                      : `${id} blob 1\n`,
                  )
                  .join(""),
              }
            : undefined;

        const { result, seen } = yield* patching(
          made,
          { files: made.files, diff: made.bytes + 1000 },
          answer,
        );
        expect(Result.isFailure(result), `a blob that is ${found} fails the call`).toBe(true);

        if (Result.isFailure(result)) {
          unavailable(result.failure, Repository.Unreadable, {}, `a blob that is ${found}`);
        }

        expect(
          seen.some((each) => each.verb === "diff-tree" && each.rest.includes("-p")),
          `a blob that is ${found}: no patch is printed`,
        ).toBe(false);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// Plant: accept a `patch-id` line with no commit id after the patch id, or with more than one; accept a text that is no patch id.
it.effect.prop(
  "P14c a patch-id line: a patch id, a space and one commit id is read; any other line is no answer",
  SPEC,
  (spec) =>
    Effect.gen(function* () {
      const made = scene(spec);
      const limits = { files: made.files, diff: made.bytes };
      const id = spec.printed;

      const good = yield* patching(made, limits);
      expect(Result.isSuccess(good.result), "a patch id and a commit id are read").toBe(true);

      const lines: ReadonlyArray<readonly [string, string]> = [
        ["a patch id alone", `${id}\n`],
        ["a patch id and two more words", `${id} ${ZEROS} ${ZEROS}\n`],
        ["a patch id and an empty word", `${id}  ${ZEROS}\n`],
        ["a text that is no patch id", `z${id.slice(1)} ${ZEROS}\n`],
        ["a space and nothing before it", ` ${ZEROS}\n`],
      ];

      for (const [label, printed] of lines) {
        const { result } = yield* patching(made, limits, (call) =>
          call.verb === "patch-id" ? { code: 0, stdout: printed } : undefined,
        );

        expect(Result.isFailure(result), `${label} is no answer`).toBe(true);

        if (Result.isFailure(result)) {
          unavailable(result.failure, Repository.Unreadable, {}, label);
        }
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// Built when it is called, so this file loads before the product names exist.
const encodeDiff = (files: Diff.Diff) => Schema.encodeSync(Schema.Array(Diff.FileChange))(files);

/** The line an entry's section holds, as bytes: text, or the one byte that is no UTF-8 for the entries a law marks. */
type Lines = (index: number) => Uint8Array | string;

// One entry's sections of `diff-tree -p -U0`, as git prints them: a new file, a deleted file, a changed file that is binary (a
// mode change and `Binary files`), and a type change, which is a deleted section and a new one with no newline on its last line.
const sectionText = (entry: Entry, index: number, line: Lines): Uint8Array => {
  const { path } = entry;
  const head = `diff --git a/${path} b/${path}\n`;

  switch (entry.status) {
    case "A":
      return concat(
        head,
        `new file mode ${entry.mode.after}\nindex ${ZEROS}..${entry.id.after}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+`,
        line(index),
        "\n",
      );
    case "D":
      return concat(
        head,
        `deleted file mode ${entry.mode.before}\nindex ${entry.id.before}..${ZEROS}\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-`,
        line(index),
        "\n",
      );
    case "M":
      return concat(
        head,
        `old mode ${entry.mode.before}\nnew mode ${entry.mode.after}\nindex ${entry.id.before}..${entry.id.after}\nBinary files a/${path} and b/${path} differ\n`,
      );
    case "T":
      return concat(
        head,
        `deleted file mode ${entry.mode.before}\nindex ${entry.id.before}..${ZEROS}\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-`,
        line(index),
        "\n",
        head,
        `new file mode ${entry.mode.after}\nindex ${ZEROS}..${entry.id.after}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+target\n\\ No newline at end of file\n`,
      );
  }
};

const patchText = (entries: ReadonlyArray<Entry>, line: Lines): Uint8Array =>
  concat(...entries.map((entry, index) => sectionText(entry, index, line)));

/** What `diff` must answer for the entries of a scene, as plain data. */
const expectedFiles = (entries: ReadonlyArray<Entry>) =>
  entries.map((entry, index) => {
    const before = { mode: entry.mode.before, blob: entry.id.before };
    const after = { mode: entry.mode.after, blob: entry.id.after };
    const removed = ModelDiff.Removed.make({ at: 1, text: `line${index}\n` });
    const added = ModelDiff.Added.make({ at: 1, text: `line${index}\n` });

    if (entry.status === "A") {
      return ModelDiff.New.make({
        path: entry.path,
        after,
        content: ModelDiff.Text.make({ lines: [added] }),
      });
    }

    if (entry.status === "D") {
      return ModelDiff.Deleted.make({
        path: entry.path,
        before,
        content: ModelDiff.Text.make({ lines: [removed] }),
      });
    }

    // A changed file is binary in the scene, and a type change holds the old line and a link with no newline.
    const content =
      entry.status === "M"
        ? ModelDiff.Binary.make({})
        : ModelDiff.Text.make({
            lines: [removed, ModelDiff.Added.make({ at: 1, text: "target" })],
          });

    return ModelDiff.Modified.make({ path: entry.path, before, after, content });
  });

const lineText: Lines = (index) => `line${index}`;

// The scene of P14 without its submodules: the files the raw list names, in path order as git prints them, one of each status.
const diffScene = (spec: Spec) => {
  const made = scene(spec);

  const real = [...made.real]
    .map((entry, i) => ({ ...entry, path: `${entry.path}-${i}` }))
    .sort((a, b) => byBytes(a.path, b.path));

  const sides = real.flatMap(fileSides);

  return {
    ...made,
    real,
    files: real.length,
    bytes: sides.reduce((total, side) => total + side.size, 0),
    blobs: new Set(sides.map((side) => side.id)),
  };
};

// Plant: run `patch-id` after the patch, red; run `diff-tree -p` before the size check, red; delete the submodule check, or check it after
// the size, (j) red; delete the size check, or count `>=` for `>` on it, (h) red; run the later commands after an empty raw list, red;
// ignore the exit code of the patch, red; delete the check that both commits are known, (i) red; answer a gitlink as a file, (j) red;
// in the reader: delete the section count check, decode a line with replacement, (e) red, or name the last file and not the first, red.
it.effect.prop(
  "P16 a diff's commands: known, the raw list, a files limit, a submodule, the sizes, a size limit, the patch and its lines, in that order and each before the next command; an empty raw list is [] and nothing runs after it",
  SPEC,
  (spec) =>
    Effect.gen(function* () {
      const { first, second, real, script: made, files, bytes, blobs } = diffScene(spec);
      expect(real.map((e) => e.status).sort(), "every status of the raw list is read").toEqual(
        expect.arrayContaining([...STATUSES]),
      );

      const withPatch = (entries: ReadonlyArray<Entry>, patch: Uint8Array) => ({
        ...made,
        entries,
        patch,
      });
      const good = withPatch(real, patchText(real, lineText));

      const RAW = ["diff-tree", "-r", "-z", "--no-renames", first, second];

      // The two pins before the command: no file passes the content limit, and no attributes file marks a file binary.
      const PATCH = [
        "-c",
        `core.bigFileThreshold=${bytes + 1}`,
        "-c",
        "core.attributesFile=/dev/null",
        "diff-tree",
        "-r",
        "-p",
        "-U0",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "--full-index",
        first,
        second,
      ];

      const ask = (
        scripted: Script,
        limits: Parameters<typeof settings>[0],
        rest?: (call: Call) => Reply | undefined,
      ) =>
        Effect.gen(function* () {
          const { repo, stand } = yield* open(patchScript(scripted, rest), limits);

          return {
            result: yield* Effect.result(repo.diff(first, second)),
            seen: yield* stand.calls,
          };
        });

      const ran = (...commands: ReadonlyArray<ReadonlyArray<string>>) =>
        [...OPENING, ...commands].map((rest) => [...START, ...rest]);

      // Exactly at both limits: every command in order, no `patch-id`, and the answer is what the raw list and the patch say.
      const whole = yield* ask(good, { files, diff: bytes });
      expect(Result.isSuccess(whole.result), "at both limits it answers").toBe(true);

      if (Result.isSuccess(whole.result)) {
        expect(
          encodeDiff(whole.result.success),
          "the raw list's entries and the patch's lines",
        ).toEqual(expectedFiles(real));
      }

      expect(commandsSeen(whole.seen), "every command, in order").toEqual(
        ran(CHECK, RAW, CHECK, PATCH),
      );
      expect(
        whole.seen.some((seen) => seen.piped),
        "no command is a pipe",
      ).toBe(false);
      expect(asked(whole.seen[4]), "the sizes are asked of each blob of the raw list").toEqual(
        blobs,
      );

      // One entry more than `files`: TooMany, and nothing after the raw list runs.
      const crowded = yield* ask(good, { files: files - 1, diff: bytes });
      expect(Result.isFailure(crowded.result), "one file too many fails").toBe(true);

      if (Result.isFailure(crowded.result)) {
        expectFailure(
          crowded.result.failure,
          Repository.TooMany,
          { limit: "files", most: files - 1 },
          "the files limit",
        );
      }

      expect(commandsSeen(crowded.seen), "no size is asked before the files limit").toEqual(
        ran(CHECK, RAW),
      );

      // A submodule in the raw list: NotAFile naming its path, before any size is asked, and after the files limit.
      const gitlinks: ReadonlyArray<readonly [string, Entry]> = [
        ["a submodule added", GITLINK],
        ...submodules(1, 1).map((entry): readonly [string, Entry] => [`${entry.path}`, entry]),
      ];

      for (const [label, gitlink] of gitlinks) {
        const entries = [...real, gitlink];
        const scripted = withPatch(entries, patchText(real, lineText));

        const named = yield* ask(scripted, { files: entries.length, diff: 1 });
        expect(Result.isFailure(named.result), `${label} fails`).toBe(true);

        if (Result.isFailure(named.result)) {
          expectFailure(
            named.result.failure,
            Repository.NotAFile,
            { path: gitlink.path, holds: "submodule" },
            `${label} is named, before the size limit`,
          );
        }

        expect(
          commandsSeen(named.seen),
          `${label}: no size is asked and no patch is printed`,
        ).toEqual(ran(CHECK, RAW));

        const crowdedToo = yield* ask(scripted, { files: entries.length - 1, diff: 1 });
        expect(Result.isFailure(crowdedToo.result), `${label}: over the files limit it fails`).toBe(
          true,
        );

        if (Result.isFailure(crowdedToo.result)) {
          expectFailure(
            crowdedToo.result.failure,
            Repository.TooMany,
            { limit: "files", most: entries.length - 1 },
            `${label}: the files limit comes first`,
          );
        }
      }

      // Two submodules in one raw list: the first in the list is named, whichever order they come in.
      const other: Entry = {
        ...GITLINK,
        path: "sub-module-two",
        id: { before: ZEROS, after: `${"c".repeat(39)}4` },
      };

      for (const pair of [
        [GITLINK, other],
        [other, GITLINK],
      ]) {
        const entries = [...real, ...pair];
        const both = yield* ask(withPatch(entries, patchText(real, lineText)), {
          files: entries.length,
          diff: bytes,
        });
        expect(Result.isFailure(both.result), "two submodules fail").toBe(true);

        if (Result.isFailure(both.result)) {
          expectFailure(
            both.result.failure,
            Repository.NotAFile,
            { path: pair[0]?.path, holds: "submodule" },
            "the first submodule in the list is named",
          );
        }
      }

      // One byte more than `diff`: DiffTooLarge, and no patch is printed.
      const heavy = yield* ask(good, { files, diff: bytes - 1 });
      expect(Result.isFailure(heavy.result), "one byte too many fails").toBe(true);

      if (Result.isFailure(heavy.result)) {
        expectFailure(
          heavy.result.failure,
          Repository.DiffTooLarge,
          { most: bytes - 1 },
          "the diff limit",
        );
      }

      expect(commandsSeen(heavy.seen), "no patch is printed before the size limit").toEqual(
        ran(CHECK, RAW, CHECK),
      );

      // Nothing changed: the answer is [], and nothing runs after the raw list.
      const quiet = yield* ask(withPatch([], new Uint8Array()), { files, diff: bytes });
      expect(
        Result.isSuccess(quiet.result) ? quiet.result.success : undefined,
        "an empty raw list is []",
      ).toEqual([]);
      expect(commandsSeen(quiet.seen), "nothing runs after an empty raw list").toEqual(
        ran(CHECK, RAW),
      );

      // Lines that are not UTF-8: the first file in path order that holds one is named, and a binary file never fails.
      const odd =
        (marked: ReadonlySet<number>): Lines =>
        (index) =>
          marked.has(index) ? Uint8Array.of(0x78, 0xe9) : `line${index}`;

      // The last two files that hold a line are marked, so the first of them is not the first file: it is named, and no later one is.
      const lined = real.flatMap((entry, i) => (entry.status === "M" ? [] : [i]));
      const marked = new Set(lined.slice(-2));
      const firstMarked = real[Math.min(...marked)];
      expect(marked.size, "two files hold lines that are not UTF-8").toBe(2);

      const broken = yield* ask(withPatch(real, patchText(real, odd(marked))), {
        files,
        diff: bytes,
      });
      expect(Result.isFailure(broken.result), "lines that are not UTF-8 fail").toBe(true);

      if (Result.isFailure(broken.result)) {
        expectFailure(
          broken.result.failure,
          Repository.NotUtf8,
          { path: firstMarked?.path },
          "the first file in path order is named",
        );
      }

      // A patch with a section more or fewer than the raw list has is no answer, and a failed command is never no change.
      const patched = patchText(real, lineText);
      const fewer = yield* ask(withPatch(real, patchText(real.slice(0, -1), lineText)), {
        files,
        diff: bytes,
      });

      const more = yield* ask(
        withPatch(real, concat(patched, sectionText(real[0] ?? GITLINK, 0, lineText))),
        {
          files,
          diff: bytes,
        },
      );

      for (const [label, outcome] of [
        ["a section fewer", fewer],
        ["a section more", more],
      ] as const) {
        expect(Result.isFailure(outcome.result), `${label} fails`).toBe(true);

        if (Result.isFailure(outcome.result)) {
          unavailable(outcome.result.failure, Repository.Unreadable, {}, label);
        }
      }

      const fails: ReadonlyArray<readonly [string, (call: Call) => boolean]> = [
        ["the raw list", (call) => call.verb === "diff-tree" && call.rest.includes("-z")],
        ["the patch", (call) => call.verb === "diff-tree" && call.rest.includes("-p")],
      ];

      for (const [label, is] of fails) {
        const failing = yield* ask(good, { files, diff: bytes }, (call) =>
          is(call) ? { code: 128, stderr: "fatal" } : undefined,
        );

        expect(Result.isFailure(failing.result), `${label} that exits 128 fails the call`).toBe(
          true,
        );

        if (Result.isFailure(failing.result)) {
          unavailable(
            failing.result.failure,
            Repository.Exited,
            { code: 128 },
            `${label} exits 128`,
          );
        }
      }

      // The commits are asked about before anything: an unknown id is NoSuchCommit and no other command runs.
      const unknown = yield* ask(good, { files, diff: bytes }, (call) =>
        call.verb === "cat-file" ? { code: 0, stdout: `${first} missing\n` } : undefined,
      );

      expect(Result.isFailure(unknown.result), "an unknown commit fails").toBe(true);

      if (Result.isFailure(unknown.result)) {
        expectFailure(
          unknown.result.failure,
          Repository.NoSuchCommit,
          { id: first },
          "the unknown commit is named",
        );
      }

      expect(
        commandsSeen(unknown.seen),
        "nothing runs after the commits are found unknown",
      ).toEqual(ran(CHECK));
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
