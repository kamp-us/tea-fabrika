/**
 * The git-binary adapter of `Repository`: it runs `git` on a bare repository through Effect's `ChildProcessSpawner`.
 *
 * **Details**
 *
 * No file of this package imports a Node module, this one included. The app provides the Node spawner and the file system at the top. Every command runs with an environment of `PATH` and a pinned set, so no repository config, hook or inherited `GIT_` variable steers a call. No call reads the text git says on stderr for its meaning: a missing commit is asked first with `cat-file --batch-check`, and a ref that could not be moved is read again with `for-each-ref`. It writes with `hash-object` and `update-ref`. On git 2.44 or newer `rebase` first asks `git replay` for every new commit at once, in a scratch ref of its own, and answers them only when each is exactly what the merge path would write; any other outcome runs the merge path. Only `fetch` reaches a remote, and it runs in a git directory made for the call, so no key of the repository's config acts on it. A credential reaches git there and nowhere else: through git's credential helper, from an extra input descriptor of the one transfer child.
 */
import {
  Array as Arr,
  Clock,
  Config,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Random,
  Result,
  Schema,
} from "effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcessSpawner } from "effect/process";

import * as Commit from "./Commit.ts";
import type { CommitId } from "./CommitId.ts";
import { joined } from "./internal/bytes.ts";
import {
  exec,
  firstText,
  firstTextPastHints,
  lister,
  PINNED,
  runner,
  unavailable,
  unreadable,
  type Keep,
  type Listed,
  type Output,
  type Run,
} from "./internal/command.ts";
import { HELPER, piped, scrubbed, secrets } from "./internal/credential.ts";
import * as Folder from "./internal/folder.ts";
import * as Lookup from "./internal/lookup.ts";
import { byBytes, bytes, OBJECT_ID } from "./internal/object.ts";
import * as Parse from "./internal/parse.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import * as Repository from "./Repository.ts";
import * as Settings from "./Settings.ts";
import * as Tree from "./Tree.ts";

const encoder = new TextEncoder();

const NUL = Uint8Array.of(0);

const exited = (output: Output): Repository.GitUnavailable =>
  unavailable(new Repository.Exited({ code: output.code, stderr: output.stderr }));

// A command whose only good ending is exit code 0.
const succeeded = (output: Output): Effect.Effect<Output, Repository.GitUnavailable> =>
  output.code === 0 ? Effect.succeed(output) : Effect.fail(exited(output));

const stdoutText = (output: Output): Effect.Effect<string, Repository.GitUnavailable> =>
  Effect.fromResult(Parse.lossless(output.stdout));

const lines = (ids: ReadonlyArray<string>): Uint8Array =>
  encoder.encode(ids.map((id) => `${id}\n`).join(""));

