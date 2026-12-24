import * as NodeServices from "@effect/platform-node/NodeServices";
// Many files in one call and a commit read as an edit, on the real git binary (I20 to I22): what the shared laws cannot draw, since the memory
// store holds no submodule, no tag, no name that is not UTF-8, no old mode and no damaged object. `readFile`, path by path, is the right answer.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";

import * as CommitEdit from "./CommitEdit.ts";
import { bytesArb, partArb } from "./History.test-support.ts";
import { commitIdFrom } from "./Laws.test-support.ts";
import { concat } from "./ProcessRepository.test-support.ts";
import {
  bareRepository,
  fastImport,
  git,
  importCommit,
  openRepository,
  setConfigTable,
} from "./ProcessSeed.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import * as Tree from "./Tree.ts";

const GITLINK_A = `${"a".repeat(39)}1`;

const GITLINK_B = `${"b".repeat(39)}2`;

const path = (text: string): Tree.Path => Schema.decodeUnknownSync(Tree.Path)(text);

type Repo = Repository.Repository["Service"];

/** What a failure says: its name, and how Git could not answer. */
const nameOf = (error: Effect.Error<ReturnType<Repo["readFiles"]>>) =>
  error._tag === "GitUnavailable" ? `${error._tag}, ${error.reason._tag}` : error._tag;

/** What `readFile` says of each path by itself. */
const alone = (repo: Repo, commit: string, paths: ReadonlyArray<string>) =>
  Effect.forEach(paths, (each) =>
    Effect.map(
      Effect.result(repo.readFile(commitIdFrom(commit), path(each))),
      (read) => [each, read] as const,
    ),
  );

