/**
 * `Repositories` on Node, through the `git` command.
 */
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";

import {
  Branch,
  DefaultUnknown,
  Hash,
  ObjectId,
  ReadFailed,
  Repositories,
  RepositoriesError,
  type Repository,
} from "../../repositories/Repositories.ts";
import * as Sources from "./Sources.ts";

const Mode = Schema.Literals(["040000", "100644", "100755", "120000", "160000"]);

const ObjectType = Schema.Literals(["blob", "tree", "commit"]);

/** Decodes the fields of one `ls-tree` record before its tab: mode, type and object id. */
const decodeFields = Schema.decodeUnknownEffect(Schema.Tuple([Mode, ObjectType, ObjectId]));

/** One path's entry in the pinned commit's tree, as `ls-tree` lists it. */
type Entry = {
  readonly mode: typeof Mode.Type;
  readonly type: typeof ObjectType.Type;
  readonly id: typeof ObjectId.Type;
};

const failure = (operation: string, cause: unknown, unknown = false) =>
  RepositoriesError.make({
    message: `Selected repository: ${operation} failed.`,
    reason: unknown
      ? DefaultUnknown.make({ cause: Redacted.make(cause) })
      : ReadFailed.make({ cause: Redacted.make(cause) }),
  });

/**
 * What a git command takes from this process's environment, read at each command as process.env
 * was: an empty variable stays empty, and an unset one stays unset.
 */
const inherited = Config.all({
  PATH: Config.String("PATH").pipe(Config.withDefault(undefined)),
  HOME: Config.String("HOME").pipe(Config.withDefault(undefined)),
  GIT_CONFIG_NOSYSTEM: Config.String("GIT_CONFIG_NOSYSTEM").pipe(Config.withDefault(undefined)),
  GIT_CONFIG_GLOBAL: Config.String("GIT_CONFIG_GLOBAL").pipe(Config.withDefault(undefined)),
  SSH_AUTH_SOCK: Config.String("SSH_AUTH_SOCK").pipe(Config.withDefault(undefined)),
});

const safeConfig = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "maintenance.auto=false",
  "-c",
  "gc.auto=0",
  "-c",
  "protocol.ext.allow=never",
];

/**
 * Layer that provides `Repositories` by running `git` as a child process.
 *
 * **Details**
 *
 * `open` asks the selected clone only for local facts: its root, its Git directory, its object
 * format and its origin's address. Every command that reaches the network or reads objects runs
 * in an empty bare Git directory made for the call, which borrows the clone's object store, so the
 * clone's own config never steers a transport. Hooks are off for every command. It pins the commit
 * the origin advertises for its default branch, fetching that branch only when the clone does not
 * hold the commit, and every later read names that commit. A read that fails names the object it
 * asked for. `options.person` is the person's fabrika folder, where a person file's source
 * paths start.
 *
 * **Gotchas**
 *
 * Opening needs the origin to answer: with no `remote.origin.url`, or no way to reach it, it fails
 * as `DefaultUnknown`. A root `fabrika.toml`, or a `.fabrika.jsonc` with no new settings file
 * beside it, fails with a message that says where the file moved.
 *
 * @category layers
 */