// What the repository holds under each id, from one `cat-file --batch-check`: its type, and nothing for an id it lacks.
const held = Effect.fnUntraced(function* (
  run: Run,
  ids: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyMap<string, Parse.Checked>, Repository.GitUnavailable> {
  const output = yield* Effect.flatMap(run(["cat-file", "--batch-check"], lines(ids)), succeeded);

  return yield* Effect.fromResult(Parse.checks(yield* stdoutText(output)));
});

// Every id is a commit the repository holds, asked before any call that names commits, so an exit code of 128 later
// is never a missing commit. A tree, a blob or a tag with that id is not a commit either.
const known = Effect.fnUntraced(function* (run: Run, ids: ReadonlyArray<CommitId>) {
  const checked = yield* held(run, ids);

  for (const id of ids) {
    if (checked.get(id)?.type !== "commit") {
      return yield* new Repository.NoSuchCommit({ id });
    }
  }

  return checked;
});

// The size of each blob, asked of git before any of them is read. A blob that git cannot find is no answer.
const blobSizes = Effect.fnUntraced(function* (run: Run, ids: ReadonlyArray<string>) {
  const checked = yield* held(run, ids);

  for (const id of ids) {
    if (checked.get(id)?.type !== "blob") {
      return yield* unreadable(new Error("git has no blob that a raw entry names"));
    }
  }

  return checked;
});

// A call that reads history fails on a shallow repository, before any answer could be a guess.
const whole = Effect.fnUntraced(function* (run: Run) {
  const output = yield* Effect.flatMap(run(["rev-parse", "--is-shallow-repository"]), succeeded);
  const answer = (yield* stdoutText(output)).trim();

  if (answer === "true") {
    return yield* new Repository.HistoryTooShort();
  }

  if (answer !== "false") {
    return yield* unreadable(new Error("git said neither true nor false"));
  }
});

// Every folder a ref would sit in, shortest first: `refs/heads/a/b` has `refs/heads` and `refs/heads/a`.
const folders = (ref: Ref.RefName): ReadonlyArray<string> => {
  const parts = ref.split("/");

  return parts.slice(1, -1).map((_, at) => parts.slice(0, at + 2).join("/"));
};

// Up to `count` refs at or below `under`, sorted by name: the ref itself first when it exists.
const refsUnder = Effect.fnUntraced(function* (run: Run, under: string, count: number) {
  const output = yield* Effect.flatMap(
    run(["for-each-ref", `--count=${count}`, "--format=%(objectname) %(refname)", under]),
    succeeded,
  );

  return yield* Effect.fromResult(Parse.refIds(yield* stdoutText(output)));
});

// Why `update-ref` failed, read from the repository and never from what git said: the ref is not where the caller said
// it was (`RefMoved`), or another ref is in its way (`RefInTheWay`), else git ended with a code no call reads as an answer.
const failed = Effect.fnUntraced(function* (
  run: Run,
  move: { readonly ref: Ref.RefName; readonly from: Option.Option<CommitId> },
  output: Output,
) {
  // The ref sorts first, then what is below it, so two refs show both.
  const [first, second] = yield* refsUnder(run, move.ref, 2);
  const at = first?.name === move.ref ? first.id : undefined;

  if (at !== Option.getOrUndefined(move.from)) {
    return yield* new Repository.RefMoved({ ref: move.ref, at: Option.fromNullishOr(at) });
  }

  const below = at === undefined ? first : second;

  if (below !== undefined) {
    return yield* new Repository.RefInTheWay({ ref: move.ref, other: below.name });
  }

  for (const folder of folders(move.ref)) {
    const [other] = yield* refsUnder(run, folder, 1);

    if (other?.name === folder) {
      return yield* new Repository.RefInTheWay({ ref: move.ref, other: other.name });
    }
  }

  return yield* exited(output);
});

// The sides of a changed file that hold a blob: a side the file lacks and a submodule's side hold none.
const blobSides = (change: Parse.Change): ReadonlyArray<Parse.Side> =>
  [change.before, change.after].flatMap((side) =>
    side === undefined || Parse.isGitlink(side) ? [] : [side],
  );

// What a listed entry is, as a path's rule needs it: a link is a blob with mode 120000, a submodule a commit.
const entryKind = (entry: Parse.Listed): Lookup.Kind => {
  if (entry.type === "tree") {
    return "folder";
  }

  if (entry.type === "commit") {
    return "submodule";
  }

  return entry.mode === "120000" ? "link" : "file";
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((octet, at) => octet === b[at]);

const kindIn =
  (seen: ReadonlyMap<string, Parse.Listed>): Lookup.At =>
  (path) => {
    const entry = seen.get(path);

    return entry === undefined ? undefined : entryKind(entry);
  };

// The id a command printed alone on a line, as one object's id.
const printedId = (output: Output): Effect.Effect<string, Repository.GitUnavailable> => {
  const id = new TextDecoder().decode(output.stdout).trim();

  return OBJECT_ID.test(id)
    ? Effect.succeed(id)
    : Effect.fail(unreadable(new Error("git printed no object id")));
};

// The name that the folder of a fetch, or of a merge on git before 2.40, starts with. The sweep removes only folders with this name.
const FETCH_FOLDER = "kalfa-fetch-";

// What a fetch and a merge need beside the repository's own runner: the file system for the folder that a fetch, and a merge on git before 2.40, make, their
// runners for a git directory they name, and how long the folder's removal may take.
interface Disk {
  readonly fs: FileSystem.FileSystem;
  readonly runIn: (path: string, extra?: Record<string, string>) => Run;
  // The runner of every merge: it starts in `/`, and leaves git's hint about graft files out of the stderr it keeps. Git before 2.41 ignores
  // `GIT_ATTR_SOURCE` and, in a repository that does not say it is bare, reads the `.gitattributes` of the folder it starts in.
  readonly merge: (path: string, extra?: Record<string, string>) => Run;
  // The transfer's runner for the fresh directory: `GIT_ASKPASS` set to nothing, `fd3` on descriptor 3 when it has bytes, and its stderr kept as `keep` says.
  readonly transfer: (
    path: string,
    fd3: Uint8Array | undefined,
    keep: Keep,
    extra: Record<string, string>,
  ) => Run;
  readonly kill: Duration.Duration;
}

// The most memory git may ask for at once in a strict fetch: it ends with a code that is not 0 when an object needs more. git does not document the variable,
// so a law with real git holds that it is obeyed. A file over git's `core.bigFileThreshold` (512 MiB) is read in pieces, needs no such allocation and passes.
const ALLOC_LIMIT = "256m";

// How many threads git resolves an incoming pack with in a strict fetch: each holds objects of its own, so one keeps the memory from growing with the machine's cores.
const PACK_THREADS = "1";

// The two bound one allocation and how many threads make them, not the process: with both, git 2.43.0 was measured at up to 1.3 GiB in its check of packs of 250 MiB
// objects, and 0.5 GiB in the transfer. So a caller bounds the memory of the process as well.

// What git's environment holds beside the ordinary, for each command that can read what a strict fetch brought.
const STRICT_ENV = { GIT_ALLOC_LIMIT: ALLOC_LIMIT };

// What each command that indexes or checks the incoming pack is given in a strict fetch. `git fetch` hands a `-c` on to the `index-pack` it starts.
const STRICT_PINS = ["-c", `pack.threads=${PACK_THREADS}`];

// The prefix the transfer's refs are written under, in the git directory made for the call and nowhere else.
const SCRATCH = "refs/fetched/";

// What the transfer is given on its command line, so no config acts on it: only a local path or an `https` URL, and one pack, never loose objects.
const TRANSFER_PINS = [
  "protocol.allow=never",
  "protocol.file.allow=always",
  "protocol.https.allow=always",
  "transfer.unpackLimit=1",
  // A `.rev` beside each pack, as git 2.41 and later write by default, so every machine moves the same three files.
  "pack.writeReverseIndex=true",
  // Plain `http` is let through here, and `Remote.Url` takes it only for `127.0.0.1` and `[::1]`.
  "protocol.http.allow=always",
].flatMap((pin) => ["-c", pin]);

// The credential helper for one transfer: the reset clears any helper above it, then ours.
const HELPER_PINS = ["-c", "credential.helper=", "-c", `credential.helper=${HELPER}`];

const TRANSFER_FLAGS = [
  "fetch",
  "--quiet",
  "--no-tags",
  "--no-write-fetch-head",
  "--no-recurse-submodules",
  "--update-shallow",
  "--no-auto-gc",
  "--no-auto-maintenance",
  "--no-write-commit-graph",
];

// What `rev-parse` is asked in the repository before a transfer: whether it is shallow, its hash format, its git directory and its object folder.
const PROBE = [
  "rev-parse",
  "--is-shallow-repository",
  "--show-object-format",
  "--absolute-git-dir",
  "--path-format=absolute",
  "--git-path",
  "objects",
];

interface Probed {
  readonly format: "sha1" | "sha256";
  readonly gitDir: string;
  readonly objects: string;
}

// The four lines of the probe. A shallow repository fails before anything else is read: its cut is not known to a fresh directory.
const probed = Effect.fnUntraced(function* (
  run: Run,
): Effect.fn.Return<Probed, Repository.GitUnavailable | Repository.HistoryTooShort> {
  const [shallow, format, gitDir, objects, end, ...more] = (yield* stdoutText(
    yield* Effect.flatMap(run(PROBE), succeeded),
  )).split("\n");

  if (
    end !== "" ||
    more.length > 0 ||
    (shallow !== "true" && shallow !== "false") ||
    (format !== "sha1" && format !== "sha256") ||
    gitDir === undefined ||
    gitDir === "" ||
    objects === undefined ||
    objects === ""
  ) {
    return yield* unreadable(
      new Error("git answered the four questions of a fetch in another form"),
    );
  }

  if (shallow === "true") {
    return yield* new Repository.HistoryTooShort();
  }

  return { format, gitDir, objects };
});

// The name of a ref in the remote, from its scratch name.
const unscratch = (name: Ref.RefName): Result.Result<Ref.RefName, Repository.GitUnavailable> =>
  Result.mapError(Schema.decodeUnknownResult(Ref.RefName)(name.slice(SCRATCH.length)), () =>
    unreadable(new Error("a scratch ref holds no name of the remote's")),
  );

const isRefNotCommit = Schema.is(Repository.RefNotCommit);

// What `for-each-ref` printed of the scratch refs, as the remote's refs. A ref at a tag fails naming the remote's ref, never the scratch one.
const fetchedRefs = (
  output: string,
): Result.Result<ReadonlyArray<Ref.Ref>, Repository.RefNotCommit | Repository.GitUnavailable> =>
  Result.gen(function* () {
    const parsed = Parse.refs(output);

    if (Result.isFailure(parsed)) {
      const error = parsed.failure;

      if (isRefNotCommit(error)) {
        return yield* Result.fail(
          new Repository.RefNotCommit({ ref: yield* unscratch(error.ref), points: error.points }),
        );
      }

      return yield* Result.fail(error);
    }

    return yield* Result.all(
      parsed.success.map((each) =>
        Result.map(unscratch(each.name), (name) => new Ref.Ref({ name, commit: each.commit })),
      ),
    );
  });

// Fails when git's own checks refuse an object of a pack in the fresh directory, as `git fetch` does not: it takes a tree with a `.git` entry, and `fetch.fsckObjects`
// does not reach a bundle on every git. `--verify` reads the pack and writes no file. A name that git's transfer left half-written is no pack, and `stow` never moves it.
const checkPacks = Effect.fnUntraced(function* (
  disk: Disk,
  there: Run,
  fresh: string,
  url: Remote.Url,
): Effect.fn.Return<void, Remote.FetchFailed | Repository.GitUnavailable> {
  const packs = `${fresh}/objects/pack`;
  const names = yield* Effect.mapError(disk.fs.readDirectory(packs), unreadable);

  for (const name of names.filter((each) => /^pack-.+\.pack$/.test(each)).toSorted()) {
    const output = yield* there([
      ...STRICT_PINS,
      "index-pack",
      "--strict",
      "--verify",
      `${packs}/${name}`,
    ]);

    if (output.code !== 0) {
      return yield* new Remote.FetchFailed({ url, code: output.code, stderr: output.stderr });
    }
  }
});

// The pack the transfer left in its own object folder moves into the repository's: its `.pack`, its `.rev` if git wrote one, and its `.idx` last,
// since git finds a pack by its `.idx`, so a reader never sees half of one. A half-written `tmp_pack_*` is no pack, and stays to be removed.
// `make` runs it once, after the read answered, outside the remote limit and with interrupts held off, so no fetch is cut between its files.
const stow = Effect.fnUntraced(function* (fs: FileSystem.FileSystem, from: string, into: string) {
  const packs = `${from}/objects/pack`;
  const names = yield* fs.readDirectory(packs);

  const stems = new Set(
    names.flatMap((name) =>
      /^pack-.+\.(?:pack|rev|idx)$/.test(name) ? [name.replace(/\.[^.]+$/, "")] : [],
    ),
  );

  for (const stem of [...stems].toSorted()) {
    for (const kind of ["pack", "rev", "idx"]) {
      if (names.includes(`${stem}.${kind}`)) {
        yield* fs.rename(`${packs}/${stem}.${kind}`, `${into}/pack/${stem}.${kind}`);
      }
    }
  }
}, Effect.mapError(unreadable));

// What `git replay` reads from a repository's own config or from the machine, written out so no config steers it: the encoding of the commits it writes and of their
// messages, and, from git 2.53, whether it moves the ref itself (the default, which prints nothing) or prints the move for us to read. A `-c` beats the repository's
// config, and git 2.44 to 2.52 ignore a key they do not know, so one command line serves every version.
const REPLAY_PINS = [
  "i18n.commitEncoding=UTF-8",
  "i18n.logOutputEncoding=UTF-8",
  "replay.refAction=print",
].flatMap((pin) => ["-c", pin]);

// The prefix of the scratch ref one rebase makes for `replay --advance`, and removes before it answers.
const REBASE_REFS = "refs/kalfa/rebase/";

// What `merge-tree` is asked for: the merged tree written, and each conflicting path once, with no message.
const MERGE = ["merge-tree", "--write-tree", "--no-messages", "--name-only", "-z"];

// What the open learned: git's version, and the full path git printed of its git directory, or none when that cannot be read back.
interface Opened {
  readonly version: Parse.Version;
  readonly gitDir: Option.Option<string>;
}

const calls = (
  run: Run,
  list: Listed,
  settings: Settings.Settings,
  { version, gitDir }: Opened,
  disk: Disk,
  runWith: (extra: Record<string, string>) => Run,
): Repository.Raw => {
  const { limits } = settings;

  // The folder of one fetch, or of one merge on git before 2.40, inside the repository's git directory so each move out of it is a rename on one file system. It is released after
  // every ending, bounded by `limits.kill`, and a removal that fails or hangs never replaces what the call answered. Not `makeTempDirectoryScoped`,
  // whose release can be neither bounded nor dropped.
  const folder = (gitDir: string) =>
    Effect.acquireRelease(
      Effect.mapError(
        disk.fs.makeTempDirectory({ directory: gitDir, prefix: FETCH_FOLDER }),
        unreadable,
      ),
      (dir) => Effect.ignore(Effect.timeout(disk.fs.remove(dir, { recursive: true }), disk.kill)),
    );

  // The older way, for git 2.39, which has no `--merge-base` and finds the base in the two sides' history. A graft file made for the call says what
  // the parents of the three commits are, and git reads that in place of their own: the base has none, so nothing of its past is walked, and each side has the
  // base alone. Git is given the asked ids, so a file it moves aside is named by them, and nothing is written but the merged tree.
  // `GIT_SHALLOW_FILE` set to nothing keeps a shallow repository's own cuts from replacing these parents.
  // Git 2.39 prints a hint about graft files before anything else, and reads no setting before it that would stop it, so the runner drops it.
  const mergeByGraft = Effect.fnUntraced(function* (
    path: string,
    mergeBase: CommitId,
    ours: CommitId,
    theirs: CommitId,
  ) {
    const grafts = `${yield* folder(path)}/grafts`;
    const sides = [...new Set([ours, theirs])].filter((side) => side !== mergeBase);

    yield* Effect.mapError(
      disk.fs.writeFileString(
        grafts,
        [mergeBase, ...sides.map((side) => `${side} ${mergeBase}`)]
          .map((line) => `${line}\n`)
          .join(""),
      ),
      unreadable,
    );

    return yield* disk.merge(path, { GIT_GRAFT_FILE: grafts, GIT_SHALLOW_FILE: "" })([
      ...MERGE,
      ours,
      theirs,
    ]);
  }, Effect.scoped);

  // The objects of commits whose sizes are within `limits.bytes`, read with one `cat-file --batch`.
  const objects = Effect.fnUntraced(function* (ids: ReadonlyArray<CommitId>) {
    const checked = yield* known(run, ids);

    for (const id of ids) {
      if ((checked.get(id)?.size ?? 0) > limits.bytes) {
        return yield* new Repository.TooLarge({ id, most: limits.bytes });
      }
    }

    const output = yield* Effect.flatMap(run(["cat-file", "--batch"], lines(ids)), succeeded);

    return yield* Effect.fromResult(Parse.commits(output.stdout));
  });

  // The commits are known, and then the files they differ in, from the raw list of `diff-tree`, read only as far as the files limit.
  const entries = Effect.fnUntraced(function* (from: CommitId, to: CommitId) {
    yield* known(run, [from, to]);

    const raw = yield* Effect.flatMap(
      list(["diff-tree", "-r", "-z", "--no-renames", from, to], limits.files),
      succeeded,
    );

    return yield* Effect.fromResult(Parse.changes(raw.stdout));
  });

  // The size of each file's blobs, asked of git before any content is read. A submodule holds no blob, and a file made a
  // submodule still holds one on its file side.
  const withinSize = Effect.fnUntraced(function* (changed: ReadonlyArray<Parse.Change>) {
    const blobs = [...new Set(changed.flatMap(blobSides).map((side) => side.id))];
    const sizes =
      blobs.length === 0 ? new Map<string, Parse.Checked>() : yield* blobSizes(run, blobs);
    const bytes = changed
      .flatMap(blobSides)
      .reduce((total, side) => total + (sizes.get(side.id)?.size ?? 0), 0);

    if (bytes > limits.diff) {
      return yield* new Repository.DiffTooLarge({ most: limits.diff });
    }
  });

  // The patch of the two commits, with no context lines. Its size is bounded by the limits, so it is read whole. Two settings
  // of a repository, or of the machine, make git print a text edit as `Binary files differ`, which would change the patch id and
  // the diff: a file over `core.bigFileThreshold`, and a file an attributes file marks binary. The threshold is set above the
  // content limit, which no changed file passes, and the attributes file is none.
  const patchBytes = (from: CommitId, to: CommitId) =>
    Effect.flatMap(
      run([
        "-c",
        `core.bigFileThreshold=${limits.diff + 1}`,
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
        from,
        to,
      ]),
      succeeded,
    );

  // The folders on the way to each path, top down and each listed once with `ls-tree -z`, and what each part of each path is in
  // them. No path ever reaches git, so no pathspec, quoting or path config acts. A walk ends at the first part that is missing or is
  // not a folder, and a part is matched to a listed name by its bytes.
  const descend = Effect.fnUntraced(function* (top: string, paths: ReadonlyArray<string>) {
    const folders = new Map<string, ReadonlyArray<Parse.Listed>>();
    const seen = new Map<string, Parse.Listed>();

    for (const path of paths) {
      let folder = "";
      let tree = top;

      for (const part of path.split("/")) {
        const listed =
          folders.get(folder) ??
          (yield* Effect.flatMap(run(["ls-tree", "-z", tree]), succeeded).pipe(
            Effect.flatMap((printed) => Effect.fromResult(Parse.listing(printed.stdout))),
            Effect.tap((entries) => Effect.sync(() => folders.set(folder, entries))),
          ));

        const wanted = encoder.encode(part);
        const entry = listed.find((each) => sameBytes(each.name, wanted));
        const so = folder === "" ? part : `${folder}/${part}`;

        if (entry === undefined) {
          break;
        }

        seen.set(so, entry);

        if (entryKind(entry) !== "folder") {
          break;
        }

        folder = so;
        tree = entry.id;
      }
    }

    return { folders, seen };
  });

  return {
    readCommit: Effect.fnUntraced(function* (id) {
      const [commit] = yield* objects([id]);

      return commit ?? (yield* new Repository.NoSuchCommit({ id }));
    }),
    readRefs: Effect.fnUntraced(function* (under: Ref.RefName) {
      const output = yield* Effect.flatMap(
        run([
          "for-each-ref",
          `--count=${limits.refs + 1}`,
          "--format=%(objectname) %(objecttype) %(symref) %(refname)",
          under,
        ]),
        succeeded,
      );

      const refs = yield* Effect.fromResult(Parse.refs(yield* stdoutText(output)));

      return refs.length > limits.refs
        ? yield* new Repository.TooMany({ limit: "refs", most: limits.refs })
        : refs;
    }),
    walk: Effect.fnUntraced(function* ({ include, exclude }) {
      yield* known(run, [...include, ...exclude]);
      yield* whole(run);

      const output = yield* Effect.flatMap(
        run([
          "rev-list",
          "--topo-order",
          "--reverse",
          `--max-count=${limits.commits + 1}`,
          ...include,
          ...(exclude.length === 0 ? [] : ["--not", ...exclude]),
        ]),
        succeeded,
      );

      const listed = yield* Effect.fromResult(Parse.ids(yield* stdoutText(output)));

      if (listed.length > limits.commits) {
        return yield* new Repository.TooMany({ limit: "commits", most: limits.commits });
      }

      return listed.length === 0 ? [] : yield* objects(listed);
    }),
    mergeBases: Effect.fnUntraced(function* (a, b) {
      yield* known(run, [a, b]);
      yield* whole(run);
      const output = yield* run(["merge-base", "--all", a, b]);

      // Exit 1 with nothing printed is git's way to say the two share no history.
      if (output.code === 1 && output.stdout.length === 0) {
        return [];
      }

      const bases = yield* Effect.fromResult(
        Parse.ids(yield* stdoutText(yield* succeeded(output))),
      );

      return bases.length > limits.commits
        ? yield* new Repository.TooMany({ limit: "commits", most: limits.commits })
        : bases.toSorted();
    }),
    isAncestor: Effect.fnUntraced(function* (ancestor, descendant) {
      yield* known(run, [ancestor, descendant]);
      yield* whole(run);
      const output = yield* run(["merge-base", "--is-ancestor", ancestor, descendant]);

      // Exit 0 is yes and exit 1 is no. Any other code is no answer, never a no.
      if (output.code === 1) {
        return false;
      }

      yield* succeeded(output);

      return true;
    }),
    patchId: Effect.fnUntraced(function* (from, to) {
      const changed = yield* entries(from, to);

      if (changed.length === 0) {
        return Option.none();
      }

      yield* withinSize(changed);

      // Two commands one after the other and never a pipe: a pipe's exit code is the last command's only, so a `diff-tree`
      // that failed would hand `patch-id` nothing, and nothing would read as no change.
      const patch = yield* patchBytes(from, to);
      const printed = yield* Effect.flatMap(
        run(["patch-id", "--verbatim"], patch.stdout),
        succeeded,
      );

      return Option.some(yield* Effect.fromResult(Parse.patchId(yield* stdoutText(printed))));
    }),
    readFile: Effect.fnUntraced(function* (commit, path) {
      yield* known(run, [commit]);

      const { seen } = yield* descend(commit, [path]);

      yield* Effect.fromResult(Lookup.find(path, kindIn(seen)));

      const file = seen.get(path);

      if (file === undefined) {
        return Option.none();
      }

      const size = (yield* blobSizes(run, [file.id])).get(file.id)?.size ?? 0;

      if (size > limits.blob) {
        return yield* new Repository.FileTooLarge({ path, most: limits.blob });
      }

      const content = (yield* Effect.flatMap(run(["cat-file", "blob", file.id]), succeeded)).stdout;

      // git says how many bytes the blob holds, and `cat-file blob` must print exactly that many, never fewer or more.
      if (content.length !== size) {
        return yield* unreadable(new Error("cat-file printed a blob of another size than it said"));
      }

      return Option.some(content);
    }),
    readFiles: Effect.fnUntraced(function* (commit, paths) {
      yield* known(run, [commit]);

      const sorted = [...new Set(paths)].toSorted(byBytes);
      const { seen } = yield* descend(commit, sorted);

      for (const path of sorted) {
        yield* Effect.fromResult(Lookup.find(path, kindIn(seen)));
      }

      const files = sorted.flatMap((path) => {
        const id = seen.get(path)?.id;

        return id === undefined ? [] : [{ path, id }];
      });

      if (files.length === 0) {
        return new Map();
      }

      // One content can be at many paths, and git is asked for it once.
      const ids = [...new Set(files.map((file) => file.id))];
      const sizes = yield* blobSizes(run, ids);
      const large = files.find((file) => (sizes.get(file.id)?.size ?? 0) > limits.blob);

      if (large !== undefined) {
        return yield* new Repository.FileTooLarge({ path: large.path, most: limits.blob });
      }

      const output = yield* Effect.flatMap(run(["cat-file", "--batch"], lines(ids)), succeeded);
      const read = yield* Effect.fromResult(Parse.blobs(output.stdout));

      // Git must print each blob it was asked for in turn, with as many bytes as it said, and nothing else.
      if (
        read.length !== ids.length ||
        !read.every(({ id, body }, at) => id === ids[at] && body.length === sizes.get(id)?.size)
      ) {
        return yield* unreadable(new Error("cat-file printed other blobs than it was asked for"));
      }

      const contents = new Map(read.map(({ id, body }) => [id, body]));

      // Each path gets a copy of its own, so none keeps the whole output or another path's bytes.
      return new Map(
        files.flatMap(({ path, id }) => {
          const body = contents.get(id);

          return body === undefined ? [] : [[path, body.slice()] as const];
        }),
      );
    }),
    diff: Effect.fnUntraced(function* (from, to) {
      const changed = yield* entries(from, to);

      if (changed.length === 0) {
        return [];
      }

      // A submodule has a commit and no file, so it has no lines: the first one in the raw list is named before any size is asked.
      const submodule = changed.find((each) => each.gitlink);

      if (submodule !== undefined) {
        return yield* new Repository.NotAFile({ path: submodule.path, holds: "submodule" });
      }

      yield* withinSize(changed);

      const contents = yield* Effect.fromResult(
        Parse.patch(changed, (yield* patchBytes(from, to)).stdout),
      );

      return yield* Effect.fromResult(Parse.files(Arr.zip(changed, contents)));
    }),
    editTree: Effect.fnUntraced(function* (base, changes) {
      // The commit and its tree are asked in one command: no `rev-parse`, and no reading of a commit to find its tree.
      const checked = yield* held(run, [base, `${base}^{tree}`]);

      if (checked.get(base)?.type !== "commit") {
        return yield* new Repository.NoSuchCommit({ id: base });
      }

      const root = [...checked].find(([, each]) => each.type === "tree")?.[0] ?? "";

      const rootTree = yield* Effect.fromResult(
        Result.mapError(Schema.decodeUnknownResult(Tree.TreeId)(root), () =>
          unreadable(new Error("git named no tree for a commit")),
        ),
      );

      if (changes.size === 0) {
        return rootTree;
      }

      const paths = [...changes.keys()].toSorted(byBytes);
      const { folders, seen } = yield* descend(base, paths);
      yield* Effect.fromResult(Lookup.check(changes, kindIn(seen)));

      // Each new content is written as the bytes it is, in path order, with no filter and no path: only now, since a refused edit writes nothing.
      const after = new Map<string, string>();

      for (const path of paths) {
        const change = changes.get(path);

        if (change === "absent") {
          after.set(path, change);
        } else if (change !== undefined) {
          const printed = yield* Effect.flatMap(
            run(["hash-object", "-t", "blob", "-w", "--no-filters", "--stdin"], change),
            succeeded,
          );

          after.set(path, yield* printedId(printed));
        }
      }

      // Every folder above a changed path is made again, the deepest first, from its own listing: a folder whose entries come out the same keeps its id.
      const above = new Set(["", ...paths.flatMap((path) => Folder.above(path))]);

      const depth = (folder: string): number => (folder === "" ? 0 : folder.split("/").length);
      const made = new Map<string, string | undefined>();

      for (const folder of [...above].toSorted((a, b) => depth(b) - depth(a) || byBytes(a, b))) {
        const listed = folders.get(folder);
        const lines = Folder.lines(folder, listed, after, made);

        if (
          listed !== undefined &&
          Folder.same(
            lines,
            listed.map((each) => each.line),
          )
        ) {
          continue;
        }

        if (lines.length === 0 && folder !== "") {
          made.set(folder, undefined);
          continue;
        }

        const printed = yield* Effect.flatMap(
          run(["mktree", "-z"], joined(lines.flatMap((line) => [line, NUL]))),
          succeeded,
        );

        made.set(folder, yield* printedId(printed));
      }

      const top = made.get("");

      return top === undefined
        ? rootTree
        : yield* Effect.fromResult(
            Result.mapError(Schema.decodeUnknownResult(Tree.TreeId)(top), () =>
              unreadable(new Error("git printed no tree id")),
            ),
          );
    }),
    writeCommit: Effect.fnUntraced(function* (commit) {
      const checked = yield* held(run, [commit.tree, ...commit.parents]);

      if (checked.get(commit.tree)?.type !== "tree") {
        return yield* new Repository.NoSuchTree({ id: commit.tree });
      }

      for (const parent of commit.parents) {
        if (checked.get(parent)?.type !== "commit") {
          return yield* new Repository.NoSuchCommit({ id: parent });
        }
      }

      // The same bytes the memory adapter hashes, so one commit has one id in both.
      const output = yield* Effect.flatMap(
        run(["hash-object", "-t", "commit", "-w", "--stdin"], bytes(commit)),
        succeeded,
      );

      const [id, ...more] = yield* Effect.fromResult(Parse.ids(yield* stdoutText(output)));

      if (id === undefined || more.length > 0) {
        return yield* unavailable(
          new Repository.Unreadable({ cause: new Error("git printed no single commit id") }),
        );
      }

      return new Commit.Commit({ ...commit, id });
    }),
    mergeTrees: Effect.fnUntraced(function* ({ mergeBase, ours, theirs }) {
      yield* known(run, [mergeBase, ours, theirs]);

      if (Option.isNone(gitDir)) {
        return yield* unreadable(new Error("git printed no path of its directory to merge in"));
      }

      const output = yield* takesMergeBase(version)
        ? disk.merge(gitDir.value)([...MERGE, `--merge-base=${mergeBase}`, ours, theirs])
        : mergeByGraft(gitDir.value, mergeBase, ours, theirs);

      // Exit 0 is a clean merge, which prints the tree alone. Exit 1 is a conflict, which prints the tree and then each path.
      if (output.code !== 0 && output.code !== 1) {
        return yield* exited(output);
      }

      const { tree, paths } = yield* Effect.fromResult(Parse.mergeTree(yield* stdoutText(output)));
      const [first, ...rest] = paths;

      if (output.code === 0) {
        return tree;
      }

      return first === undefined
        ? yield* unavailable(
            new Repository.Unreadable({ cause: new Error("a conflict named no path") }),
          )
        : yield* new Repository.Conflict({ paths: [first, ...rest] });
    }),
    // Every new commit at once, with one `git replay`, or none and the merge path runs. Each step runs only when the one before it passed; a command that
    // ends with another code than 0, or prints another text than the one expected, is none. A git that will not start is a failure, as in every call.
    rebase: ({ onto, commits, committer }) =>
      Effect.scoped(
        Effect.gen(function* () {
          if (!canReplay(version)) {
            return Option.none();
          }

          const digits = [
            yield* Random.nextIntBetween(0, 0xffff_ffff),
            yield* Random.nextIntBetween(0, 0xffff_ffff),
          ];

          const ref = Schema.decodeUnknownSync(Ref.RefName)(
            `${REBASE_REFS}${digits.map((digit) => digit.toString(16).padStart(8, "0")).join("")}`,
          );

          // The ref is made where `onto` is, and must not exist. It is removed after every ending, bounded by `limits.kill`, and a removal that fails or hangs never
          // replaces what the call answered. A create that git refused made nothing, so nothing is removed.
          const made = yield* Effect.acquireRelease(
            Effect.map(
              run(["update-ref", "--no-deref", ref, onto, "0".repeat(onto.length)]),
              (created) => created.code === 0,
            ),
            (created) =>
              created
                ? Effect.ignore(
                    Effect.timeout(run(["update-ref", "--no-deref", "-d", ref]), disk.kill),
                  )
                : Effect.void,
          );

          if (!made) {
            return Option.none();
          }

          const replayed = yield* runWith({
            GIT_COMMITTER_NAME: committer.name,
            GIT_COMMITTER_EMAIL: committer.email,
            GIT_COMMITTER_DATE: `@${committer.at.seconds} ${committer.at.offset}`,
          })([
            ...REPLAY_PINS,
            "replay",
            "--advance",
            ref,
            `^${Arr.headNonEmpty(commits).parent}`,
            Arr.lastNonEmpty(commits).commit.id,
          ]);

          const printed = Result.getOrUndefined(Parse.lossless(replayed.stdout));
          const line =
            replayed.code === 0 && printed !== undefined
              ? Parse.update(printed, ref)
              : Option.none();

          // Our ref, moved from `onto`, to one new commit.
          if (Option.isNone(line) || line.value.old !== onto) {
            return Option.none();
          }

          // The new commits are those the new tip reaches that `onto` does not, as many as the own commits: a commit replay dropped (git 2.54 drops one that
          // becomes empty) or added is the merge path's to make.
          const listed = yield* run([
            "rev-list",
            "--reverse",
            "--topo-order",
            `--max-count=${commits.length + 1}`,
            line.value.new,
            "--not",
            onto,
          ]);

          const ids =
            listed.code === 0
              ? Result.getOrUndefined(Result.flatMap(Parse.lossless(listed.stdout), Parse.ids))
              : undefined;

          if (ids === undefined || ids.length !== commits.length) {
            return Option.none();
          }

          // Sizes first, so no object past the limit is read whole. A command that ends with another code than 0, or prints what is not read, is none.
          const checked = yield* run(["cat-file", "--batch-check"], lines(ids));

          const sizes =
            checked.code === 0
              ? Result.getOrUndefined(Result.flatMap(Parse.lossless(checked.stdout), Parse.checks))
              : undefined;

          if (sizes === undefined) {
            return Option.none();
          }

          if (
            ids
              .map((id) => sizes.get(id))
              .some(
                (each) => each === undefined || each.type !== "commit" || each.size > limits.bytes,
              )
          ) {
            return Option.none();
          }

          const batched = yield* run(["cat-file", "--batch"], lines(ids));
          const read =
            batched.code === 0 ? Result.getOrUndefined(Parse.batch(batched.stdout)) : undefined;

          if (read === undefined || read.length !== ids.length) {
            return Option.none();
          }

          // Each must be byte for byte what `writeCommit` writes: its own tree as replay made it, the one before as parent (`onto` for the first), the old author and
          // message, and our committer. Replay copies extra headers, drops a message's leading blank lines and writes the committer the way git's ident does, so
          // any of those is a commit the merge path would not write.
          const same = Arr.zip(commits, read).every(
            ([own, entry], i) =>
              entry.commit.id === ids[i] &&
              sameBytes(
                entry.body,
                bytes({
                  tree: entry.commit.tree,
                  parents: [ids[i - 1] ?? onto],
                  author: own.commit.author,
                  committer,
                  message: own.commit.message,
                }),
              ),
          );

          const answer = read.map((entry) => entry.commit);

          return same && Arr.isReadonlyArrayNonEmpty(answer) ? Option.some(answer) : Option.none();
        }),
      ),
    remoteUrl: Effect.fnUntraced(function* (remote) {
      if (Predicate.isTagged(remote, "Url")) {
        return remote.url;
      }

      // Nothing else of the config is read for a fetch, so the URL is the configured text exactly: no `insteadOf` applies.
      const output = yield* run(["config", "--null", "--get-all", `remote.${remote.name}.url`]);

      if (output.code === 1) {
        return yield* new Remote.NoSuchRemote({ remote: remote.name });
      }

      const printed = yield* stdoutText(yield* succeeded(output));
      const [first, ...others] = printed.split("\0");

      // Each value ends with a NUL byte, so the last piece is empty.
      if (first === undefined || others.at(-1) !== "") {
        return yield* unreadable(new Error("git printed a remote's URLs in another form"));
      }

      if (others.length > 1) {
        return yield* new Remote.BadRemoteUrl({ remote: remote.name, reason: "several" });
      }

      return yield* Effect.mapError(
        Effect.fromResult(Schema.decodeUnknownResult(Remote.Url)(first)),
        () => new Remote.BadRemoteUrl({ remote: remote.name, reason: "refused" }),
      );
    }),
    // The transfer runs in a fresh git directory made for the call, with its own object folder that borrows the repository's, so no key of the
    // repository's config acts on it and nothing but a whole pack, renamed in by `make` after a good answer, ever lands in the repository.
    fetch: ({ url, under, credential, strict }) =>
      Effect.gen(function* () {
        const { format, gitDir, objects } = yield* probed(run);
        const dir = yield* folder(gitDir);
        const fresh = `${dir}/fetch.git`;
        const extra: Record<string, string> = strict ? STRICT_ENV : {};
        const there = disk.runIn(fresh, extra);

        yield* Effect.flatMap(
          there(["init", "--bare", "--quiet", "--template=", `--object-format=${format}`]),
          succeeded,
        );
        yield* Effect.mapError(
          disk.fs.writeFileString(`${fresh}/objects/info/alternates`, `${objects}\n`),
          unreadable,
        );

        // What a credential needs: the bytes for descriptor 3, git's stderr scrubbed of its values as it arrives, and the helper that reads the descriptor.
        const secret = Option.map(credential, (each) => ({
          bytes: piped(url, each),
          keep: scrubbed(secrets(each), limits.bytes),
        }));

        // `GIT_ASKPASS` set to nothing, so git never prompts. The refspec is a glob, so it matches `<under>-2` too, which the read back leaves out.
        const moved = yield* (
          disk
            .transfer(
              fresh,
              Option.getOrUndefined(Option.map(secret, (each) => each.bytes)),
              Option.match(secret, {
                onNone: () => firstText(limits.bytes),
                onSome: (each) => each.keep,
              }),
              extra,
            )([
              ...TRANSFER_PINS,
              ...(strict ? STRICT_PINS : []),
              ...(Option.isSome(secret) ? HELPER_PINS : []),
              ...TRANSFER_FLAGS,
              "--",
              url,
              `+${under}*:${SCRATCH}${under}*`,
            ])
            // The bytes are zeroed when the child is gone, after every ending.
            .pipe(
              Effect.ensuring(Effect.sync(() => Option.map(secret, (each) => each.bytes.fill(0)))),
            )
        );

        // With a credential, `moved.stderr` was scrubbed as git printed it, so it never held a value.
        if (moved.code !== 0) {
          return yield* new Remote.FetchFailed({ url, code: moved.code, stderr: moved.stderr });
        }

        yield* whole(there);

        const printed = yield* Effect.flatMap(
          there([
            "for-each-ref",
            `--count=${limits.refs + 1}`,
            "--format=%(objectname) %(objecttype) %(symref) %(refname)",
            `${SCRATCH}${under}`,
          ]),
          succeeded,
        );

        const refs = yield* Effect.fromResult(fetchedRefs(yield* stdoutText(printed)));

        if (refs.length > limits.refs) {
          return yield* new Repository.TooMany({ limit: "refs", most: limits.refs });
        }

        // Last, so nothing is checked for a fetch that fails without strict: it also fails with it.
        if (strict) {
          yield* checkPacks(disk, there, fresh, url);
        }

        return { refs, stow: stow(disk.fs, fresh, objects) };
      }),
    moveRef: Effect.fnUntraced(function* (move) {
      yield* known(run, [move.to]);

      // `--no-deref` replaces a symbolic ref with a plain one and never moves its target. An id of zeros means the ref must not exist.
      const output = yield* run([
        "update-ref",
        "--no-deref",
        move.ref,
        move.to,
        Option.getOrElse(move.from, () => "0".repeat(move.to.length)),
      ]);

      if (output.code !== 0) {
        return yield* failed(run, move, output);
      }
    }),
  };
};

// How one sweep ended, on its span: it went through the listing, the git directory could not be listed, `limits.kill` cut it,
// or git printed no git directory it could use.
type Ended = "swept" | "unlisted" | "cut" | "skipped";

// What a sweep has done so far: how many folders it removed and how many removals failed.
interface Tally {
  readonly removed: number;
  readonly failed: number;
}

const NOTHING_YET: Tally = { removed: 0, failed: 0 };

// Whether what `lstat` found is a folder this adapter left behind: a folder by its own `lstat`, never a link, whose mtime is `stale` old or older, as git's
// `prune` reads a temporary file. An entry with no mtime is no leftover. A clock that moved back makes a folder younger, never older.
const isLeftover = (info: FileSystem.File.Info, stale: Duration.Duration, now: number): boolean =>
  info.type === "Directory" &&
  Option.exists(info.mtime, (mtime) => now - mtime.getTime() >= Duration.toMillis(stale));

// Removes each `kalfa-fetch-*` folder of the git directory that is `stale` old or older, as a layer opens. It never fails and never waits past `kill`: a failure is
// counted or named by `kalfa.git.ended` on its span first, then dropped, and what a cut leaves is found by the next open. The span holds counts and how it ended,
// never a path, a name or an error's text.
const sweep = Effect.fn("git.sweep")(function* (
  fs: FileSystem.FileSystem,
  gitDir: Option.Option<string>,
  stale: Duration.Duration,
  kill: Duration.Duration,
): Effect.fn.Return<void> {
  const ended = (outcome: Ended) => Effect.annotateCurrentSpan({ "kalfa.git.ended": outcome });

  if (Option.isNone(gitDir)) {
    return yield* ended("skipped");
  }

  const dir = gitDir.value;

  const counted = (tally: Tally) =>
    Effect.as(
      Effect.annotateCurrentSpan({
        "kalfa.git.removed": tally.removed,
        "kalfa.git.failed": tally.failed,
      }),
      tally,
    );

  const through = Effect.gen(function* () {
    yield* counted(NOTHING_YET);
    const now = yield* Clock.currentTimeMillis;
    const listed = yield* Effect.result(fs.readDirectoryEntries(dir));

    if (Result.isFailure(listed)) {
      return "unlisted" as const;
    }

    // In name order, so a cut sweep has done the same folders whatever order the listing came in.
    const names = listed.success
      .filter((entry) => entry.type === "Directory" && entry.name.startsWith(FETCH_FOLDER))
      .map((entry) => entry.name)
      .toSorted(byBytes);

    yield* Effect.reduce(
      names,
      () => NOTHING_YET,
      (tally, name) =>
        Effect.gen(function* () {
          const path = `${dir}/${name}`;
          const found = yield* Effect.result(fs.lstat(path));

          // A folder that cannot be looked at is kept and counted as failed, like a removal that fails.
          if (Result.isFailure(found)) {
            return yield* counted({ ...tally, failed: tally.failed + 1 });
          }

          if (!isLeftover(found.success, stale, now)) {
            return tally;
          }

          const removed = yield* Effect.result(fs.remove(path, { recursive: true }));

          return yield* counted(
            Result.isSuccess(removed)
              ? { ...tally, removed: tally.removed + 1 }
              : { ...tally, failed: tally.failed + 1 },
          );
        }),
    );

    return "swept" as const;
  });

  yield* ended(Option.getOrElse(yield* Effect.timeoutOption(through, kill), () => "cut" as const));
});

// The git directory `rev-parse --absolute-git-dir` printed: one line of text git printed whole, not empty, ended by one line break. Anything else is
// no directory the sweep can use, and never fails the open.
const printedDirectory = (output: Output): Option.Option<string> =>
  Option.flatMap(Option.getSuccess(Parse.lossless(output.stdout)), (text) => {
    const line = text.endsWith("\n") ? text.slice(0, -1) : "";

    return line === "" || line.includes("\n") ? Option.none() : Option.some(line);
  });

// git 2.39 is the oldest the calls are held to, and the oldest a layer opens on: `patchId` asks `git patch-id --verbatim`, which came in it.
const OPEN_NEEDS = "2.39";

const isNewEnough = ({ major, minor }: Parse.Version): boolean =>
  major > 2 || (major === 2 && minor >= 39);

// `merge-tree --merge-base` came in git 2.40. Before it, a merge goes the older way.
const takesMergeBase = ({ major, minor }: Parse.Version): boolean =>
  major > 2 || (major === 2 && minor >= 40);

// `git replay` came in git 2.44. Before it, a rebase is made by the merge path alone.
const canReplay = ({ major, minor }: Parse.Version): boolean =>
  major > 2 || (major === 2 && minor >= 44);

// `PATH` is the one inherited variable, read once through `Config`.
const environment = Config.String("PATH").pipe(
  Effect.map((path) => ({ PATH: path, ...PINNED })),
  Effect.mapError((cause) => unavailable(new Repository.NotStarted({ cause }))),
);

// Git's version, put on the span around it. It fails when git is older than the calls are held to: the one place that decides it.
const newEnough = Effect.fnUntraced(function* (run: Run) {
  const version = yield* Effect.fromResult(
    Parse.version(yield* stdoutText(yield* Effect.flatMap(run(["version"]), succeeded))),
  );

  yield* Effect.annotateCurrentSpan({ "kalfa.git.version": version.found });

  return isNewEnough(version)
    ? version
    : yield* new Repository.GitTooOld({ found: version.found, needs: OPEN_NEEDS });
});

const withinTime = (after: Duration.Duration) =>
  Effect.timeoutOrElse({
    duration: after,
    orElse: () => Effect.fail(new Repository.TimedOut({ after })),
  });

/**
 * Whether the git on `PATH` is one that a layer opens on, asked before there is a repository.
 *
 * **Details**
 *
 * It runs `git version` and nothing else, in a span named `git.check` that records the version, and answers as opening a layer does: `GitTooOld` with the version found and the oldest one needed, `GitUnavailable` when git cannot be run or says no version, and `TimedOut` past `limits.time`.
 *
 * @category checks
 */
export const check: (options: {
  readonly limits: Pick<Settings.Settings["limits"], "bytes" | "time" | "kill">;
}) => Effect.Effect<
  void,
  Repository.GitTooOld | Repository.GitUnavailable | Repository.TimedOut,
  ChildProcessSpawner.ChildProcessSpawner
> = Effect.fn("git.check")(function* (options) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const env = yield* environment;
  // `git version` reads no repository, and this one is none, so git never looks for one around the folder it starts in.
  const run = runner(spawner, "/dev/null", env, options, Settings.killWait(options));

  yield* newEnough(run).pipe(withinTime(Settings.timeLimit(options)));
});

/**
 * Layer that provides `Repository` over the bare repository at `path`, by running the `git` binary.
 *
 * **Details**
 *
 * Building it runs `git version` (2.39 or newer, else `GitTooOld`; a merge runs another command below 2.40 and answers the same; `rebase` asks `git replay` for every new commit at once on git 2.44 or newer, and makes them one by one on older git or when replay's commits are not exactly what the merge path writes) and `git rev-parse --absolute-git-dir` with `--git-dir` (else `NoRepository`), in a span named `git.open` that records the version. Once it has opened, and outside its time limit, it removes each `kalfa-fetch-*` folder of that printed git directory that is `limits.stale` old or older, by mtime: the folders a hard kill left behind. That sweep never fails the layer and never waits past one `limits.kill`; its span, `git.sweep`, holds counts and how it ended, and no path. `PATH` is read once through `Config`, as the one inherited variable. It needs a `ChildProcessSpawner` and a `FileSystem`, which the app provides: a fetch, and a merge below 2.40, makes its folder with the second.
 *
 * @category layers
 */
export const layer = (options: {
  readonly path: string;
  readonly settings: Settings.Settings;
}): Layer.Layer<
  Repository.Repository,
  Repository.GitTooOld | Repository.NoRepository | Repository.GitUnavailable | Repository.TimedOut,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> =>
  Layer.effect(
    Repository.Repository,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fs = yield* FileSystem.FileSystem;
      const env = yield* environment;
      const after = Settings.timeLimit(options.settings);
      const kill = Settings.killWait(options.settings);
      const run = runner(spawner, options.path, env, options.settings, kill);
      const list = lister(spawner, options.path, env, options.settings, kill);

      const open = Effect.fn("git.open")(function* () {
        const version = yield* newEnough(run);
        const probe = yield* run(["rev-parse", "--absolute-git-dir"]);

        if (probe.code !== 0) {
          return yield* new Repository.NoRepository({ path: options.path });
        }

        return { version, gitDir: printedDirectory(probe) };
      });

      const opened = yield* open().pipe(withinTime(after));

      // After the open, outside its time limit: it never turns into `TimedOut`, and no path is listed that git did not accept.
      yield* sweep(fs, opened.gitDir, Settings.staleAge(options.settings), kill);

      const runIn = (path: string, extra: Record<string, string> = {}): Run =>
        runner(spawner, path, { ...env, ...extra }, options.settings, kill);

      const merge: Disk["merge"] = (path, extra = {}) =>
        runner(
          spawner,
          path,
          { ...env, ...extra },
          options.settings,
          kill,
          "/",
          firstTextPastHints,
        );

      const transfer: Disk["transfer"] = (path, fd3, keep, extra) =>
        exec(spawner, path, { ...env, GIT_ASKPASS: "", ...extra }, kill)(keep, fd3);

      return Repository.make(
        calls(run, list, options.settings, opened, { fs, runIn, merge, transfer, kill }, (extra) =>
          runIn(options.path, extra),
        ),
        options.settings,
      );
    }),
  );
