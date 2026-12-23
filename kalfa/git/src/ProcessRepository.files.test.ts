// The git-binary adapter's laws on a stand-in spawner, for `readFile` (P19, P23) and `readFiles` (P28): one `ls-tree -z`
// for each folder on the path, the listed name that is the asked one byte for byte, and one `cat-file --batch` for every file.
// The adapter's stand-in laws run in six files by part, so each runs in its own worker (ticket 2856).
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";

import {
  commitIdArb,
  NAME_CLASSES,
  nameCarrier,
  partArb,
  textureArb,
} from "./History.test-support.ts";
import { byBytes } from "./internal/object.ts";
import {
  int,
  commitIdFrom,
  open,
  unavailable,
  START,
  CHECK,
  asked,
  concat,
  encoder,
  hexId,
} from "./ProcessRepository.test-support.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { type Call, type Reply } from "./StandIn.test-support.ts";
import * as Tree from "./Tree.ts";

// ---------------------------------------------------------------------------------------------------------------------
// Ticket 1935, slice 1: `readFile` on the stand-in (P19). git is asked for each folder on the path, one `ls-tree -z` each,
// and never for the path itself.
// ---------------------------------------------------------------------------------------------------------------------

/** What a stand-in git holds for one read: trees by id, each with the entries `ls-tree -z` prints, and blobs by id. */
interface Held {
  readonly trees: ReadonlyMap<
    string,
    ReadonlyArray<{
      readonly mode: string;
      readonly type: string;
      readonly id: string;
      readonly name: string;
    }>
  >;
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  /** What `cat-file blob` prints for a blob, when it is not the blob's bytes. */
  readonly printed: ReadonlyMap<string, Uint8Array>;
  /** What `cat-file --batch` prints for the ids it was given, when it is not each blob in turn. */
  readonly batch?: (ids: ReadonlyArray<string>) => Uint8Array;
}

const treeText = (
  entries: Held["trees"] extends ReadonlyMap<string, infer E> ? E : never,
): string => entries.map((each) => `${each.mode} ${each.type} ${each.id}\t${each.name}\0`).join("");

/** One object as `cat-file --batch` prints it. */
const framed = (
  id: string,
  body: Uint8Array,
  type = "blob",
): ReadonlyArray<string | Uint8Array> => [`${id} ${type} ${body.length}\n`, body, "\n"];

const readScript = (commit: string, held: Held) => {
  // Each tree's `ls-tree -z` bytes, made once for the read and handed out as they are.
  const listings = new Map(
    [...held.trees].map(([id, entries]) => [id, encoder.encode(treeText(entries))]),
  );

  return (call: Call): Reply => {
    switch (call.verb) {
      case "version":
        return { code: 0, stdout: "git version 2.40.1\n" };
      case "rev-parse":
        return {
          code: 0,
          stdout: call.rest.includes("--is-shallow-repository") ? "false\n" : ".\n",
        };
      case "ls-tree": {
        const id = call.rest.at(-1) ?? "";
        const listing = listings.get(id === commit ? (held.trees.keys().next().value ?? "") : id);

        return listing === undefined
          ? { code: 128, stderr: "fatal: not a tree" }
          : { code: 0, stdout: listing };
      }

      case "cat-file": {
        if (call.rest.includes("--batch-check")) {
          const ids = asked(call);

          return {
            code: 0,
            stdout: [...ids]
              .map((id) =>
                id === commit
                  ? `${id} commit 200\n`
                  : held.blobs.has(id)
                    ? `${id} blob ${held.blobs.get(id)?.length ?? 0}\n`
                    : `${id} missing\n`,
              )
              .join(""),
          };
        }

        if (call.rest.includes("--batch")) {
          const ids = [...asked(call)];

          return {
            code: 0,
            stdout:
              held.batch?.(ids) ??
              concat(...ids.flatMap((id) => framed(id, held.blobs.get(id) ?? new Uint8Array()))),
          };
        }

        const id = call.rest.at(-1) ?? "";
        const printed = held.printed.get(id) ?? held.blobs.get(id);

        return printed === undefined
          ? { code: 128, stderr: "fatal: not a blob" }
          : { code: 0, stdout: printed };
      }

      default:
        return { code: 0 };
    }
  };
};

