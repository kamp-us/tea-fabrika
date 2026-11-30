// The laws of the git-binary adapter's fetch on a stand-in spawner and a recording file system (F10, F11, F13, F14, F22, F24 to F26): the commands one fetch
// runs and where each runs, what a named remote's config may say, kind a ref at a tag is named, that the temporary folder is released after
// every ending and never changes what the call answered, and kind a credential reaches the transfer: on descriptor 3 only, through git's credential
// helper, out of every output, scrubbed from what git said, and zeroed once the call has ended. Real git answers the same call in ProcessRepository.integration.test.ts.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  ConfigProvider,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  PlatformError,
  Predicate,
  Ref as Cell,
  References,
  Result,
  Schema,
  Tracer,
} from "effect";
import * as FileSystem from "effect/FileSystem";
import { TestClock } from "effect/testing";
import * as Credentials from "./Credentials.ts";
import {
  ANY_CREDENTIAL_CLASSES,
  ORIGIN,
  anyCredentialArb,
  credentialFrom,
  everyOverlap,
  fillerArb,
  cutBytes,
  recorder,
  redactedModel,
  SECRET_CLASSES,
  SECRET_PAIRS,
  secretForms,
  smallArb,
  wideArb,
} from "./Fetch.test-support.ts";
import { commitIdArb, partArb } from "./History.test-support.ts";
import { traced } from "./Laws.test-support.ts";
import * as ProcessRepository from "./ProcessRepository.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.ts";
import { standIn, type Call, type Reply } from "./StandIn.test-support.ts";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const PATH = "repo.git";

const GIT_DIR = "/work/repo.git";

const OBJECTS = "/work/repo.git/objects";

const URL = "https://example.test/r.git";

const ID = "a".repeat(40);

const callAt = (calls: ReadonlyArray<Call>, index: number): Call => {
  const call = calls[index];

  if (call === undefined) {
    throw new Error(`the stand-in saw no command ${index}`);
  }

  return call;
};

const refName = (text: string): Ref.RefName => Schema.decodeUnknownSync(Ref.RefName)(text);

/** What the stand-in's git says to each command of a fetch. */
interface World {
  /** What `config --null --get-all remote.origin.url` does. */
  readonly config: Reply;
  /** Whether the repository reads as shallow, in the first command of the transfer. */
  readonly repositoryShallow: boolean;
  /** Whether the fresh directory reads as shallow after the transfer. */
  readonly fetchedShallow: boolean;
  /** What `fetch` does. */
  readonly fetch: Reply;
  /** What `for-each-ref` prints in the fresh directory. */
  readonly refs: string;
  /** What the first question prints, when it is not the four plain lines. */
  readonly probe?: string;
  /** The hash format the repository says it has. */
  readonly format?: "sha1" | "sha256";
}

const GOOD: World = {
  config: { code: 0, stdout: `${URL}\0` },
  repositoryShallow: false,
  fetchedShallow: false,
  fetch: { code: 0 },
  refs: "",
};

const gitDirectory = (call: Call): string =>
  call.args.find((word) => word.startsWith("--git-dir="))?.slice("--git-dir=".length) ?? "";

const script =
  (world: World) =>
  (call: Call): Reply => {
    switch (call.verb) {
      case "version":
        return { code: 0, stdout: "git version 2.40.1\n" };
      case "config":
        return world.config;
      case "rev-parse":
        if (call.rest.includes("--show-object-format")) {
          return {
            code: 0,
            stdout: world.probe ?? `${world.repositoryShallow}\n${world.format ?? "sha1"}\n${GIT_DIR}\n${OBJECTS}\n`,
          };
        }

        return { code: 0, stdout: gitDirectory(call).endsWith("fetch.git") ? `${world.fetchedShallow}\n` : ".\n" };
      case "fetch":
        return world.fetch;
      case "for-each-ref":
        return { code: 0, stdout: world.refs };
      default:
        return { code: 0 };
    }
  };

/** One thing the call did to the file system, and kind many commands had run by then. */
interface Event {
  readonly op: "makeTempDirectory" | "writeFileString" | "readDirectory" | "rename" | "refusedRename" | "remove";
  readonly path: string;
  readonly other?: string | undefined;
  readonly data?: string;
  readonly options?: unknown;
  readonly commands: number;
}

type Removal = "removes" | "fails" | "hangs";

/** The packs a fetch leaves in the fresh directory, in no helpful order, beside a half-written one. */
const LISTING = ["pack-1.idx", "tmp_pack_x", "pack-1.pack", "pack-1.rev"];

/** The same pack as git writes it before 2.41 without the pin: no `.rev`, so the stow has two renames. */
const LISTING_NO_REV = ["pack-1.idx", "tmp_pack_x", "pack-1.pack"];

/** Where the file system waits, after the call it names has run: the packs' listing, or the rename of a `.pack`, a `.rev` or an `.idx`. */
type Hold = "listing" | "pack" | "rev" | "idx";

/** What the recording file system does besides noting: the listing it gives, the one place it waits, and the rename it refuses. */
interface Disk {
  readonly listing?: ReadonlyArray<string>;
  readonly hold?: Hold;
  /** The 1-based index of the rename that fails. */
  readonly refuse?: number;
}

const unsupported = PlatformError.badArgument({
  module: "FileSystem",
  method: "remove",
  description: "the recorder refuses",
});

const refusedRename = PlatformError.badArgument({
  module: "FileSystem",
  method: "rename",
  description: "the disk refuses",
});

// What a removal does once it is noted: it ends, it fails, or it never ends.
const ending = (removal: Removal): Effect.Effect<void, PlatformError.PlatformError> => {
  switch (removal) {
    case "removes":
      return Effect.void;
    case "fails":
      return Effect.fail(unsupported);
    case "hangs":
      return Effect.never;
  }
};

const recording = (stand: { readonly calls: Effect.Effect<ReadonlyArray<Call>> }, removal: Removal, options: Disk) =>
  Effect.gen(function* () {
    const events = yield* Cell.make<ReadonlyArray<Event>>([]);
    const reached = yield* Deferred.make<void>();
    const opened = yield* Deferred.make<void>();
    let made = 0;
    let renamed = 0;

    // The call of that kind runs, and then the call waits for the law to open the gate.
    const held = (at: Hold) =>
      options.hold === at ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(opened)) : Effect.void;

    const note = (event: Omit<Event, "commands">) =>
      Effect.flatMap(stand.calls, (calls) =>
        Cell.update(events, (all) => [...all, { ...event, commands: calls.length }]),
      );

    const makeTempDirectory: FileSystem.FileSystem["makeTempDirectory"] = (options) => {
      const folder = `${options?.directory}/${options?.prefix}${(made += 1)}`;

      return Effect.as(
        note({ op: "makeTempDirectory", path: options?.directory ?? "", other: options?.prefix, data: folder }),
        folder,
      );
    };

    const remove: FileSystem.FileSystem["remove"] = (path, options) =>
      Effect.andThen(note({ op: "remove", path, options }), ending(removal));

    const layer = FileSystem.layerNoop({
      makeTempDirectory,
      // As the Node file system makes one: the release removes the folder, and dies when the removal fails, which no time limit can drop.
      makeTempDirectoryScoped: (options) =>
        Effect.acquireRelease(makeTempDirectory(options), (dir) => Effect.orDie(remove(dir, { recursive: true }))),
      writeFileString: (path, data) => note({ op: "writeFileString", path, data }),
      readDirectory: (path) =>
        Effect.as(Effect.andThen(note({ op: "readDirectory", path }), held("listing")), [
          ...(options.listing ?? LISTING),
        ]),
      rename: (from, to) => {
        renamed += 1;

        if (renamed === options.refuse) {
          return Effect.andThen(note({ op: "refusedRename", path: from, other: to }), Effect.fail(refusedRename));
        }

        const kind = to.slice(to.lastIndexOf(".") + 1);

        return Effect.andThen(
          note({ op: "rename", path: from, other: to }),
          kind === "pack" || kind === "rev" || kind === "idx" ? held(kind) : Effect.void,
        );
      },
      remove,
    });

    return {
      layer,
      events: Cell.get(events),
      gate: { reached: Deferred.await(reached), open: Deferred.succeed(opened, undefined) },
    };
  });

