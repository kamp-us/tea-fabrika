// A strict fetch of real bundles with real git (F27). A stand-in cannot do this job: the point is what `git index-pack --strict` refuses that a plain `git fetch`
// takes, and that a refusal leaves the repository's files as they were. Real git runs in temp folders, so this file runs only in CI's full run and in a cloud
// box, never on the laptop.
import { Buffer } from "node:buffer";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";

import { bytesOf } from "./Bundle.test-support.ts";
import * as Bundle from "./Bundle.ts";
import * as CommitId from "./CommitId.ts";
import * as Credentials from "./Credentials.ts";
import { bareRepository, git, openRepository } from "./ProcessSeed.test-support.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import { expectFailure } from "./Repository.test-support.ts";
import { settings } from "./RepositoryTest.test-support.ts";

const WORK = Schema.decodeUnknownSync(Ref.RefName)("refs/heads/work");

const WHO = "Ada <ada@example.test> 1700000000 +0000";

/** Writes objects in one repository without git's checks, so a law can make one git refuses. */
const writer = (dir: string) => {
  const object = (type: "blob" | "tree" | "commit", content: Uint8Array) =>
    Effect.map(
      git(dir, ["hash-object", "-t", type, "-w", "--literally", "--stdin"], content),
      (printed) => printed.trim(),
    );

  return {
    blob: (text: string) => object("blob", bytesOf(text)),
    /** A tree of one entry, by its mode, its name and what it names. */
    tree: (mode: string, name: string, id: string) =>
      object("tree", bytesOf(`${mode} ${name}\0`, new Uint8Array(Buffer.from(id, "hex")))),
    commit: (tree: string, parent: string | undefined, author = WHO) =>
      object(
        "commit",
        bytesOf(
          `tree ${tree}\n${parent === undefined ? "" : `parent ${parent}\n`}author ${author}\ncommitter ${WHO}\n\nwork\n`,
        ),
      ),
  };
};

/** The name of every file in the repository, its refs and what git counts of its objects: a refused fetch leaves all of it as it was. */
const everything = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = (yield* fs.readDirectory(dir, { recursive: true })).toSorted();

    return {
      names,
      refs: yield* git(dir, ["for-each-ref"]),
      objects: yield* git(dir, ["count-objects", "-v"]),
    };
  });

interface Made {
  /** The name of the bundle's file, and what the law calls it. */
  readonly label: string;
  /** The commit `refs/heads/work` is at in the bundle. */
  readonly work: string;
  readonly change?: (bundle: Uint8Array) => Uint8Array;
  /** The repository that fetches holds nothing, so not the commit the bundle needs. */
  readonly empty?: true;
  /** What a fetch that is not strict does with it. */
  readonly plain: "answers" | "fails";
  /** What a strict one does. */
  readonly strict: "answers" | "fails";
  /** The word git's refusal holds, when only strict refuses. */
  readonly says?: string;
}