export const layer = (options: { readonly person: string }) =>
  Layer.effect(
    Repositories,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const digest = yield* Digest.Digest;
      const hash = (text: string) =>
        digest.digestHex(Digest.sha256, new TextEncoder().encode(text));

      const run = Effect.fn("repositories.git")(function* (
        cwd: string,
        args: ReadonlyArray<string>,
        objects?: string,
      ) {
        yield* Effect.annotateCurrentSpan({ operation: args[0] ?? "read" });

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const env = yield* inherited.parse(
              ConfigProvider.fromEnv({ preserveEmptyStrings: true }),
            );

            const child = yield* spawner.spawn(
              ChildProcess.make(
                "git",
                ["--no-replace-objects", "--literal-pathspecs", ...safeConfig, ...args],
                {
                  cwd,
                  extendEnv: false,
                  env: {
                    PATH: env.PATH,
                    HOME: env.HOME,
                    GIT_CONFIG_NOSYSTEM: objects === undefined ? "1" : env.GIT_CONFIG_NOSYSTEM,
                    GIT_CONFIG_GLOBAL: objects === undefined ? "/dev/null" : env.GIT_CONFIG_GLOBAL,
                    GIT_TERMINAL_PROMPT: "0",
                    GIT_ATTR_NOSYSTEM: "1",
                    GIT_ALLOW_PROTOCOL: "file:https:http:ssh:git",
                    GIT_OBJECT_DIRECTORY: objects,
                    SSH_AUTH_SOCK: env.SSH_AUTH_SOCK,
                  },
                },
              ),
            );

            const errors = yield* child.stderr.pipe(Stream.runCollect, Effect.forkScoped);
            const bytes = yield* child.stdout.pipe(Stream.runCollect);
            const code = yield* child.exitCode;
            const stderr = yield* Fiber.join(errors);
            const size = Arr.reduce(bytes, 0, (n, part) => n + part.length);
            const output = new Uint8Array(size);
            let offset = 0;

            for (const part of bytes) {
              output.set(part, offset);
              offset += part.length;
            }

            yield* Effect.annotateCurrentSpan({ bytes: size, exitCode: code });

            if (code !== 0) {
              return yield* failure(args[0] ?? "read", { code, stderr });
            }

            return output;
          }),
        ).pipe(
          Effect.mapError((cause) =>
            cause._tag === "RepositoriesError" ? cause : failure(args[0] ?? "read", cause),
          ),
        );
      });

      const decode = Effect.fnUntraced(function* (bytes: Uint8Array) {
        return yield* Effect.try({
          try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
          catch: (cause: unknown) => failure("decode", cause),
        });
      });

      const text = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
        // Git adds one newline. Other whitespace can belong to a directory or remote path.
        return Function.pipe(yield* decode(yield* run(cwd, args)), Str.replace(/\n$/, ""));
      });

      return Repositories.of({
        open: Effect.fn("repositories.open")(
          function* (selected: string): Effect.fn.Return<Repository, RepositoriesError> {
            // Only local metadata commands see the clone. None can invoke a transport or repository code.
            const root = yield* text(selected, ["rev-parse", "--show-toplevel"]).pipe(
              Effect.flatMap((directory) => fs.realPath(directory)),
              Effect.mapError((cause) => failure("location", cause, true)),
            );

            // "sha1\n/abs/.git": the format never holds a newline, so the rest is the path, which may.
            const located = yield* text(root, [
              "rev-parse",
              "--show-object-format",
              "--path-format=absolute",
              "--git-common-dir",
            ]).pipe(Effect.mapError((cause) => failure("location", cause, true)));

            const newline = Function.pipe(located, Str.indexOf("\n"));

            if (Option.isNone(newline) || newline.value === located.length - 1) {
              return yield* failure("location", "no common directory", true);
            }

            const common = yield* fs
              .realPath(Function.pipe(located, Str.slice(newline.value + 1)))
              .pipe(Effect.mapError((cause) => failure("location", cause, true)));

            const format = yield* Schema.decodeUnknownEffect(Schema.Literals(["sha1", "sha256"]))(
              Function.pipe(located, Str.slice(0, newline.value)),
            ).pipe(Effect.mapError((cause) => failure("object format", cause)));

            const destination = yield* text(root, [
              "config",
              "--local",
              "--no-includes",
              "--get",
              "remote.origin.url",
            ]).pipe(Effect.mapError((cause) => failure("origin", cause, true)));

            if (
              destination === "" ||
              Function.pipe(destination, Str.startsWith("-")) ||
              Function.pipe(destination, Str.includes("\n"))
            ) {
              return yield* failure("origin", "invalid destination", true);
            }

            const remote =
              path.isAbsolute(destination) ||
              /^[a-z][a-z0-9+.-]*:\/\//i.test(destination) ||
              /^[^/]+:/.test(destination)
                ? destination
                : // Resolving here would collapse symlink/.. before Git follows the actual path.
                  `${root}${path.sep}${destination}`;

            const isolated = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
              return yield* Effect.scoped(
                Effect.gen(function* () {
                  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "fabrika-git-" });
                  yield* fs.makeDirectory(path.join(directory, "objects"));
                  yield* fs.makeDirectory(path.join(directory, "refs"));
                  yield* fs.writeFileString(
                    path.join(directory, "HEAD"),
                    "ref: refs/heads/unused\n",
                  );
                  yield* fs.writeFileString(
                    path.join(directory, "config"),
                    format === "sha256"
                      ? "[core]\nrepositoryformatversion = 1\nbare = true\n[extensions]\nobjectformat = sha256\n"
                      : "[core]\nrepositoryformatversion = 0\nbare = true\n",
                  );

                  return yield* run(directory, args, path.join(common, "objects"));
                }),
              ).pipe(
                Effect.mapError((cause) =>
                  cause._tag === "RepositoriesError" ? cause : failure("Git read", cause),
                ),
              );
            });

            const effective = yield* isolated(["ls-remote", "--get-url", "--", remote]).pipe(
              Effect.flatMap(decode),
              Effect.mapBoth({
                onFailure: (cause) => failure("origin", cause, true),
                onSuccess: Str.replace(/\n$/, ""),
              }),
            );

            // Host URL rewrites apply; credentials are authority, never destination identity.
            const identity = Function.pipe(
              effective,
              Str.replace(/^(https?:\/\/)[^/@]*@/i, "$1"),
              Str.replace(/^(ssh:\/\/)[^/@]*@/i, "$1"),
              Str.replace(/^[^/@:]+@(?=[^/:]+:)/, ""),
            );

            const key = yield* hash(Formatter.formatJson([common, identity])).pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(Hash)),
              Effect.mapError((cause) => failure("fingerprint", cause)),
            );

            const advertised = yield* isolated([
              "ls-remote",
              "--symref",
              "--",
              remote,
              "HEAD",
            ]).pipe(
              Effect.flatMap(decode),
              Effect.mapError((cause) => failure("default branch", cause, true)),
            );

            const lines = Str.split(Str.trim(advertised), "\n");

            const symbolic = Arr.filter(
              lines,
              (line) =>
                Function.pipe(line, Str.startsWith("ref: ")) &&
                Function.pipe(line, Str.endsWith("\tHEAD")),
            );

            if (symbolic.length !== 1) {
              return yield* failure("default branch", "missing or ambiguous HEAD", true);
            }

            const ref = Function.pipe(symbolic[0] ?? "", Str.slice(5, -5));

            if (!Function.pipe(ref, Str.startsWith("refs/heads/"))) {
              return yield* failure("default branch", "not a branch", true);
            }

            const branch = yield* Schema.decodeEffect(Branch)(
              Function.pipe(ref, Str.slice(11)),
            ).pipe(Effect.mapError((cause) => failure("default branch", cause, true)));

            const heads = Arr.filter(
              lines,
              (line) =>
                !Function.pipe(line, Str.startsWith("ref: ")) &&
                Function.pipe(line, Str.endsWith("\tHEAD")),
            );

            if (heads.length !== 1) {
              return yield* failure("default branch", "missing HEAD object", true);
            }

            const advertisedCommit = yield* Schema.decodeEffect(ObjectId)(
              Function.pipe(heads[0] ?? "", Str.slice(0, -5)),
            ).pipe(Effect.mapError((cause) => failure("default branch", cause, true)));

            // Pin the advertised object. A clone that holds it needs no fetch, as git's own fetch and Go's
            // module fetcher decide. A branch move during fetch is a refusal, never a different selection.
            const verify = isolated(["rev-parse", "--verify", `${advertisedCommit}^{commit}`]);
            const held = yield* Effect.option(verify);

            const verified = yield* Option.match(held, {
              onSome: Effect.succeed,
              onNone: () =>
                isolated([
                  "fetch",
                  "--no-tags",
                  "--no-recurse-submodules",
                  "--no-write-fetch-head",
                  "--",
                  remote,
                  ref,
                ]).pipe(
                  Effect.mapError((cause) => failure("fetch", cause, true)),
                  Effect.andThen(verify),
                ),
            });

            yield* Effect.annotateCurrentSpan({ fetched: Option.isNone(held) });

            const commit = yield* decode(verified).pipe(
              Effect.map(Str.replace(/\n$/, "")),
              Effect.flatMap(Schema.decodeUnknownEffect(ObjectId)),
              Effect.mapError((cause) => failure("commit", cause, true)),
            );

            // One process lists every path asked. A path not listed is absent.
            const entries = Effect.fnUntraced(function* (files: ReadonlyArray<string>) {
              const listed = yield* decode(
                yield* isolated(["ls-tree", "-z", commit, "--", ...files]),
              );
              const found = new Map<string, Entry>();

              if (listed === "") {
                return found;
              }

              if (!Function.pipe(listed, Str.endsWith("\0"))) {
                return yield* failure("tree", "unterminated record");
              }

              for (const record of Function.pipe(listed, Str.slice(0, -1), Str.split("\0"))) {
                const tab = Function.pipe(record, Str.indexOf("\t"));

                if (Option.isNone(tab)) {
                  return yield* failure("tree", "unexpected record");
                }

                const name = Function.pipe(record, Str.slice(tab.value + 1));

                // A path not asked for, or asked once and listed twice, is not git's answer.
                if (!files.includes(name) || found.has(name)) {
                  return yield* failure("tree", "unexpected path");
                }

                const [mode, type, id] = yield* decodeFields(
                  Function.pipe(record, Str.slice(0, tab.value), Str.split(" ")),
                ).pipe(Effect.mapError((cause) => failure("tree", cause)));

                found.set(name, { mode, type, id });
              }

              return found;
            });

            const entry = (file: string) =>
              entries([file]).pipe(Effect.map((found) => found.get(file) ?? null));

            // A failed read names the object it asked for, such as a blob a partial clone lacks.
            const blob = Effect.fnUntraced(function* (found: Entry) {
              if (found.type !== "blob") {
                return yield* failure("blob", "not a blob");
              }

              return yield* isolated(["cat-file", "blob", found.id]).pipe(
                Effect.mapError((cause) => failure("blob", { object: found.id, cause })),
              );
            });

            const read = Effect.fnUntraced(function* (file: string) {
              const found = yield* entry(file);

              if (found === null) {
                return null;
              }

              return yield* blob(found);
            });

            const file = ".fabrika/fabrika.toml";
            // The settings file is asked last, as the injected laws read the last argument.
            const listed = yield* entries(["fabrika.toml", ".fabrika.jsonc", file]);

            if (listed.has("fabrika.toml")) {
              return yield* RepositoriesError.make({
                reason: ReadFailed.make({ cause: Redacted.make("legacy root settings file") }),
                message: "fabrika.toml moved to .fabrika/fabrika.toml: move it there",
              });
            }

            const document = listed.get(file) ?? null;

            if (document === null && listed.has(".fabrika.jsonc")) {
              return yield* RepositoriesError.make({
                reason: ReadFailed.make({ cause: Redacted.make("legacy-only settings file") }),
                message: ".fabrika.jsonc moved to [review] in .fabrika/fabrika.toml: move it there",
              });
            }

            if (document !== null && (document.type !== "blob" || document.mode === "120000")) {
              return yield* failure("settings", "not a regular file");
            }

            const bytes = document === null ? null : yield* blob(document);
            const body = bytes === null ? null : yield* decode(bytes);

            const documentHash = yield* hash(body === null ? "absent" : body).pipe(
              Effect.mapError((cause) => failure("hash", cause)),
            );

            yield* Effect.annotateCurrentSpan({
              commit,
              branch,
              bytes: bytes?.length ?? 0,
              present: bytes !== null,
            });

            return {
              snapshot: { key, branch, commit, file, text: body, hash: documentHash },
              read,
              resolve: yield* Sources.resolver({
                root,
                person: options.person,
                commit,
                entry,
                read,
              }).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.provideService(Path.Path, path),
              ),
            };
          },
          Effect.mapError((cause) =>
            cause._tag === "RepositoriesError" ? cause : failure("open", cause),
          ),
        ),
      });
    }),
  );