const READ_KINDS = [
  "a file",
  "a file with no bytes",
  "a missing last part",
  "a missing part above",
  "a file above the last part",
  "a folder at the path",
  "a link at the path",
  "a link above the path",
  "a submodule at the path",
  "a submodule above the path",
  "a file one byte over the limit",
  "a file of exactly the limit",
  "bytes cut short in cat-file blob",
  "bytes past the size in cat-file blob",
] as const;

interface ReadSpec {
  readonly commit: string;
  readonly parts: ReadonlyArray<string>;
  readonly sizes: ReadonlyArray<number>;
  readonly depth: number;
}

const READ_SPEC = {
  commit: commitIdArb,
  parts: Arbitrary.array(partArb, { minLength: 8, maxLength: 8 }),
  sizes: Arbitrary.array(int(2, 40), { minLength: 8, maxLength: 8 }),
  depth: int(1, 3),
};

// Plant (u): trust `cat-file blob`'s bytes without the length check; give `ls-tree` the path as a pathspec, so the stand-in sees the
// path in a command; read the blob before its size is asked; walk past a link or a submodule above the path; ask for a folder's
// listing once for the whole path.
it.effect.prop(
  "P19 readFile on the stand-in: known, one ls-tree -z for each folder on the path, the size, then cat-file blob, in that order, with no path in any command; a missing part ends with no later command; a file over the limit runs no cat-file blob; bytes that do not match the size are Unreadable",
  READ_SPEC,
  (spec: ReadSpec) =>
    Effect.gen(function* () {
      const commit = commitIdFrom(spec.commit);
      const marked = ["zq-", ":(glob)zq-", "*zq-"];

      for (const [k, kind] of READ_KINDS.entries()) {
        const depth = kind.includes("above") ? Math.max(2, spec.depth) : spec.depth;

        const names = Array.from(
          { length: depth },
          (_, i) => `${marked[(k + i) % marked.length]}${spec.parts[i] ?? "p"}`,
        );

        const last = names[depth - 1] ?? "zq-p";
        const size = spec.sizes[k % spec.sizes.length] ?? 1;
        const content = Uint8Array.from({ length: size }, (_, i) => (i * 7 + k) & 255);
        const blob = hexId("b", 1);
        const lack = kind === "a missing last part" || kind === "a missing part above";

        // The tree each level lists: its folder below, a sibling that shares the name's start and one that shares its end.
        const level = (i: number) => {
          const name = names[i] ?? "zq-p";

          const siblings = [
            { mode: "100644", type: "blob", id: hexId("c", 70 + i), name: `${name}x` },
            { mode: "100644", type: "blob", id: hexId("c", 80 + i), name: `x${name}` },
          ];

          const atLast = i === depth - 1;
          const above = i === depth - 2;

          const entry = (() => {
            if (atLast) {
              switch (kind) {
                case "a folder at the path":
                  return { mode: "040000", type: "tree", id: hexId("e", 50), name };
                case "a link at the path":
                  return { mode: "120000", type: "blob", id: blob, name };
                case "a submodule at the path":
                  return { mode: "160000", type: "commit", id: hexId("c", 90), name };
                default:
                  return { mode: "100644", type: "blob", id: blob, name };
              }
            }

            if (above && kind === "a file above the last part") {
              return { mode: "100644", type: "blob", id: hexId("c", 91), name };
            }

            if (above && kind === "a link above the path") {
              return { mode: "120000", type: "blob", id: hexId("c", 92), name };
            }

            if (above && kind === "a submodule above the path") {
              return { mode: "160000", type: "commit", id: hexId("c", 93), name };
            }

            return { mode: "040000", type: "tree", id: hexId("e", i + 1), name };
          })();

          const missing = lack && (kind === "a missing part above" ? i === 0 : atLast);

          return missing ? siblings : [...siblings, entry];
        };

        const trees = new Map(
          Array.from(
            { length: depth },
            (_, i) => [i === 0 ? commit : hexId("e", i), level(i)] as const,
          ),
        );

        const limits = new Map<string, number>([
          ["a file one byte over the limit", size - 1],
          ["a file of exactly the limit", size],
        ]);

        const limit = limits.get(kind) ?? 10_000;

        const bytes = kind === "a file with no bytes" ? new Uint8Array() : content;

        const wrong = new Map<string, Uint8Array>([
          ["bytes cut short in cat-file blob", bytes.subarray(0, bytes.length - 1)],
          ["bytes past the size in cat-file blob", Uint8Array.from([...bytes, 0x7a])],
        ]);

        const printed = new Map<string, Uint8Array>(
          wrong.has(kind) ? [[blob, wrong.get(kind) ?? bytes]] : [],
        );

        const held: Held = { trees, blobs: new Map([[blob, bytes]]), printed };
        const { repo, stand } = yield* open(readScript(commit, held), { blob: limit });
        const opened = (yield* stand.calls).length;
        const path = Schema.decodeUnknownSync(Tree.Path)(names.join("/"));
        const result = yield* Effect.result(repo.readFile(commit, path));
        const seen = (yield* stand.calls).slice(opened);

        // What the commands must be: the folders shown on the way down, then the size and the bytes of a file.
        const shown =
          new Map<string, number>([
            ["a missing part above", 1],
            ["a file above the last part", depth - 1],
            ["a link above the path", depth - 1],
            ["a submodule above the path", depth - 1],
          ]).get(kind) ?? depth;

        const reads =
          (kind.startsWith("a file") && kind !== "a file above the last part") ||
          kind.startsWith("bytes");
        const fetched = reads && kind !== "a file one byte over the limit";

        const listed = Array.from({ length: shown }, (_, i) => [
          "ls-tree",
          "-z",
          i === 0 ? commit : hexId("e", i),
        ]);

        expect(
          seen.map((each) => each.args.slice(START.length)),
          `${kind}: the commands`,
        ).toEqual([
          CHECK,
          ...listed,
          ...(reads ? [CHECK] : []),
          ...(fetched ? [["cat-file", "blob", blob]] : []),
        ]);

        expect(
          seen.some(
            (each) =>
              each.piped ||
              [...each.args, new TextDecoder().decode(each.input)].join("\0").includes("zq"),
          ),
          `${kind}: no command or stdin holds a part of the path`,
        ).toBe(false);
        expect(asked(seen[0]), `${kind}: known is asked about the commit`).toEqual(
          new Set([commit]),
        );

        if (reads) {
          expect(asked(seen[1 + shown]), `${kind}: the size is asked of the file's blob`).toEqual(
            new Set([blob]),
          );
        }

        if (
          kind === "a file" ||
          kind === "a file with no bytes" ||
          kind === "a file of exactly the limit"
        ) {
          expect(Result.isSuccess(result), `${kind}: answers`).toBe(true);
          expect(
            Result.isSuccess(result) ? Option.getOrUndefined(result.success) : undefined,
            `${kind}: the bytes`,
          ).toEqual(bytes);
        } else if (lack || kind === "a file above the last part") {
          expect(
            Result.isSuccess(result) && Option.isNone(result.success),
            `${kind}: is none`,
          ).toBe(true);
        } else if (kind === "a file one byte over the limit") {
          expect(Result.isFailure(result), `${kind}: fails`).toBe(true);

          if (Result.isFailure(result)) {
            expectFailure(
              result.failure,
              Repository.FileTooLarge,
              { path: names.join("/"), most: limit },
              kind,
            );
          }
        } else if (kind.startsWith("bytes")) {
          expect(Result.isFailure(result), `${kind}: fails`).toBe(true);

          if (Result.isFailure(result)) {
            unavailable(result.failure, Repository.Unreadable, {}, kind);
          }
        } else {
          expect(Result.isFailure(result), `${kind}: fails`).toBe(true);

          if (Result.isFailure(result)) {
            const holds = kind.includes("folder")
              ? "folder"
              : kind.includes("link")
                ? "link"
                : "submodule";
            const named = kind.includes("above")
              ? names.slice(0, depth - 1).join("/")
              : names.join("/");
            expectFailure(result.failure, Repository.NotAFile, { path: named, holds }, kind);
          }
        }

        expect(last, "every path ends in a marked name").toContain("zq");
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

type Listing = Held["trees"] extends ReadonlyMap<string, infer E> ? E : never;

// The trees of a set of files, one listing for each folder, each in git's order; the first one set is the commit's own.
const grow = (
  id: string,
  files: ReadonlyArray<{ readonly rel: string; readonly blob: string }>,
  trees: Map<string, Listing>,
  next: { n: number },
): void => {
  trees.set(id, []);
  const folders = new Map<string, Array<{ readonly rel: string; readonly blob: string }>>();
  const entries: Array<Listing[number]> = [];

  for (const each of files) {
    const slash = each.rel.indexOf("/");

    if (slash === -1) {
      entries.push({ mode: "100644", type: "blob", id: each.blob, name: each.rel });
    } else {
      const head = each.rel.slice(0, slash);
      folders.set(head, [
        ...(folders.get(head) ?? []),
        { rel: each.rel.slice(slash + 1), blob: each.blob },
      ]);
    }
  }

  for (const [name, inside] of folders) {
    next.n += 1;
    const child = hexId("e", next.n);
    entries.push({ mode: "040000", type: "tree", id: child, name });
    grow(child, inside, trees, next);
  }

  trees.set(
    id,
    entries.toSorted((a, b) => byBytes(a.name, b.name)),
  );
};

// Plant (the match of a listed name against the asked one): compare one byte less, skip the length check, accept any byte, stop at
// the first equal byte, or match a listed name by its start or its end. With siblings that start with the asked name, end with it, are
// its start, or differ in one character or in other characters of its byte length, listed before it or after it, the file read is the
// asked one; and a name that is not there, which only starts the names of files and folders, reads as none.
it.effect.prop(
  "P23 readFile among neighbors on the stand-in: the listed name that is the asked name byte for byte is the file read, whatever siblings start with it, end with it, are its start or are as long as it, and a name that only starts others is none",
  { commit: commitIdArb, texture: textureArb },
  ({ commit: from, texture }) =>
    Effect.gen(function* () {
      const carrier = nameCarrier(texture);
      expect(carrier.classes, "the generator reaches every name class").toEqual(NAME_CLASSES);

      for (const [k, node] of carrier.history.nodes.entries()) {
        const commit = commitIdFrom(`${k}${from.slice(1)}`);
        const files = node.files.map((each, n) => ({ ...each, blob: hexId("b", n + 1) }));
        const trees = new Map<string, Listing>();
        grow(
          commit,
          files.map((each) => ({ rel: each.path, blob: each.blob })),
          trees,
          { n: 0 },
        );

        const held: Held = {
          trees,
          blobs: new Map(files.map((each) => [each.blob, each.content])),
          printed: new Map(),
        };

        const { repo } = yield* open(readScript(commit, held), {});
        let nones = 0;

        for (const each of carrier.cases.filter((one) => one.commit === k)) {
          const path = Schema.decodeUnknownSync(Tree.Path)(each.path);
          const read = yield* repo.readFile(commit, path);
          expect(
            each.expected.kind === "file" || each.expected.kind === "none",
            `${each.label}: a file or none`,
          ).toBe(true);
          nones += each.expected.kind === "none" ? 1 : 0;

          expect(Option.getOrUndefined(read), `${each.label}: its own bytes, or none`).toEqual(
            each.expected.kind === "file" ? each.expected.bytes : undefined,
          );
        }

        expect(nones, "the generator asks names that are not there").toBeGreaterThan(1);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

const COUNTS = [0, 1, 2, 7, 300] as const;

/** Each way `cat-file --batch` can print what it was not asked for, from the ids asked and the bytes of each. One id is bent, by its place. */
const BENDS: ReadonlyArray<
  readonly [
    label: string,
    needs: number,
    print: (
      ids: ReadonlyArray<string>,
      body: (id: string) => Uint8Array,
      place: number,
    ) => ReadonlyArray<string | Uint8Array>,
  ]
> = (() => {
  const each =
    (bent: (id: string, body: Uint8Array) => ReadonlyArray<string | Uint8Array>) =>
    (ids: ReadonlyArray<string>, body: (id: string) => Uint8Array, place: number) =>
      ids.flatMap((id, i) => (i === place ? bent(id, body(id)) : framed(id, body(id))));

  const other = hexId("d", 7);

  return [
    ["a file shorter than its size", 1, each((id, body) => framed(id, body.subarray(1)))],
    ["a file longer than its size", 1, each((id, body) => framed(id, concat(body, "z")))],
    [
      "a header that says less than it prints",
      1,
      each((id, body) => [`${id} blob ${body.length - 1}\n`, body, "\n"]),
    ],
    ["no line end after a file", 1, each((id, body) => framed(id, body).slice(0, 2))],
    ["another id", 1, each((_, body) => framed(other, body))],
    ["another type", 1, each((id, body) => framed(id, body, "tree"))],
    ["a file that is missing", 1, each((id) => [`${id} missing\n`])],
    ["a file left out", 1, each(() => [])],
    ["a file printed twice", 1, each((id, body) => [...framed(id, body), ...framed(id, body)])],
    [
      "one more file at the end",
      1,
      (ids, body) => [
        ...ids.flatMap((id) => framed(id, body(id))),
        ...framed(other, encoder.encode("more")),
      ],
    ],
    [
      "two files in each other's place",
      2,
      (ids, body, place) => {
        const next = (place + 1) % ids.length;
        const moved = ids.map((id, i) =>
          i === place ? (ids[next] ?? id) : i === next ? (ids[place] ?? id) : id,
        );

        return moved.flatMap((id) => framed(id, body(id)));
      },
    ],
    [
      "an answer cut in the middle of a file",
      1,
      (ids, body, place) => {
        const whole = concat(...ids.slice(0, place + 1).flatMap((id) => framed(id, body(id))));

        return [whole.subarray(0, whole.length - 2)];
      },
    ],
  ];
})();

// Plant (P28): run `cat-file` once for each file; give it a content's id once for each path; list a folder once for each path below it; give
// git a path; match git's answer to the files by its place alone, so another id or another order reads; skip the check of the size, so a
// file that is shorter or longer reads; read the contents before the sizes; refuse a file of exactly the limit.
it.effect.prop(
  "P28 readFiles on the stand-in: known, one ls-tree -z for each folder once, one size check and one cat-file --batch for any number of files, ids only and each once; a call that fails or finds nothing reads no content; and any answer of --batch that is not each asked file in turn is Unreadable",
  {
    commit: commitIdArb,
    parts: Arbitrary.array(partArb, { minLength: 4, maxLength: 4 }),
    size: int(2, 30),
    twins: int(2, 5),
    place: int(0, 1_000),
  },
  ({ commit: from, parts, size, twins, place }) =>
    Effect.gen(function* () {
      const commit = commitIdFrom(from);
      const [p = "p", q = "q"] = parts;
      const folders = ["", `zq-d${p}/`, `zq-d${p}/zq-e${q}/`, `zq-${q}/zq-${p}/zq-x/`];

      // Files over four folders, every `twins`th one with a content an earlier file has, each content of its own size.
      const files = Array.from({ length: 300 }, (_, i) => ({
        rel: `${folders[i % folders.length] ?? ""}zq-${i}${parts[i % parts.length] ?? ""}`,
        blob: `b${(i % twins === 1 ? i - 1 : i).toString(16).padStart(39, "0")}`,
      }));

      const blobs = new Map(
        files.map(({ blob }, i) => [
          blob,
          Uint8Array.from({ length: size + (i % 3) }, (_, k) => (i * 31 + k * 7 + (i >> 8)) & 255),
        ]),
      );

      const body = (id: string): Uint8Array => blobs.get(id) ?? new Uint8Array();
      const trees = new Map<string, Listing>();
      grow(commit, files, trees, { n: 0 });

      const asking = (batch: Held["batch"], paths: ReadonlyArray<string>, limit = 10_000) =>
        Effect.gen(function* () {
          const script = readScript(commit, {
            trees,
            blobs,
            printed: new Map(),
            ...(batch === undefined ? {} : { batch }),
          });
          const { repo, stand } = yield* open(script, { blob: limit });
          const opened = (yield* stand.calls).length;
          const asks = paths.map((path) => Schema.decodeUnknownSync(Tree.Path)(path));
          const result = yield* Effect.result(repo.readFiles(commit, asks));
          const seen = (yield* stand.calls).slice(opened);

          expect(
            seen.some(
              (each) =>
                each.piped ||
                [...each.args, new TextDecoder().decode(each.input)].join("\0").includes("zq"),
            ),
            "no command or stdin holds a part of a path",
          ).toBe(false);

          return { result, seen, commands: seen.map((each) => each.args.slice(START.length)) };
        });

      for (const count of COUNTS) {
        const some = files.slice(0, count);
        const paths = some.map((each) => each.rel).toReversed();
        const { result, seen, commands } = yield* asking(undefined, [...paths, ...paths]);
        const ids = new Set(some.map((each) => each.blob));
        const lists = commands.filter(([verb]) => verb === "ls-tree");

        expect(Result.isSuccess(result), `${count} files: answers`).toBe(true);
        expect(
          Result.isSuccess(result) ? new Map<string, Uint8Array>(result.success) : undefined,
          `${count} files: each its own bytes`,
        ).toEqual(new Map(some.map((each) => [each.rel, body(each.blob)])));

        expect(
          commands.filter(([verb]) => verb !== "ls-tree"),
          `${count} files: the commit, the sizes and the contents, one command each`,
        ).toEqual([CHECK, ...(count === 0 ? [] : [CHECK, ["cat-file", "--batch"]])]);

        expect(
          lists.every(
            ([, flag, id, ...rest]) => flag === "-z" && trees.has(id ?? "") && rest.length === 0,
          ),
          `${count} files: a listing names a folder of the commit by its id`,
        ).toBe(true);
        expect(
          new Set(lists.map(([, , id]) => id)).size,
          `${count} files: each folder is listed once`,
        ).toBe(lists.length);

        if (count === 300) {
          expect(lists.length, "every folder is listed").toBe(trees.size);
        }

        if (count === 0) {
          expect(lists.length, "no paths: no folder is listed").toBe(0);
        } else {
          for (const call of seen.slice(-2)) {
            const lines = new TextDecoder().decode(call.input).split("\n");
            expect(lines.at(-1), `${count} files: the ids end in a line end`).toBe("");
            expect(lines.slice(0, -1).toSorted(), `${count} files: each id once`).toEqual(
              [...ids].toSorted(),
            );
          }
        }
      }

      // A failure and a path that holds nothing read no content.
      for (const [label, paths, limit] of [
        ["nothing", [`zq-none${p}`, `${files[0]?.rel}/z`], 10_000],
        ["a folder", [`zq-d${p}`, ...files.slice(0, 9).map((each) => each.rel)], 10_000],
        ["a file over the limit", files.slice(0, 9).map((each) => each.rel), size + 1],
      ] as const) {
        const { result, commands } = yield* asking(undefined, paths, limit);
        expect(Result.isSuccess(result), `${label}: answers`).toBe(label === "nothing");
        expect(commands, `${label}: no content is read`).not.toContainEqual([
          "cat-file",
          "--batch",
        ]);
      }

      // The limit is the most bytes a file may hold, so one of exactly that many reads.
      const nine = files.slice(0, 9);
      const most = Math.max(...nine.map((each) => body(each.blob).length));
      const full = yield* asking(
        undefined,
        nine.map((each) => each.rel),
        most,
      );
      expect(
        Result.isSuccess(full.result)
          ? new Map<string, Uint8Array>(full.result.success)
          : undefined,
        "a file of exactly the limit, and none over it: reads",
      ).toEqual(new Map(nine.map((each) => [each.rel, body(each.blob)])));

      for (const [label, needs, print] of BENDS) {
        for (const count of COUNTS) {
          const some = files.slice(0, count);

          if (new Set(some.map((each) => each.blob)).size >= needs) {
            const { result, commands } = yield* asking(
              (ids) => concat(...print(ids, body, place % ids.length)),
              some.map((each) => each.rel),
            );

            const note = `${label}, ${count} files`;
            expect(commands.at(-1), `${note}: the contents were asked for`).toEqual([
              "cat-file",
              "--batch",
            ]);
            expect(Result.isFailure(result), `${note}: fails`).toBe(true);

            if (Result.isFailure(result)) {
              unavailable(result.failure, Repository.Unreadable, {}, note);
            }
          }
        }
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