// Plant (I20): take a tag as the commit it points at; take a submodule as a path that holds nothing.
it.effect(
  "I20 scenario: 300 files in one call, under a config that changes what git prints, beside submodules and names that are not UTF-8, read as readFile reads each, with one content at many paths; a submodule and a path below one are no file, and a tag's id is no commit",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;

      const files = Array.from({ length: 300 }, (_, i) => ({
        path: `${["", "one/", "one/two/", "ü ü/"][i % 4]}f${i}`,
        // A third share a content, a third are binary, and a third hold line ends a filter would change.
        content: concat(
          i % 3 === 0
            ? "same\r\n"
            : i % 3 === 1
              ? Uint8Array.of(0, 0xff, i & 255, i >> 8)
              : `${i}\r\n\n`,
        ),
      }));

      const [first] = yield* fastImport(
        dir,
        importCommit(1, "refs/heads/main", [
          ...files.map((each) => ({
            mode: "100644" as const,
            path: concat(each.path),
            content: each.content,
          })),
          { mode: "160000", path: concat("sub"), content: { commit: GITLINK_A } },
          { mode: "160000", path: concat("one/inner"), content: { commit: GITLINK_B } },
          { mode: "100644", path: Uint8Array.of(0xff, 0x2d), content: concat("odd\n") },
          {
            mode: "100644",
            path: concat("one/", Uint8Array.of(0xfe, 0x61)),
            content: concat("odd\n"),
          },
        ]),
      );

      yield* git(dir, [
        "-c",
        "user.name=Ada",
        "-c",
        "user.email=ada@example.test",
        "tag",
        "-am",
        "tagged",
        "tagged",
        first ?? "",
      ]);
      const tag = (yield* git(dir, ["rev-parse", "refs/tags/tagged"])).trim();
      yield* setConfigTable(dir);
      const repo = yield* openRepository(dir, settings());
      const commit = commitIdFrom(first ?? "");
      const paths = files.map((each) => each.path).toReversed();
      const read = yield* repo.readFiles(commit, [...paths, "nothing", "sub-not"].map(path));

      expect(new Map<string, Uint8Array>(read), "each file as it was written").toEqual(
        new Map(files.map((each) => [each.path, each.content])),
      );

      for (const [each, one] of yield* alone(repo, commit, paths)) {
        expect(Result.isSuccess(one), `${each}: readFile answers`).toBe(true);
        expect(
          Result.isSuccess(one) ? Option.getOrUndefined(one.success) : undefined,
          `${each}: as readFile reads it`,
        ).toEqual(read.get(path(each)));
      }

      for (const [asked, named] of [
        [["sub"], "sub"],
        [["sub/x/y"], "sub"],
        [["one/inner"], "one/inner"],
        [["one/inner/z"], "one/inner"],
        [[...paths, "sub", "one/inner/z"], "one/inner"],
      ] as const) {
        expectFailure(
          yield* Effect.flip(repo.readFiles(commit, asked.map(path))),
          Repository.NotAFile,
          { path: named, holds: "submodule" },
          asked.slice(-2).join(),
        );
      }

      for (const asked of [[], paths]) {
        expectFailure(
          yield* Effect.flip(repo.readFiles(commitIdFrom(tag), asked.map(path))),
          Repository.NoSuchCommit,
          { id: tag },
          `a tag's id, ${asked.length} paths`,
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  120_000,
);

const TARGETS = [
  "the root folder",
  "a folder",
  "a folder in a folder",
  "a file",
  "a deep file",
] as const;

const HARMS = ["gone", "cut in the middle", "cut to nothing", "filled with rubbish"] as const;

const STORES = ["loose", "packed"] as const;

// Plant (I21): take an object git calls missing as a path that holds nothing; say that git exited where it answered that an object is missing; list every folder of the commit, asked for or not.
it.effect.prop(
  "I21 damage: with a folder or a file of the commit gone, cut short or filled with rubbish, loose or packed, a call that asks for no path through it reads every file, a call that asks for one fails as readFile does, and it answers exactly when readFile answers for each path, never with other bytes",
  { parts: Arbitrary.array(partArb, { minLength: 3, maxLength: 3 }), body: bytesArb },
  ({ parts: [p = "p", q = "q", r = "r"], body }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const reached = new Map<string, number>();

      const files = new Map(
        [`top${p}`, `z${q}`, `d${p}/in`, `d${p}/e${q}/${r}`, `o${r}/other`].map((name, i) => [
          name,
          // Long enough to be cut in the middle, and not one byte over and over.
          concat(...Array.from({ length: 40 }, (_, k) => Uint8Array.of(...body, i, k * 37))),
        ]),
      );

      const paths = [...files.keys()];
      const [top = "", , folder = "", deep = ""] = paths;

      const targets: Readonly<Record<(typeof TARGETS)[number], string>> = {
        "the root folder": "",
        "a folder": `d${p}`,
        "a folder in a folder": `d${p}/e${q}`,
        "a file": top,
        "a deep file": deep,
      };

      const harm = (kind: (typeof HARMS)[number], bytes: Uint8Array): Uint8Array =>
        kind === "filled with rubbish"
          ? bytes.map((octet, i) => (octet * 7 + i * 13 + 91) & 255)
          : bytes.slice(0, kind === "cut in the middle" ? Math.floor(bytes.length / 2) : 0);

      for (const store of STORES) {
        for (const target of TARGETS) {
          for (const kind of HARMS) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const dir = yield* bareRepository;

                const [first = ""] = yield* fastImport(
                  dir,
                  importCommit(
                    1,
                    "refs/heads/main",
                    [...files].map(([name, content]) => ({
                      mode: "100644" as const,
                      path: concat(name),
                      content,
                    })),
                  ),
                );

                const object = (yield* git(dir, [
                  "rev-parse",
                  `${first}:${targets[target]}`,
                ])).trim();
                const place = `${store}, ${target} ${kind}`;
                const loose = `${dir}/objects/${object.slice(0, 2)}/${object.slice(2)}`;

                const write = (at: string, bytes: Uint8Array) =>
                  Effect.andThen(fs.remove(at), fs.writeFile(at, bytes));

                if (store === "loose") {
                  yield* kind === "gone"
                    ? fs.remove(loose)
                    : write(loose, harm(kind, yield* fs.readFile(loose)));
                } else {
                  const all = (yield* git(dir, [
                    "rev-list",
                    "--objects",
                    "--no-object-names",
                    "--all",
                  ]))
                    .split("\n")
                    .filter((id) => id !== "" && (kind !== "gone" || id !== object));

                  const name = (yield* git(
                    dir,
                    ["pack-objects", "--window=0", "--quiet", `${dir}/objects/pack/pack`],
                    concat(all.map((id) => `${id}\n`).join("")),
                  )).trim();

                  yield* git(dir, ["prune-packed", "--quiet"]);
                  yield* fs.remove(loose, { force: true });
                  const pack = `${dir}/objects/pack/pack-${name}.pack`;

                  if (kind !== "gone") {
                    const listed = yield* git(dir, ["verify-pack", "-v", pack]);
                    const line = listed.split("\n").find((each) => each.startsWith(object)) ?? "";
                    const [size = 0, offset = 0] = line.split(/ +/).slice(3).map(Number);
                    const bytes = yield* fs.readFile(pack);
                    expect(size, `${place}: the object is in the pack`).toBeGreaterThan(0);

                    // A pack that is cut loses all that comes after too: `readFile` says which paths still read.
                    yield* write(
                      pack,
                      kind === "filled with rubbish"
                        ? concat(
                            bytes.subarray(0, offset),
                            harm(kind, bytes.subarray(offset, offset + size)),
                            bytes.subarray(offset + size),
                          )
                        : bytes.subarray(
                            0,
                            offset + (kind === "cut in the middle" ? size >> 1 : 0),
                          ),
                    );
                  }
                }

                const repo = yield* openRepository(dir, settings());
                const one = new Map(yield* alone(repo, first, paths));

                for (const asked of [
                  ...paths.map((each) => [each]),
                  paths,
                  paths.toReversed(),
                  paths.filter((each) => !each.startsWith(targets[target])),
                  [top, folder],
                ].filter((each) => each.length > 0)) {
                  const label = `${place}, asked for ${asked.join(" ")}`;
                  const read = yield* Effect.result(
                    repo.readFiles(commitIdFrom(first), asked.map(path)),
                  );
                  const reads = asked.every((each) => {
                    const said = one.get(each);

                    return said !== undefined && Result.isSuccess(said);
                  });

                  expect(Result.isSuccess(read), `${label}: answers when readFile does`).toBe(
                    reads,
                  );

                  const key = `${store}, ${reads ? "reads" : "fails"}`;
                  reached.set(key, (reached.get(key) ?? 0) + 1);

                  if (Result.isSuccess(read)) {
                    expect(
                      new Map<string, Uint8Array>(read.success),
                      `${label}: the bytes`,
                    ).toEqual(new Map(asked.map((each) => [each, files.get(each)])));
                  } else {
                    // A cut pack can lose the commit itself, which is then no commit for either call.
                    const said = asked.flatMap((each) => {
                      const read = one.get(each);

                      return read !== undefined && Result.isFailure(read)
                        ? [nameOf(read.failure)]
                        : [];
                    });
                    expect(said, `${label}: fails as readFile does`).toContain(
                      nameOf(read.failure),
                    );
                    expect(["GitUnavailable", "NoSuchCommit"], label).toContain(read.failure._tag);
                  }
                }

                expect(
                  [...one.values()].some(Result.isFailure),
                  `${place}: the damage is seen`,
                ).toBe(true);
              }),
            );
          }
        }
      }

      expect([...reached.keys()].sort(), "each store reads and fails").toEqual([
        "loose, fails",
        "loose, reads",
        "packed, fails",
        "packed, reads",
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 3, seed: 119120 }, timeout: 1_800_000 },
);