// Plant (F27): drop the check, and the rows only strict refuses are red; run the check after the stow, and their files are red; map a refusal to `GitUnavailable`;
// drop `--strict` from the check; run it with `--strict=badFilemode=error`; run git with no `GIT_ALLOC_LIMIT`. The rows a plain fetch refuses hold with or without the check: they say strict changes nothing there.
it.live(
  "F27 scenario: a strict fetch of a bundle takes a good one and one git only warns of, and refuses a tree with a .git entry, a commit with a broken author line, a bad .gitmodules, an object over its limit, a missing base, a bundle cut short and a pack with a changed byte, moving nothing in, moving no ref and leaving no file; without strict each answers as git's own fetch does",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const guest = yield* bareRepository;
      const write = writer(guest);
      const file = yield* write.blob("one\n");
      const base = yield* write.commit(yield* write.tree("100644", "a", file), undefined);
      yield* git(guest, ["update-ref", "refs/heads/base", base]);

      const other = yield* write.blob("two\n");
      const tree = yield* write.tree("100644", "a", other);
      const good = yield* write.commit(tree, base);
      const inner = yield* write.tree("100644", "config", other);
      const modules = yield* write.blob(
        '[submodule "x"]\n\tpath = x\n\turl = --upload-pack=evil\n',
      );

      // 256 MiB of zeros: a sparse file that git reads in pieces here, and about 250 KiB in a bundle.
      const sparse = `${yield* fs.makeTempDirectoryScoped()}/zeros`;
      yield* fs.writeFileString(sparse, "");
      yield* fs.truncate(sparse, 256 * 1024 * 1024);
      const zeros = (yield* git(guest, [
        "-c",
        "core.bigFileThreshold=1m",
        "hash-object",
        "-w",
        "--no-filters",
        sparse,
      ])).trim();

      const rows: ReadonlyArray<Made> = [
        { label: "good", work: good, plain: "answers", strict: "answers" },
        {
          label: "a .git entry",
          work: yield* write.commit(yield* write.tree("40000", ".git", inner), base),
          plain: "answers",
          strict: "fails",
          says: "hasDotgit",
        },
        {
          label: "a broken author line",
          work: yield* write.commit(tree, base, "Ada 1700000000 +0000"),
          plain: "answers",
          strict: "fails",
          says: "missingEmail",
        },
        {
          label: "a bad .gitmodules",
          work: yield* write.commit(yield* write.tree("100644", ".gitmodules", modules), base),
          plain: "answers",
          strict: "fails",
          says: "gitmodulesUrl",
        },
        // git's INFO checks print a warning and pass, strict or not.
        {
          label: "a file mode git only warns of",
          work: yield* write.commit(yield* write.tree("100666", "a", other), base),
          plain: "answers",
          strict: "answers",
        },
        {
          label: "an object over the limit",
          work: yield* write.commit(yield* write.tree("100644", "a", zeros), base),
          plain: "answers",
          strict: "fails",
          says: "over limit",
        },
        { label: "a missing base", work: good, empty: true, plain: "fails", strict: "fails" },
        {
          label: "cut short",
          work: good,
          change: (bundle) => bundle.subarray(0, bundle.length - 30),
          plain: "fails",
          strict: "fails",
        },
        {
          label: "a changed byte",
          work: good,
          change: (bundle) =>
            bundle.map((byte, at) => (at === bundle.length - 25 ? byte ^ 0xff : byte)),
          plain: "fails",
          strict: "fails",
        },
      ];

      const bundles = yield* fs.makeTempDirectoryScoped();

      for (const [index, row] of rows.entries()) {
        const path = `${bundles}/${index}.bundle`;
        yield* git(guest, ["update-ref", WORK, row.work]);
        yield* git(guest, [
          "-c",
          "core.bigFileThreshold=1m",
          "bundle",
          "create",
          "--quiet",
          path,
          `${base}..${WORK}`,
        ]);
        const written = yield* fs.readFile(path);
        yield* fs.writeFile(path, row.change?.(written) ?? written);

        // The reader and the fetch read one header the same.
        const header = Bundle.header(written, WORK);
        expect(header, `${row.label}: the header`).toEqual(
          Result.succeed({ format: "sha1", needs: base, commit: row.work }),
        );

        for (const strict of [true, false]) {
          const label = `${row.label}, strict ${strict}`;
          const home = yield* bareRepository;

          if (row.empty !== true) {
            yield* git(home, ["fetch", "--quiet", guest, "refs/heads/base:refs/heads/base"]);
          }

          const repository = yield* openRepository(home, settings());
          const url = Schema.decodeUnknownSync(Remote.Url)(path);
          const before = yield* everything(home);
          const result = yield* Effect.result(
            repository
              .fetch({ remote: Remote.url(url), under: WORK, ...(strict ? { strict } : {}) })
              .pipe(Effect.provide(Credentials.none)),
          );
          const after = yield* everything(home);

          expect(
            after.names.filter((name) => name.includes("kalfa-fetch-")),
            `${label}: no folder is left`,
          ).toEqual([]);
          expect(after.refs, `${label}: no ref moves`).toBe(before.refs);

          if ((strict ? row.strict : row.plain) === "answers") {
            const commit = Schema.decodeUnknownSync(CommitId.CommitId)(row.work);
            expect(result, `${label}: answers`).toEqual(
              Result.succeed([new Ref.Ref({ name: WORK, commit })]),
            );
            expect(
              after.names.filter((name) => !before.names.includes(name)).length,
              `${label}: one pack came in`,
            ).toBe(3);
            expect(
              (yield* git(home, ["cat-file", "-t", row.work])).trim(),
              `${label}: the commit is there`,
            ).toBe("commit");
          } else {
            expect(Result.isFailure(result), `${label}: fails`).toBe(true);

            if (Result.isFailure(result)) {
              expectFailure(result.failure, Remote.FetchFailed, { url }, label);

              if (row.says !== undefined) {
                expect(
                  Schema.is(Remote.FetchFailed)(result.failure) ? result.failure.stderr : "",
                  `${label}: git says why`,
                ).toContain(row.says);
              }
            }

            expect(after, `${label}: nothing in the repository changed`).toEqual(before);
          }
        }
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.orDie),
  300_000,
);