const open = (world: World, removal: Removal, limits: Parameters<typeof settings>[0] = {}, options: Disk = {}) =>
  Effect.gen(function* () {
    const stand = yield* standIn(script(world));
    const disk = yield* recording(stand, removal, options);

    const context = yield* Layer.build(
      ProcessRepository.layer({ path: PATH, settings: settings(limits) }).pipe(
        Layer.provide(Layer.mergeAll(stand.layer, disk.layer)),
      ),
    );

    return { repo: Context.get(context, Repository.Repository), stand, disk };
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/usr/bin:/bin" } }))));

type FetchFailure = Effect.Error<ReturnType<Repository.Repository["Service"]["fetch"]>>;

const named = Remote.named(ORIGIN);

const under = refName("refs/heads/main");

const ask = (repo: Repository.Repository["Service"], remote: Remote.Remote = named, wanted = under) =>
  Effect.result(repo.fetch({ remote, under: wanted }).pipe(Effect.provide(Credentials.none)));

const folderMade = (events: ReadonlyArray<Event>): string =>
  events.find((event) => event.op === "makeTempDirectory")?.data ?? "";

// Plant (F10): drop `pack.writeReverseIndex=true` from the transfer's pins; run the transfer with the repository's `--git-dir`; leave the alternates file out; init with no `--object-format`, or with `--object-format=sha1` always; rename the
// `.idx` first; rename after a HistoryTooShort; drop `--update-shallow`; drop `--`; drop `protocol.allow=never`; ask the slot after `fetch`.
it.effect.prop(
  "F10 scenario: a fetch by name reads the configured URL in the repository, then runs the transfer in a fresh git directory inside the repository's own, with the flags and the environment the plan gives, renames the pack in only after a good answer, and runs no transfer when the slot fails or the repository is shallow",
  { id: commitIdArb, part: partArb, format: Arbitrary.schema(Schema.Literals(["sha1", "sha256"])) },
  ({ id, part, format }) =>
    Effect.gen(function* () {
      const branch = refName(`refs/heads/${part}`);
      const world: World = { ...GOOD, format, refs: `${id} commit  refs/fetched/refs/heads/${part}\n` };
      const { repo, stand, disk } = yield* open(world, "removes");
      const result = yield* ask(repo, named, branch);

      expect(Result.isSuccess(result), "the call answers").toBe(true);

      if (Result.isSuccess(result)) {
        expect(result.success.map((ref) => [ref.name, ref.commit])).toEqual([[branch, id]]);
      }

      const commands = (yield* stand.calls).slice(2);
      const events = yield* disk.events;
      const tmp = folderMade(events);
      const fresh = `${tmp}/fetch.git`;

      expect(
        commands.map((call) => call.verb),
        "the commands, in order",
      ).toEqual(["config", "rev-parse", "init", "fetch", "rev-parse", "for-each-ref"]);

      const config = callAt(commands, 0);
      const probe = callAt(commands, 1);
      const init = callAt(commands, 2);
      const transfer = callAt(commands, 3);
      const shallow = callAt(commands, 4);
      const listing = callAt(commands, 5);
      expect(gitDirectory(config), "the config is read in the repository").toBe(PATH);
      expect(config.rest).toEqual(["--null", "--get-all", "remote.origin.url"]);
      expect(gitDirectory(probe), "the four questions are asked in the repository").toBe(PATH);

      expect(probe.rest).toEqual([
        "--is-shallow-repository",
        "--show-object-format",
        "--absolute-git-dir",
        "--path-format=absolute",
        "--git-path",
        "objects",
      ]);

      for (const call of [init, transfer, shallow, listing]) {
        expect(gitDirectory(call), `${call.verb} runs in the fresh directory, never in the repository`).toBe(fresh);
      }

      expect(
        tmp.startsWith(`${GIT_DIR}/kalfa-fetch-`),
        "the folder is made inside the repository's git directory",
      ).toBe(true);
      expect(events.find((event) => event.op === "makeTempDirectory")?.path).toBe(GIT_DIR);
      expect(events.find((event) => event.op === "makeTempDirectory")?.other).toBe("kalfa-fetch-");
      expect(init.rest, "init takes the repository's hash format").toEqual([
        "--bare",
        "--quiet",
        "--template=",
        `--object-format=${format}`,
      ]);

      const pins = (call: Call): ReadonlyArray<string> =>
        call.args.flatMap((word, at) => (call.args[at - 1] === "-c" ? [word] : []));

      for (const pin of [
        "protocol.allow=never",
        "protocol.file.allow=always",
        "protocol.https.allow=always",
        "transfer.unpackLimit=1",
        "pack.writeReverseIndex=true",
      ]) {
        expect(pins(transfer), `the transfer pins ${pin}`).toContain(pin);
      }

      expect(transfer.rest, "the flags, the URL as read and one refspec").toEqual([
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        "--no-recurse-submodules",
        "--update-shallow",
        "--no-auto-gc",
        "--no-auto-maintenance",
        "--no-write-commit-graph",
        "--",
        URL,
        `+${branch}*:refs/fetched/${branch}*`,
      ]);

      expect(shallow.rest).toEqual(["--is-shallow-repository"]);

      expect(listing.rest.slice(0, 2)).toEqual([
        "--count=1001",
        "--format=%(objectname) %(objecttype) %(symref) %(refname)",
      ]);
      expect(listing.rest.at(-1), "the scratch refs are listed under the scratch prefix").toBe(
        `refs/fetched/${branch}`,
      );

      // The environment: what every other command gets, and `GIT_ASKPASS` set to nothing for the transfer alone.
      const ordinary = config.env;
      expect(Object.keys(ordinary).length, "an ordinary command has an environment").toBeGreaterThan(2);
      expect(transfer.env, "the transfer").toEqual({ ...ordinary, GIT_ASKPASS: "" });

      for (const call of [init, shallow, listing, probe]) {
        expect(call?.env, `${call.verb} gets the ordinary environment`).toEqual(ordinary);
      }

      expect(transfer.extendEnv).toBe(false);

      // The folder, in order: made, the alternates file written after `init`, the packs listed, the pack's files renamed `.pack`, `.rev`, `.idx`
      // into the repository's object folder, and the folder removed.
      expect(
        events.map((event) => event.op),
        "the file system, in order",
      ).toEqual(["makeTempDirectory", "writeFileString", "readDirectory", "rename", "rename", "rename", "remove"]);

      const written = events[1];
      expect(written?.path).toBe(`${fresh}/objects/info/alternates`);
      expect(written?.data, "the alternates file names the repository's object folder").toBe(`${OBJECTS}\n`);
      const everyCall = yield* stand.calls;
      expect(everyCall[(written?.commands ?? 0) - 1]?.verb, "the file is written right after `init`").toBe("init");
      expect(everyCall[written?.commands ?? 0]?.verb, "and before `fetch`").toBe("fetch");
      expect(events[2]?.path).toBe(`${fresh}/objects/pack`);

      expect(events.slice(3, 6).map((event) => [event.path, event.other])).toEqual([
        [`${fresh}/objects/pack/pack-1.pack`, `${OBJECTS}/pack/pack-1.pack`],
        [`${fresh}/objects/pack/pack-1.rev`, `${OBJECTS}/pack/pack-1.rev`],
        [`${fresh}/objects/pack/pack-1.idx`, `${OBJECTS}/pack/pack-1.idx`],
      ]);

      expect(events[6]).toMatchObject({ op: "remove", path: tmp, options: { recursive: true } });

      // A fetch by URL reads no config: the URL goes to git as it is.
      const byUrl = yield* open(world, "removes");
      const given = Schema.decodeUnknownSync(Remote.Url)("file:///some/where.git");
      yield* ask(byUrl.repo, Remote.url(given), branch);
      const verbs = (yield* byUrl.stand.calls).slice(2).map((call) => call.verb);
      expect(verbs, "no config is read for a URL").toEqual(["rev-parse", "init", "fetch", "rev-parse", "for-each-ref"]);
      expect((yield* byUrl.stand.calls).find((call) => call.verb === "fetch")?.rest).toContain(given);
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

// Plant (F10): ask the slot after `fetch`; make the folder before the slot is asked; read the shallow answer after making the folder.
it.effect(
  "F10b scenario: a slot that fails, and a repository that is shallow, leave the folder unmade and the transfer unrun, and a failed transfer renames no pack",
  () =>
    Effect.gen(function* () {
      // (p) the slot fails: the configured URL is read, the slot is asked, and nothing else runs.
      const refused = yield* open(GOOD, "removes");
      const slot = yield* recorder("fails");

      const failed = yield* Effect.result(
        refused.repo.fetch({ remote: named, under }).pipe(Effect.provide(slot.layer)),
      );

      expect(Result.isFailure(failed), "a slot that fails fails the call").toBe(true);

      if (Result.isFailure(failed)) {
        expectFailure(failed.failure, Credentials.NoCredential, { url: URL }, "NoCredential names the URL");
      }

      expect(
        (yield* refused.stand.calls).slice(2).map((call) => call.verb),
        "only the config was read",
      ).toEqual(["config"]);
      expect(yield* refused.disk.events, "no folder was made").toEqual([]);

      // (q) the repository is shallow: the first question says so, and no folder is made and nothing is fetched.
      const shallow = yield* open({ ...GOOD, repositoryShallow: true }, "removes");
      const answer = yield* ask(shallow.repo);
      expect(Result.isFailure(answer) && Schema.is(Repository.HistoryTooShort)(answer.failure), "HistoryTooShort").toBe(
        true,
      );
      const verbs = (yield* shallow.stand.calls).slice(2).map((call) => call.verb);
      expect(verbs, "no transfer").toEqual(["config", "rev-parse"]);
      expect(yield* shallow.disk.events, "no folder was made").toEqual([]);

      // (v) a transfer that exits 1 or 128 fails with the code and what git said, and never answers `[]`.
      for (const code of [1, 128]) {
        const exited = yield* open({ ...GOOD, fetch: { code, stderr: `git said ${code}` } }, "removes");
        const result = yield* ask(exited.repo);
        expect(Result.isFailure(result), `exit ${code}: the call fails`).toBe(true);

        if (Result.isFailure(result)) {
          expectFailure(
            result.failure,
            Remote.FetchFailed,
            { url: URL, code, stderr: `git said ${code}` },
            `exit ${code}`,
          );
        }
      }

      // A failure after the transfer renames no pack, whatever it is.
      const endings: ReadonlyArray<readonly [string, World, Parameters<typeof settings>[0]]> = [
        ["a fetch that exits 128", { ...GOOD, fetch: { code: 128, stderr: "fatal: no repository" } }, {}],
        ["a cut remote", { ...GOOD, fetchedShallow: true }, {}],
        ["a ref at a tag", { ...GOOD, refs: `${ID} tag  refs/fetched/refs/heads/main\n` }, {}],
        [
          "more refs than the limit",
          {
            ...GOOD,
            refs: `${ID} commit  refs/fetched/refs/heads/main\n${ID} commit  refs/fetched/refs/heads/main/x\n`,
          },
          { refs: 1 },
        ],
      ];

      for (const [label, world, limits] of endings) {
        const failing = yield* open(world, "removes", limits);
        const result = yield* ask(failing.repo);
        expect(Result.isFailure(result), `${label}: the call fails`).toBe(true);
        const events = yield* failing.disk.events;
        expect(
          events.filter((event) => event.op === "rename"),
          `${label}: no pack is renamed`,
        ).toEqual([]);
        expect(events.at(-1)?.op, `${label}: the folder is removed last`).toBe("remove");
      }
    }),
);

// Plant (F10c): drop the check of an empty git directory line, of an empty object folder line, of a hash format other than sha1 and sha256, of a
// shallow answer other than true and false, of a missing last newline, or of a fifth line.
it.effect(
  "F10c scenario: a first question that git answers in another form fails GitUnavailable, makes no folder and runs no transfer",
  () =>
    Effect.gen(function* () {
      const forms: ReadonlyArray<readonly [string, string]> = [
        ["an empty git directory", `false\nsha1\n\n${OBJECTS}\n`],
        ["an empty object folder", `false\nsha1\n${GIT_DIR}\n\n`],
        ["a shallow word that is no answer", `maybe\nsha1\n${GIT_DIR}\n${OBJECTS}\n`],
        ["a hash format of another name", `false\nmd5\n${GIT_DIR}\n${OBJECTS}\n`],
        ["no last newline", `false\nsha1\n${GIT_DIR}\n${OBJECTS}`],
        ["a fifth line", `false\nsha1\n${GIT_DIR}\n${OBJECTS}\nmore\n`],
        ["a blank line and then more", `false\nsha1\n${GIT_DIR}\n${OBJECTS}\n\nmore\n`],
        ["three lines", `false\nsha1\n${GIT_DIR}\n`],
        ["nothing", ""],
      ];

      for (const [label, probe] of forms) {
        const opened = yield* open({ ...GOOD, probe }, "removes");
        const result = yield* ask(opened.repo);
        expect(Result.isFailure(result), `${label}: the call fails`).toBe(true);

        if (Result.isFailure(result)) {
          expect(Schema.is(Repository.GitUnavailable)(result.failure), `${label}: GitUnavailable`).toBe(true);
        }

        expect(
          (yield* opened.stand.calls).slice(2).map((call) => call.verb),
          `${label}: no transfer`,
        ).toEqual(["config", "rev-parse"]);
        expect(yield* opened.disk.events, `${label}: no folder was made`).toEqual([]);
      }
    }),
);

// Plant (F11): read the value with `--get`, the last one, so two URLs read as one; put the configured text in the failure; drop the check that the last
// piece after the NULs is empty, so a value with no NUL after it is read.
it.effect.prop(
  "F11 a named remote's config: exit 1 fails NoSuchRemote, a reply with no NUL after its value fails GitUnavailable, two URLs fail BadRemoteUrl several, and a URL with a user and a password fails BadRemoteUrl refused, with no field, span or log holding any part of what was configured, and no transfer run",
  { part: partArb },
  ({ part }) =>
    Effect.gen(function* () {
      const secret = `s3cret-${part}-canary`;
      const logs: Array<string> = [];

      const logger = Logger.make((entry) => {
        logs.push(JSON.stringify([entry.message, Cause.pretty(entry.cause)]));
      });

      const cases: ReadonlyArray<readonly [string, Reply, (error: FetchFailure) => void]> = [
        [
          "no such remote",
          { code: 1 },
          (error) => expectFailure(error, Remote.NoSuchRemote, { remote: ORIGIN }, "exit 1 is NoSuchRemote"),
        ],
        [
          "two URLs",
          { code: 0, stdout: `https://a.test/${secret}.git\0https://b.test/${secret}.git\0` },
          (error) => expectFailure(error, Remote.BadRemoteUrl, { remote: ORIGIN, reason: "several" }, "two URLs"),
        ],
        [
          "a user and a password",
          { code: 0, stdout: `https://user:${secret}@host.test/r.git\0` },
          (error) => expectFailure(error, Remote.BadRemoteUrl, { remote: ORIGIN, reason: "refused" }, "a password"),
        ],
        // A reply that does not end each value with a NUL byte is read in no way: not as one URL, and not as a refusal of one.
        [
          "a value with no NUL after it",
          { code: 0, stdout: `https://user:${secret}@host.test/r.git` },
          (error) =>
            expect(Schema.is(Repository.GitUnavailable)(error), "a value with no NUL is GitUnavailable").toBe(true),
        ],
        [
          "no value at all",
          { code: 0, stdout: "" },
          (error) => expect(Schema.is(Repository.GitUnavailable)(error), "no value is GitUnavailable").toBe(true),
        ],
      ];

      for (const [label, config, expected] of cases) {
        const { repo, stand, disk } = yield* open({ ...GOOD, config }, "removes");

        const made = yield* traced(
          ask(repo).pipe(
            Effect.provide(Logger.layer([logger])),
            Effect.provideService(References.MinimumLogLevel, "All"),
          ),
        );

        expect(Result.isFailure(made.answer), `${label}: the call fails`).toBe(true);

        if (Result.isFailure(made.answer)) {
          expected(made.answer.failure);

          const text = [
            String(made.answer.failure),
            JSON.stringify(made.answer.failure),
            Cause.pretty(Cause.fail(made.answer.failure)),
            JSON.stringify(made.spans.map((span) => [span.name, [...span.attributes], span.events])),
            ...logs,
          ].join("\n");

          for (const hidden of [secret, "user:", "host.test", "a.test", "b.test"]) {
            expect(text.includes(hidden), `${label}: no output holds "${hidden}"`).toBe(false);
          }
        }

        const read = (yield* stand.calls).slice(2);
        expect(
          read.map((call) => call.verb),
          `${label}: only the config was read`,
        ).toEqual(["config"]);
        expect(read[0]?.rest, `${label}: it asks for every value of the key, with each ended by a NUL`).toEqual([
          "--null",
          "--get-all",
          "remote.origin.url",
        ]);
        expect(yield* disk.events, `${label}: no folder was made`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant (F13): name the scratch ref in the failure.
it.effect.prop(
  "F13 a remote ref at a tag object fails RefNotCommit naming the remote's ref, never the scratch ref",
  { id: commitIdArb, part: partArb },
  ({ id, part }) =>
    Effect.gen(function* () {
      const branch = refName(`refs/heads/${part}`);
      const { repo } = yield* open({ ...GOOD, refs: `${id} tag  refs/fetched/${branch}\n` }, "removes");
      const result = yield* ask(repo, named, branch);

      expect(Result.isFailure(result), "the call fails").toBe(true);

      if (Result.isFailure(result)) {
        expectFailure(
          result.failure,
          Repository.RefNotCommit,
          { ref: branch, points: "tag" },
          "the remote's ref is named",
        );
      }
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** The ways a fetch ends, each by what the stand-in says, and what the call then is. */
const ENDINGS: ReadonlyArray<
  readonly [label: string, world: World, limits: Parameters<typeof settings>[0], is: (error: FetchFailure) => boolean]
> = [
  ["an answer", { ...GOOD, refs: `${ID} commit  refs/fetched/refs/heads/main\n` }, {}, () => false],
  ["FetchFailed, exit 1", { ...GOOD, fetch: { code: 1, stderr: "error" } }, {}, Schema.is(Remote.FetchFailed)],
  ["FetchFailed, exit 128", { ...GOOD, fetch: { code: 128, stderr: "fatal" } }, {}, Schema.is(Remote.FetchFailed)],
  [
    "TooMany",
    { ...GOOD, refs: `${ID} commit  refs/fetched/refs/heads/main\n${ID} commit  refs/fetched/refs/heads/main/x\n` },
    { refs: 1 },
    Schema.is(Repository.TooMany),
  ],
  ["HistoryTooShort", { ...GOOD, fetchedShallow: true }, {}, Schema.is(Repository.HistoryTooShort)],
  [
    "RefNotCommit",
    { ...GOOD, refs: `${ID} tag  refs/fetched/refs/heads/main\n` },
    {},
    Schema.is(Repository.RefNotCommit),
  ],
];

// Lets every fiber that can run, run, before the clock moves.
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { concurrency: 1, discard: true });

const REMOVALS: ReadonlyArray<Removal> = ["removes", "fails", "hangs"];

// How the time limit sits against the remote limit in F14: a time limit far below it, and one above it.
const TIME_MODES = ["(i) a time limit below the remote limit", "(j) a time limit above the remote limit"] as const;

// Plant (F14): read exit 1 as an answer; remove the folder only after an answer; use `makeTempDirectoryScoped`, whose release dies on a failing
// remove; let the removal's failure replace the call's own; leave the release unbounded, so a hanging removal holds the call; bound the release at two kill waits, so a hanging removal after a stubborn transfer holds the call a wait too long.
// Ticket 2375: keep `limited` (the time limit) on `fetch`, so under (i) the call has ended 1 ms before `limits.remote` and under (j) it has not ended by
// `limits.remote` plus the waits.
it.effect.prop(
  "F14 the folder is released after every ending: an answer, FetchFailed with exit 1 and with exit 128, TooMany, HistoryTooShort, RefNotCommit and TimedOut; a removal that fails or hangs past limits.kill never changes the call's own answer or failure, and the call ends within limits.remote plus two limits.kill waits and the stow, a transfer that ignores the first signal holding its own scope for one and a removal that hangs for another, whatever limits.time is",
  { remote: int(2, 3600), share: int(0, 3600) },
  ({ remote, share }) =>
    Effect.gen(function* () {
      // The kill wait is shorter than the remote limit, so an answer that waits for a hanging removal is still inside its limit.
      const kill = 1 + (share % (remote - 1));
      const reached: Array<string> = [];
      const limit = Duration.seconds(remote);
      const wait = Duration.seconds(kill);

      for (const mode of TIME_MODES) {
        const time = mode.startsWith("(i)") ? "1 second" : `${remote + 3600} seconds`;

        for (const removal of REMOVALS) {
          for (const [label, world, limits, is] of [
            ...ENDINGS,
            ["TimedOut", { ...GOOD, fetch: "hang" as const }, {}, Schema.is(Repository.TimedOut)] as const,
            [
              "TimedOut, a stubborn transfer",
              { ...GOOD, fetch: "hang, ignores the first signal" as const },
              {},
              Schema.is(Repository.TimedOut),
            ] as const,
          ]) {
            const place = `${mode}, ${label}, a removal that ${removal}`;
            const timed = label.startsWith("TimedOut");
            const stubborn = label === "TimedOut, a stubborn transfer";

            const { repo, disk } = yield* open(world, removal, {
              time,
              remote: `${remote} seconds`,
              kill: `${kill} seconds`,
              ...limits,
            });

            const fiber = yield* Effect.forkDetach(ask(repo));
            yield* settle;
            yield* TestClock.adjust(Duration.millis(1));
            yield* settle;

            if (timed) {
              // One millisecond short of the remote limit the call is still in its transfer, whatever the time limit is.
              yield* TestClock.adjust(Duration.subtract(limit, Duration.millis(2)));
              yield* settle;
              expect(fiber.pollUnsafe(), `${place}: the call has not ended 1 ms before limits.remote`).toBeUndefined();
              yield* TestClock.adjust(Duration.millis(1));
              yield* settle;
            }

            // A transfer that ignores the first signal holds its own scope for one kill wait, and only then is the folder released.
            if (stubborn) {
              expect(fiber.pollUnsafe(), `${place}: the stubborn transfer holds the call`).toBeUndefined();
              yield* TestClock.adjust(wait);
              yield* settle;
            }

            // A removal that hangs holds the call for one more kill wait.
            if (removal === "hangs") {
              expect(fiber.pollUnsafe(), `${place}: the release holds the call`).toBeUndefined();
              yield* TestClock.adjust(wait);
              yield* settle;
            }

            expect(
              fiber.pollUnsafe(),
              `${place}: the call has ended within limits.remote plus two limits.kill waits and the stow`,
            ).toBeDefined();
            const result = yield* Fiber.join(fiber);
            reached.push(place);

            if (label === "an answer") {
              expect(Result.isSuccess(result), `${place}: it answers`).toBe(true);
            } else {
              expect(Result.isFailure(result) && is(result.failure), `${place}: it fails as the ending says`).toBe(
                true,
              );
            }

            const removed = (yield* disk.events).filter((event) => event.op === "remove");
            expect(removed.length, `${place}: the folder is removed once`).toBe(1);
            expect(removed[0], `${place}: the folder that was made, with everything in it`).toMatchObject({
              path: folderMade(yield* disk.events),
              options: { recursive: true },
            });
          }
        }
      }

      expect(reached.length, "every time limit mode, every ending and every removal").toBe(
        TIME_MODES.length * REMOVALS.length * (ENDINGS.length + 2),
      );
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

/** The `.pack`, `.rev` and `.idx` of `pack-1`, moved from the fresh folder into the repository's own, in the order the stow moves them. */
const MOVES = (fresh: string, kinds: ReadonlyArray<string>): ReadonlyArray<readonly [string, string]> =>
  kinds.map((kind) => [`${fresh}/objects/pack/pack-1.${kind}`, `${OBJECTS}/pack/pack-1.${kind}`] as const);

const renamesMade = (events: ReadonlyArray<Event>): ReadonlyArray<readonly [string, string | undefined]> =>
  events.filter((event) => event.op === "rename").map((event) => [event.path, event.other] as const);

const ANSWER: World = { ...GOOD, refs: `${ID} commit  refs/fetched/refs/heads/main\n` };

/** Each pack the stand-in lists, and the holds that fall inside a fetch's stow for it: after the listing, and after each rename but the last (the last rename's hold falls after the stow's work, before the call answers). */
const PACKS: ReadonlyArray<readonly [label: string, listing: ReadonlyArray<string>, kinds: ReadonlyArray<string>]> = [
  ["a pack with a .rev", LISTING, ["pack", "rev", "idx"]],
  ["a pack with no .rev", LISTING_NO_REV, ["pack", "idx"]],
];

const HOLDS: ReadonlyArray<Hold> = ["listing", "pack", "rev", "idx"];

// Plant (F19): leave `stow` inside the time limit, as it is before this change, so the limit firing at (b) to (e) answers `TimedOut`; wrap each rename alone in
// `Effect.uninterruptible`, so (c) and (d) answer `TimedOut`; remove the folder in a finalizer that runs before the stow, so (c) finds the pack's files gone; rename the
// `.rev` whether or not the listing has it, so a pack with no `.rev` is renamed three times, (h) red; run the stow after the call's own ending whatever it was, so (a) renames.
it.effect.prop(
  "F19 a fetch cut short on the stand-in spawner and the recording file system: the limit firing before the read answers fails TimedOut with no rename made; the limit firing after the listing and after each rename answers the refs, with the renames .pack, .rev, .idx in that order (.pack, .idx for a listing with no .rev), all before the folder's removal, which happens once; a caller's interrupt at the listing and after the first two renames ends the call only after every rename was made",
  { time: int(2, 3600), share: int(0, 3600) },
  ({ time, share }) =>
    Effect.gen(function* () {
      const kill = 1 + (share % (time - 1));
      const limits = { remote: `${time} seconds`, kill: `${kill} seconds` };
      const reached: Array<string> = [];

      // (a) the limit fires before the read answered: the transfer hangs.
      {
        const { repo, disk } = yield* open({ ...ANSWER, fetch: "hang" }, "removes", limits);
        const fiber = yield* Effect.forkDetach(ask(repo));
        yield* settle;
        yield* TestClock.adjust(Duration.seconds(time));
        yield* settle;
        expect(fiber.pollUnsafe(), "(a) the call has ended").toBeDefined();
        const result = yield* Fiber.join(fiber);
        const events = yield* disk.events;

        expect(
          Result.isFailure(result) && Schema.is(Repository.TimedOut)(result.failure),
          "(a) the call times out",
        ).toBe(true);
        expect(renamesMade(events), "(a) no rename was made").toEqual([]);
        expect(events.filter((event) => event.op === "remove").length, "(a) the folder is removed once").toBe(1);
        reached.push("(a)");
      }

      // (b) to (e) the limit fires inside or after the stow, and (f) the caller interrupts inside it.
      for (const [label, listing, kinds] of PACKS) {
        for (const hold of HOLDS.filter((at) => at === "listing" || kinds.includes(at))) {
          for (const by of ["the limit", "an interrupt"] as const) {
            // An interrupt is tried where a stow still has a rename to make: not after the last one.
            if (by === "an interrupt" && hold === kinds.at(-1)) {
              continue;
            }

            const place = `${label}, ${by} at the hold after ${hold}`;
            const { repo, disk } = yield* open(ANSWER, "removes", limits, { listing, hold });
            const fiber = yield* Effect.forkDetach(ask(repo));
            yield* disk.gate.reached;
            yield* settle;

            const interrupting = by === "an interrupt" ? yield* Effect.forkDetach(Fiber.interrupt(fiber)) : undefined;

            if (by === "the limit") {
              yield* TestClock.adjust(Duration.seconds(time));
            }

            yield* settle;
            expect(fiber.pollUnsafe(), `${place}: the call is still in its stow`).toBeUndefined();
            yield* disk.gate.open;

            if (interrupting === undefined) {
              const result = yield* Fiber.join(fiber);
              expect(Result.isSuccess(result), `${place}: the call answers the refs`).toBe(true);

              if (Result.isSuccess(result)) {
                expect(
                  result.success.map((ref) => [ref.name, ref.commit]),
                  `${place}: the refs`,
                ).toEqual([[under, ID]]);
              }
            } else {
              yield* Fiber.join(interrupting);
              expect(Exit.isFailure(yield* Fiber.await(fiber)), `${place}: the interrupted call answers nothing`).toBe(
                true,
              );
            }

            const events = yield* disk.events;
            const fresh = `${folderMade(events)}/fetch.git`;

            expect(renamesMade(events), `${place}: every rename, in this order`).toEqual(MOVES(fresh, kinds));
            expect(events.at(-1)?.op, `${place}: the folder is removed after the last rename`).toBe("remove");
            expect(events.filter((event) => event.op === "remove").length, `${place}: the folder is removed once`).toBe(
              1,
            );
            reached.push(place);
          }
        }
      }

      expect(reached.length, "every hold of every listing, and (a)").toBe(1 + 4 + 3 + 3 + 2);
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

// Plant (F20): ignore each rename's failure and go on, so the `.idx` lands without its `.rev` and the call answers the refs; map the stow's failure to the refs answer;
// stop at the first failure but rename the `.idx` first.
it.effect.prop(
  "F20 a refused rename: when the disk refuses the k-th rename of the stow, the call fails GitUnavailable, the renames made are a prefix of .pack, .rev, .idx (of .pack, .idx for a listing with no .rev), so no .idx is renamed without its .pack and .rev, and the folder is removed once",
  { time: int(2, 3600) },
  ({ time }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];

      for (const [label, listing, kinds] of PACKS) {
        for (const refuse of kinds.map((_, at) => at + 1)) {
          const place = `${label}, the disk refuses rename ${refuse}`;
          const { repo, disk } = yield* open(ANSWER, "removes", { remote: `${time} seconds` }, { listing, refuse });
          const result = yield* ask(repo);
          const events = yield* disk.events;
          const fresh = `${folderMade(events)}/fetch.git`;

          expect(Result.isFailure(result), `${place}: the call fails`).toBe(true);

          if (Result.isFailure(result)) {
            expect(Schema.is(Repository.GitUnavailable)(result.failure), `${place}: GitUnavailable`).toBe(true);
          }

          expect(renamesMade(events), `${place}: the renames made are a prefix`).toEqual(
            MOVES(fresh, kinds).slice(0, refuse - 1),
          );
          expect(
            events.filter((event) => event.op === "refusedRename").length,
            `${place}: the stow stopped at the refusal`,
          ).toBe(1);
          expect(events.at(-1)?.op, `${place}: the folder is removed last`).toBe("remove");
          expect(events.filter((event) => event.op === "remove").length, `${place}: the folder is removed once`).toBe(
            1,
          );
          reached.push(place);
        }
      }

      expect(reached.length, "every rename of every listing").toBe(3 + 2);
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

// ---------------------------------------------------------------------------------------------------------
// Ticket 1938, slice 2: the credential reaches git for one fetch (F22, F24 to F26). The slot's answer goes to the transfer on descriptor 3,
// git's credential helper reads it there, and nothing else of the call ever holds it.
// ---------------------------------------------------------------------------------------------------------

/** The call, with a slot that answers `answer`. */
const askAs = (
  repo: Repository.Repository["Service"],
  answer: Option.Option<Credentials.Credential>,
  remote: Remote.Remote = named,
  wanted = under,
) =>
  Effect.gen(function* () {
    const slot = yield* recorder(answer);

    return yield* Effect.result(repo.fetch({ remote, under: wanted }).pipe(Effect.provide(slot.layer)));
  });

/** The `-c` values of a command, in order. */
const pinsIn = (call: Call): ReadonlyArray<string> =>
  call.args.flatMap((word, at) => (call.args[at - 1] === "-c" ? [word] : []));

const transferIn = (calls: ReadonlyArray<Call>): Call => {
  const found = calls.find((call) => call.verb === "fetch");

  if (found === undefined) {
    throw new Error("the stand-in saw no transfer");
  }

  return found;
};

const decoder = new TextDecoder();

/** What the one extra descriptor of a transfer was given, as text, and whether it is the only one. */
const descriptorText = (call: Call): string | undefined =>
  Object.keys(call.fds).length === 1 ? decoder.decode(call.fds["fd3"]?.bytes) : undefined;

const ASSIGNED = [
  "protocol.allow=never",
  "protocol.file.allow=always",
  "protocol.https.allow=always",
  "transfer.unpackLimit=1",
  "pack.writeReverseIndex=true",
  "protocol.http.allow=always",
];

const configured = (url: string): World => ({ ...GOOD, config: { code: 0, stdout: `${url}\0` } });

// Plant (F22): put the password in the transfer's environment as `Redacted`, so its environment differs from slice 1's; give descriptor 3 to every command of the call; put the helper pins before
// `credential.helper=` so the reset clears ours; add the helper pins and a descriptor 3 with `none` too; write the host as the parsed host (`new URL(url).host`) in descriptor 3.
it.effect.prop(
  "F22 the credential reaches the transfer only: with a credential, the fetch command's pins hold slice 1's, then `credential.helper=` and one fixed helper pin that holds no secret, before the flags, its descriptor 3 got the protocol, the authority as written, then the user name and the password, no other command got a descriptor, and its environment is slice 1's; with none there is no helper pin and no descriptor",
  {
    drawn: anyCredentialArb,
    other: anyCredentialArb,
    host: fillerArb,
    port: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
  },
  ({ drawn, other, host, port }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const word = host.replaceAll(/[^a-z0-9]/gi, "x") || "x";
      const served = port === 443 || port === 80 ? 8443 : port;

      // Every kind of URL a credential goes with: https, with a port and with capital letters, an IPv6 host, and plain http to each address of this machine, with and without a port.
      const urls = [
        `https://${word}.test/r.git`,
        `https://${word.toUpperCase()}.Test:${served}/r.git`,
        `https://[::1]:${served}/r.git`,
        "http://127.0.0.1/r.git",
        `http://127.0.0.1:${served}/r.git`,
        "http://[::1]/r.git",
        `http://[::1]:${served}/r.git`,
      ];

      const helpers: Array<string> = [];

      for (const at of urls) {
        const protocol = at.slice(0, at.indexOf("://"));
        const authority = at.slice(protocol.length + 3).split("/")[0] ?? "";

        for (const given of [drawn, other]) {
          const place = `${at}, user ${JSON.stringify(given.username)}`;
          const { repo, stand } = yield* open(configured(at), "removes");
          const result = yield* askAs(repo, Option.some(credentialFrom(given)));
          expect(Result.isSuccess(result), `${place}: the call answers`).toBe(true);

          const calls = yield* stand.calls;
          const transfer = transferIn(calls);
          const config = calls.find((call) => call.verb === "config");
          const list = pinsIn(transfer);
          const reset = list.indexOf("credential.helper=");

          expect(reset, `${place}: the reset pin is there`).toBeGreaterThan(-1);
          expect(
            list.filter((pin) => pin.startsWith("credential.helper")).length,
            `${place}: the reset and one helper`,
          ).toBe(2);
          const helper = list[reset + 1] ?? "";
          expect(helper.startsWith("credential.helper=!"), `${place}: the helper runs in the shell`).toBe(true);
          helpers.push(helper);

          for (const pin of ASSIGNED) {
            const index = list.indexOf(pin);
            expect(index, `${place}: slice 1's pin ${pin} comes before the reset`).toBeGreaterThan(-1);
            expect(index < reset, `${place}: ${pin} is before the reset`).toBe(true);
          }

          expect(list.slice(reset + 2), `${place}: nothing is pinned after the helper`).toEqual([]);
          expect(
            transfer.args.indexOf(helper) < transfer.args.indexOf("fetch"),
            `${place}: the helper pin comes before the flags`,
          ).toBe(true);
          expect(transfer.rest.slice(-3), `${place}: the flags end with the URL as read and one refspec`).toEqual([
            "--",
            at,
            "+refs/heads/main*:refs/fetched/refs/heads/main*",
          ]);

          expect(
            descriptorText(transfer),
            `${place}: descriptor 3, the only one, got the protocol, the host as written, the user name and the password`,
          ).toBe(`${protocol}\n${authority}\nusername=${given.username}\npassword=${given.password}\n`);

          for (const call of calls.filter((each) => each !== transfer)) {
            expect(Object.keys(call.fds), `${place}: ${call.verb} got no extra descriptor`).toEqual([]);
          }

          expect(transfer.env, `${place}: the environment is slice 1's`).toEqual({ ...config?.env, GIT_ASKPASS: "" });
          expect(transfer.extendEnv, `${place}: no inherited environment`).toBe(false);
          expect(
            helper.includes(given.username) || helper.includes(given.password),
            `${place}: no secret in the helper`,
          ).toBe(false);
        }
      }

      expect(new Set(helpers).size, "the helper is the same text every time").toBe(1);

      // (k) the slot answers none, by the absent answer and by no slot at all: no helper pin, no descriptor.
      for (const [label, ask] of [
        ["a slot that answers none", (repo: Repository.Repository["Service"]) => askAs(repo, Option.none())],
        [
          "the none filler",
          (repo: Repository.Repository["Service"]) =>
            Effect.result(repo.fetch({ remote: named, under }).pipe(Effect.provide(Credentials.none))),
        ],
      ] as const) {
        const { repo, stand } = yield* open(GOOD, "removes");
        yield* ask(repo);
        const calls = yield* stand.calls;
        const transfer = transferIn(calls);
        const list = pinsIn(transfer);

        expect(
          list.filter((pin) => pin.startsWith("credential.helper")),
          `${label}: no helper pin`,
        ).toEqual([]);
        expect(list, `${label}: plain http is let through`).toContain("protocol.http.allow=always");

        for (const call of calls) {
          expect(Object.keys(call.fds), `${label}: ${call.verb} got no extra descriptor`).toEqual([]);
        }

        expect(transfer.env, `${label}: the environment is slice 1's`).toEqual({
          ...calls.find((call) => call.verb === "config")?.env,
          GIT_ASKPASS: "",
        });
      }
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** What git says: both values, so the scrub has something to find. */
const SAYS = (secrets: ReadonlyArray<string>) => `fatal: unable to access with ${secrets.join(" and ")}`;

// Plant (F24): drop the scrub; read stderr with `limits.bytes` only, so a secret across the mark leaves its first half; read it with `limits.bytes` plus the longest value, scrub and then cut (the old order), so a value that starts past
// `limits.bytes` and ends past the read leaves its first part, since the scrub moved it to before the cut; scrub with an empty list for `none`, through a pattern that matches the empty text.
it.effect.prop(
  "F24 the scrub is wired: with a credential, FetchFailed.stderr is the first limits.bytes bytes of everything git said with each value scrubbed, however far into it a value starts, past limits.bytes included, so no part of a value is left, for a user name and a password that hold each other or start each other, an empty one, pattern characters, and a secret across limits.bytes; with none it is the first limits.bytes bytes as git said them",
  {
    drawn: anyCredentialArb,
    small: Arbitrary.all([smallArb(1, 4), smallArb(1, 4)]),
    before: wideArb,
    between: wideArb,
    after: wideArb,
    most: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 700 }))),
    // How far before the mark the value that crosses it starts, which of the two values crosses, which one opens what git said, and the byte where git's stderr comes in two chunks: each drawn on its own.
    n: int(0, 1000),
    pick: int(0, 1),
    lead: int(0, 2),
    chunk: int(0, 1_000_000),
    // What follows the mark: each item is a value, both side by side, or both overlapping by each size they can, so a value starts at every depth past `limits.bytes`.
    crowd: Arbitrary.array(int(1, 64), { minLength: 250, maxLength: 260 }),
  },
  ({ drawn, small, before, between, after, most, n, pick, lead, chunk, crowd }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const reached: Array<string> = [];

      for (const [label, secrets] of SECRET_PAIRS(drawn.username, drawn.password, small)) {
        const [user, password] = secrets;
        const present = secrets.filter((secret) => secret !== "");
        const longest = Math.max(0, ...secrets.map((secret) => new TextEncoder().encode(secret).length));

        // The secret that crosses the mark starts `k` bytes before it, and every other occurrence lies whole before that. One of a single byte cannot cross it.
        const long = present.filter((secret) => new TextEncoder().encode(secret).length > 1);
        const crossing = pick === 0 ? (long[0] ?? "") : (long.at(-1) ?? "");
        const other = secrets.find((secret) => secret !== crossing) ?? "";
        const k = crossing === "" ? 0 : 1 + (n % (new TextEncoder().encode(crossing).length - 1));
        // Git's stderr may open with a value, so it is the first bytes a decoder reads.
        const opening = [user, password, ""][lead] ?? "";
        const head = `${opening}fatal: ${before} '${other}' ${between} `;
        const padded = `${head}${"x".repeat(Math.max(0, most - k - new TextEncoder().encode(head).length))}`;

        const items = [
          user,
          password,
          `${user}${password}`,
          ...everyOverlap(user, password),
          ...everyOverlap(password, user),
          ...everyOverlap(user, user),
          ...everyOverlap(password, password),
        ];

        const tail = crowd.map((item) => `${after} ${items[(item - 1) % items.length]}`).join("");

        const said = `${padded}${crossing}'${tail}`;

        if (crossing !== "") {
          const at = new TextEncoder().encode(said.slice(0, said.indexOf(crossing, padded.length))).length;
          expect(
            at < most && at + new TextEncoder().encode(crossing).length > most,
            `${label}: a secret crosses the mark`,
          ).toBe(true);

          // Past the mark, and past the longest read the plan once gave (the mark plus the longest value), secrets start at every depth.
          const last = new TextEncoder().encode(said.slice(0, said.lastIndexOf(crossing))).length;
          expect(last > most + longest * 20, `${label}: a value starts far past the mark`).toBe(true);
        }

        // Git's stderr comes in two chunks, cut at any byte, in the middle of a character too.
        const bytes = new TextEncoder().encode(said);
        const cut = chunk % (bytes.length + 1);
        const chunks = [bytes.subarray(0, cut), bytes.subarray(cut)];

        for (const code of [1, 128]) {
          const place = `${label}, exit ${code}`;

          const { repo } = yield* open({ ...GOOD, fetch: { code, stderr: chunks } }, "removes", { bytes: most });

          const result = yield* askAs(repo, Option.some(credentialFrom({ username: user, password })));
          expect(Result.isFailure(result), `${place}: the call fails`).toBe(true);

          if (Result.isFailure(result)) {
            expectFailure(
              result.failure,
              Remote.FetchFailed,
              { url: URL, code, stderr: cutBytes(redactedModel(said, secrets), most) },
              `${place}: stderr is the first bytes of the scrub of everything git said`,
            );
            const kept = Schema.is(Remote.FetchFailed)(result.failure) ? result.failure.stderr : "";
            expect(
              present.some((secret) => kept.includes(secret)),
              `${place}: no value is left whole`,
            ).toBe(false);
            expect(
              present.some(
                (secret) =>
                  secret.length >= 12 && (kept.includes(secret.slice(0, 12)) || kept.includes(secret.slice(-12))),
              ),
              `${place}: no first or last part of a value is left`,
            ).toBe(false);
          }

          // (k) the slot answers none: what git said is kept as slice 1 keeps it, with the values in it.
          const plain = yield* open({ ...GOOD, fetch: { code, stderr: chunks } }, "removes", { bytes: most });

          const unscrubbed = yield* askAs(plain.repo, Option.none());
          expect(Result.isFailure(unscrubbed), `${place}, none: the call fails`).toBe(true);

          if (Result.isFailure(unscrubbed)) {
            expectFailure(
              unscrubbed.failure,
              Remote.FetchFailed,
              { url: URL, code, stderr: cutBytes(said, most) },
              `${place}, none: stderr as git said it`,
            );
          }
        }

        reached.push(label);
      }

      // The worst case for a read that is too short: every byte before the cut is a value that shrinks as much as a value can, and that cannot overlap itself (40 bytes to the ten of
      // `<redacted>`), so the value that starts at the last scrubbed byte the cut keeps is only whole in a read that goes one value past the factor's reach.
      const bold = `${"a".repeat(39)}z`;
      const quiet = "b".repeat(30);
      const exact = 10 * Math.floor(most / 10) + 1;
      const crowded = bold.repeat(80);
      const worst = yield* open({ ...GOOD, fetch: { code: 128, stderr: crowded } }, "removes", { bytes: exact });
      const bad = yield* askAs(worst.repo, Option.some(credentialFrom({ username: bold, password: quiet })));
      expect(Result.isFailure(bad), "the worst case: the call fails").toBe(true);

      if (Result.isFailure(bad)) {
        expectFailure(
          bad.failure,
          Remote.FetchFailed,
          { url: URL, code: 128, stderr: cutBytes(redactedModel(crowded, [bold, quiet]), exact) },
          "the worst case: a value that starts at the last byte kept is whole in the read, so only its first scrubbed byte is kept",
        );
      }

      expect(reached, "every class of secret").toEqual(SECRET_CLASSES);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** One way the call ends after the transfer started, what the stand-in says to make it, and what the call then is. */
interface Ending {
  readonly label: string;
  readonly world: (said: string) => World;
  readonly limits: Parameters<typeof settings>[0];
  readonly kind: "ends" | "timeout" | "interrupt";
  readonly is: (outcome: Result.Result<unknown, FetchFailure> | undefined) => boolean;
}

const failsWith =
  (is: (error: FetchFailure) => boolean) => (outcome: Result.Result<unknown, FetchFailure> | undefined) =>
    outcome !== undefined && Result.isFailure(outcome) && is(outcome.failure);

const ENDINGS_Z: ReadonlyArray<Ending> = [
  {
    label: "an answer",
    world: () => ANSWER,
    limits: {},
    kind: "ends",
    is: (outcome) => outcome !== undefined && Result.isSuccess(outcome),
  },
  {
    label: "FetchFailed",
    world: (said) => ({ ...GOOD, fetch: { code: 128, stderr: said } }),
    limits: {},
    kind: "ends",
    is: failsWith(Schema.is(Remote.FetchFailed)),
  },
  {
    label: "TooMany",
    world: () => ({
      ...GOOD,
      refs: `${ID} commit  refs/fetched/refs/heads/main\n${ID} commit  refs/fetched/refs/heads/main/x\n`,
    }),
    limits: { refs: 1 },
    kind: "ends",
    is: failsWith(Schema.is(Repository.TooMany)),
  },
  {
    label: "HistoryTooShort",
    world: () => ({ ...GOOD, fetchedShallow: true }),
    limits: {},
    kind: "ends",
    is: failsWith(Schema.is(Repository.HistoryTooShort)),
  },
  {
    label: "RefNotCommit",
    world: () => ({ ...GOOD, refs: `${ID} tag  refs/fetched/refs/heads/main\n` }),
    limits: {},
    kind: "ends",
    is: failsWith(Schema.is(Repository.RefNotCommit)),
  },
  {
    label: "TimedOut",
    world: () => ({ ...GOOD, fetch: "hang" }),
    limits: {},
    kind: "timeout",
    is: failsWith(Schema.is(Repository.TimedOut)),
  },
  {
    label: "an interrupt from outside",
    world: () => ({ ...GOOD, fetch: "hang" }),
    limits: {},
    kind: "interrupt",
    is: (outcome) => outcome === undefined,
  },
];

const ENDING_LABELS = ENDINGS_Z.map((ending) => ending.label);

/** A call that ended one of these ways, and everything it left to read: the commands, the file system's events, the logs and the spans. */
const endedWith = (ending: Ending, answer: Option.Option<Credentials.Credential>, said: string) =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const spans: Array<Tracer.NativeSpan> = [];

    const logger = Logger.make((entry) => {
      logs.push(
        JSON.stringify([
          entry.message,
          entry.fiber.getRef(References.CurrentLogAnnotations),
          Cause.pretty(entry.cause),
        ]),
      );
    });

    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });

    const { repo, stand, disk } = yield* open(ending.world(said), "removes", {
      remote: "10 seconds",
      kill: "1 second",
      ...ending.limits,
    });

    const fiber = yield* Effect.forkDetach(
      askAs(repo, answer).pipe(
        Effect.provide(Logger.layer([logger])),
        Effect.provideService(References.MinimumLogLevel, "All"),
        Effect.withTracer(tracer),
      ),
    );

    yield* settle;
    yield* TestClock.adjust(Duration.millis(1));
    yield* settle;

    if (ending.kind === "timeout") {
      yield* TestClock.adjust(Duration.seconds(10));
      yield* settle;
    }

    if (ending.kind === "interrupt") {
      yield* Fiber.interrupt(fiber);
    }

    const outcome = ending.kind === "interrupt" ? undefined : yield* Fiber.join(fiber);

    return { outcome, calls: yield* stand.calls, events: yield* disk.events, logs, spans };
  });

/** Everything a call put anywhere but descriptor 3, as text. */
const everywhere = (ended: Effect.Success<ReturnType<typeof endedWith>>): ReadonlyArray<string> => {
  const outcome = ended.outcome;

  const result =
    outcome === undefined
      ? []
      : Result.isSuccess(outcome)
        ? [JSON.stringify(outcome.success)]
        : [
            String(outcome.failure),
            JSON.stringify(outcome.failure),
            Cause.pretty(Cause.fail(outcome.failure)),
            ...Object.values(outcome.failure).map((field) =>
              Predicate.isString(field) ? field : JSON.stringify(field),
            ),
          ];

  return [
    ...result,
    ...ended.calls.flatMap((call) => [
      JSON.stringify([call.args, call.env]),
      decoder.decode(call.input),
      ...Object.entries(call.fds)
        .filter(([name]) => !(call.verb === "fetch" && name === "fd3"))
        .map(([, fd]) => decoder.decode(fd.bytes)),
    ]),
    JSON.stringify(ended.events),
    JSON.stringify(ended.spans.map((span) => [span.name, [...span.attributes], span.events])),
    ...ended.logs,
  ];
};

// Plant (F25): put the credential in the URL (`https://u:p@...`); write the credential to a file in the folder for the helper to read; hand it on the transfer's stdin; `Effect.logDebug` the password in the adapter;
// leave git's stderr unscrubbed in `FetchFailed`.
it.effect.prop(
  "F25 [secrets] every `/process` output: with a drawn credential and each ending of the call after the transfer started, neither value is in any argument, environment value, stdin byte, file written, span, log line, failure or answer, in any form a leak takes; the only place either appears is the transfer's descriptor 3",
  { drawn: anyCredentialArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const reached: Array<string> = [];
      const said = SAYS([drawn.username, drawn.password]);

      for (const ending of ENDINGS_Z) {
        const ended = yield* endedWith(ending, Option.some(credentialFrom(drawn)), said);
        const text = everywhere(ended).join("\n");

        expect(ending.is(ended.outcome), `${ending.label}: the call ended so`).toBe(true);

        for (const secret of [drawn.username, drawn.password]) {
          for (const form of secretForms(secret)) {
            expect(text.includes(form), `${ending.label}: no output holds ${JSON.stringify(form)}`).toBe(false);
          }
        }

        const fd3 = descriptorText(transferIn(ended.calls)) ?? "";
        expect(
          fd3.includes(drawn.username) && fd3.includes(drawn.password),
          `${ending.label}: descriptor 3 holds both values`,
        ).toBe(true);
        reached.push(ending.label);
      }

      expect(reached, "every ending").toEqual(ENDING_LABELS);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant (F26): zero the bytes only after an answer, so a failure leaves them; zero them before the child ends, so descriptor 3 holds zeros; drop the zeroing.
it.effect.prop(
  "F26 scrubbed after: for each ending of the call after the transfer started, once the call has ended every byte of every chunk the transfer's descriptor 3 was given is 0, and the descriptor got the credential before; with none there is no such chunk",
  { drawn: anyCredentialArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];
      const said = SAYS([drawn.username, drawn.password]);

      for (const ending of ENDINGS_Z) {
        const ended = yield* endedWith(ending, Option.some(credentialFrom(drawn)), said);
        const fd3 = transferIn(ended.calls).fds["fd3"];

        expect(
          fd3?.bytes.some((byte) => byte !== 0),
          `${ending.label}: the child was given the credential`,
        ).toBe(true);
        expect(fd3?.chunks.length ?? 0, `${ending.label}: descriptor 3 was given a chunk`).toBeGreaterThan(0);

        for (const chunk of fd3?.chunks ?? []) {
          expect(chunk.length, `${ending.label}: the chunk has bytes`).toBeGreaterThan(0);
          expect(
            chunk.every((byte) => byte === 0),
            `${ending.label}: every byte of the chunk is zero`,
          ).toBe(true);
        }

        const none = yield* endedWith(ending, Option.none(), said);
        expect(Object.keys(transferIn(none.calls).fds), `${ending.label}, none: no descriptor, so no chunk`).toEqual(
          [],
        );
        reached.push(ending.label);
      }

      expect(reached, "every ending").toEqual(ENDING_LABELS);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant (F29): read the child's stdout to its end and then its stderr (`{ concurrency: 1 }` where `exec` reads them), so a child that waits for its stderr to be read before it ends its stdout blocks the call for good.
it.effect.prop(
  "F29 a command's stdout and stderr are read together: a child that ends its stdout only once its stderr is being read, and its stderr only once its stdout is, does not block the call, for the read of a named remote's URL and for the transfer, with a credential and with none",
  { drawn: anyCredentialArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];

      for (const [label, answer] of [
        ["none", Option.none()],
        ["a credential", Option.some(credentialFrom(drawn))],
      ] as const) {
        const { repo } = yield* open(
          {
            ...GOOD,
            config: { code: 0, stdout: `${URL}\0`, stderr: "note", readTogether: true },
            fetch: { code: 0, stdout: "out", stderr: "warning", readTogether: true },
          },
          "removes",
        );

        const fiber = yield* Effect.forkDetach(askAs(repo, answer));
        yield* settle;
        const ended = fiber.pollUnsafe() !== undefined;

        if (!ended) {
          yield* Fiber.interrupt(fiber);
        }

        expect(ended, `${label}: the call ended without waiting on one stream for the other`).toBe(true);
        const result = yield* Fiber.join(fiber);
        expect(Result.isSuccess(result), `${label}: the call answers`).toBe(true);
        reached.push(label);
      }

      expect(reached, "both slots").toEqual(["none", "a credential"]);
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);