// Plant (I22): leave out `diff`'s look at a submodule; compare the tree's id in `readEdit`, so an old mode is NeedsMode.
it.effect(
  "I22 scenario: a commit that adds, moves or removes a submodule fails readEdit with NotAFile, one that changes files beside it reads and makes its own tree again, and one whose tree holds the old mode 100664 reads as plain files",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const old = concat("old\n");
      const next = concat("next\n");
      const plain = { mode: "100644", path: concat("a"), content: old } as const;

      const sub = (commit: string) =>
        ({ mode: "160000", path: concat("dir/sub"), content: { commit } }) as const;

      const trees = [
        [plain],
        [plain, sub(GITLINK_A)],
        [plain, sub(GITLINK_B)],
        [{ ...plain, content: next }, sub(GITLINK_A)],
      ];

      const made = yield* fastImport(
        dir,
        concat(...trees.map((entries, i) => importCommit(i + 1, `refs/heads/c${i}`, entries))),
      );

      const [bare = "", first = "", moved = "", beside = ""] = made;
      const repo = yield* openRepository(dir, settings());

      const readEdit = (before: string, commit: string) =>
        CommitEdit.readEdit({ before: commitIdFrom(before), commit: commitIdFrom(commit) }).pipe(
          Effect.provideService(Repository.Repository, repo),
        );

      for (const [label, before, commit] of [
        ["added", bare, first],
        ["moved", first, moved],
        ["removed", first, bare],
      ] as const) {
        expectFailure(
          yield* Effect.flip(readEdit(before, commit)),
          Repository.NotAFile,
          { path: "dir/sub", holds: "submodule" },
          label,
        );
      }

      const edit = yield* readEdit(first, beside);
      expect(new Map(edit), "the file beside the submodule").toEqual(new Map([["a", next]]));
      expect(yield* repo.editTree(commitIdFrom(first), edit), "its own tree again").toBe(
        (yield* git(dir, ["rev-parse", `${beside}^{tree}`])).trim(),
      );

      // Git writes no such mode, so the tree is made byte by byte.
      const blob = (yield* git(dir, ["hash-object", "-w", "--stdin"], next)).trim();

      const tree = (yield* git(
        dir,
        ["hash-object", "-t", "tree", "--literally", "-w", "--stdin"],
        concat("100664 a\0", Uint8Array.from(Buffer.from(blob, "hex"))),
      )).trim();

      const odd = (yield* git(
        dir,
        ["-c", "user.name=Ada", "-c", "user.email=ada@example.test", "commit-tree", tree],
        concat("odd\n"),
      )).trim();

      const read = yield* readEdit(bare, odd);
      expect(new Map(read), "the file of the old mode").toEqual(new Map([["a", next]]));
      expect(
        yield* repo.editTree(commitIdFrom(bare), read),
        "the edit promises the files, and git writes the mode another way",
      ).not.toBe(tree);
    }).pipe(Effect.provide(NodeServices.layer)),
  120_000,
);
