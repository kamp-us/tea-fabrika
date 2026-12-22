// The stand-in world of the git-binary adapter's fetch laws (ProcessFetch.test.ts and ProcessFetch.credential.test.ts): what the
// stand-in's git says to each command of a fetch, a file system that records what the call did to it and can wait or refuse, and the
// adapter opened on both.
import {
  Arbitrary,
  ConfigProvider,
  Context,
  Deferred,
  Effect,
  Layer,
  PlatformError,
  Ref as Cell,
  Schema,
} from "effect";
import * as FileSystem from "effect/FileSystem";

import * as Credentials from "./Credentials.ts";
import { ORIGIN } from "./Fetch.test-support.ts";
import * as ProcessRepository from "./ProcessRepository.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import { standIn, type Call, type Reply } from "./StandIn.test-support.ts";

export const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

export const PATH = "repo.git";

export const GIT_DIR = "/work/repo.git";

export const OBJECTS = "/work/repo.git/objects";

export const URL = "https://example.test/r.git";

export const ID = "a".repeat(40);

export const callAt = (calls: ReadonlyArray<Call>, index: number): Call => {
  const call = calls[index];

  if (call === undefined) {
    throw new Error(`the stand-in saw no command ${index}`);
  }

  return call;
};

export const refName = (text: string): Ref.RefName => Schema.decodeUnknownSync(Ref.RefName)(text);

/** What the stand-in's git says to each command of a fetch. */
export interface World {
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
  /** What `index-pack` says of each pack a strict fetch asks it to check: that it is good, when a law does not say. */
  readonly check?: (call: Call) => Reply;
}

export const GOOD: World = {
  config: { code: 0, stdout: `${URL}\0` },
  repositoryShallow: false,
  fetchedShallow: false,
  fetch: { code: 0 },
  refs: "",
};

export const gitDirectory = (call: Call): string =>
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
            stdout:
              world.probe ??
              `${world.repositoryShallow}\n${world.format ?? "sha1"}\n${GIT_DIR}\n${OBJECTS}\n`,
          };
        }

        return {
          code: 0,
          stdout: gitDirectory(call).endsWith("fetch.git") ? `${world.fetchedShallow}\n` : ".\n",
        };
      case "fetch":
        return world.fetch;
      case "for-each-ref":
        return { code: 0, stdout: world.refs };
      case "index-pack":
        return world.check?.(call) ?? { code: 0 };
      default:
        return { code: 0 };
    }
  };

/** One thing the call did to the file system, and how many commands had run by then. */
export interface Event {
  readonly op:
    | "makeTempDirectory"
    | "writeFileString"
    | "readDirectory"
    | "rename"
    | "refusedRename"
    | "remove";
  readonly path: string;
  readonly other?: string | undefined;
  readonly data?: string;
  readonly options?: unknown;
  readonly commands: number;
}

export type Removal = "removes" | "fails" | "hangs";

/** The packs a fetch leaves in the fresh directory, in no helpful order, beside a half-written one. */
export const LISTING = ["pack-1.idx", "tmp_pack_x", "pack-1.pack", "pack-1.rev"];

/** The same pack as git writes it before 2.41 without the pin: no `.rev`, so the stow has two renames. */
export const LISTING_NO_REV = ["pack-1.idx", "tmp_pack_x", "pack-1.pack"];

/** Where the file system waits, after the call it names has run: the packs' listing, or the rename of a `.pack`, a `.rev` or an `.idx`. */
export type Hold = "listing" | "pack" | "rev" | "idx";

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

const recording = (
  stand: { readonly calls: Effect.Effect<ReadonlyArray<Call>> },
  removal: Removal,
  options: Disk,
) =>
  Effect.gen(function* () {
    const events = yield* Cell.make<ReadonlyArray<Event>>([]);
    const reached = yield* Deferred.make<void>();
    const opened = yield* Deferred.make<void>();
    let made = 0;
    let renamed = 0;

    // The call of that kind runs, and then the call waits for the law to open the gate.
    const held = (at: Hold) =>
      options.hold === at
        ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(opened))
        : Effect.void;

    const note = (event: Omit<Event, "commands">) =>
      Effect.flatMap(stand.calls, (calls) =>
        Cell.update(events, (all) => [...all, { ...event, commands: calls.length }]),
      );

    const makeTempDirectory: FileSystem.FileSystem["makeTempDirectory"] = (options) => {
      const folder = `${options?.directory}/${options?.prefix}${(made += 1)}`;

      return Effect.as(
        note({
          op: "makeTempDirectory",
          path: options?.directory ?? "",
          other: options?.prefix,
          data: folder,
        }),
        folder,
      );
    };

    const remove: FileSystem.FileSystem["remove"] = (path, options) =>
      Effect.andThen(note({ op: "remove", path, options }), ending(removal));

    const layer = FileSystem.layerNoop({
      makeTempDirectory,
      // As the Node file system makes one: the release removes the folder, and dies when the removal fails, which no time limit can drop.
      makeTempDirectoryScoped: (options) =>
        Effect.acquireRelease(makeTempDirectory(options), (dir) =>
          Effect.orDie(remove(dir, { recursive: true })),
        ),
      writeFileString: (path, data) => note({ op: "writeFileString", path, data }),
      readDirectory: (path) =>
        Effect.as(Effect.andThen(note({ op: "readDirectory", path }), held("listing")), [
          ...(options.listing ?? LISTING),
        ]),
      rename: (from, to) => {
        renamed += 1;

        if (renamed === options.refuse) {
          return Effect.andThen(
            note({ op: "refusedRename", path: from, other: to }),
            Effect.fail(refusedRename),
          );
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

export const open = (
  world: World,
  removal: Removal,
  limits: Parameters<typeof settings>[0] = {},
  options: Disk = {},
) =>
  Effect.gen(function* () {
    const stand = yield* standIn(script(world));
    const disk = yield* recording(stand, removal, options);

    const context = yield* Layer.build(
      ProcessRepository.layer({ path: PATH, settings: settings(limits) }).pipe(
        Layer.provide(Layer.mergeAll(stand.layer, disk.layer)),
      ),
    );

    return { repo: Context.get(context, Repository.Repository), stand, disk };
  }).pipe(
    Effect.provide(
      ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/usr/bin:/bin" } })),
    ),
  );

export type FetchFailure = Effect.Error<ReturnType<Repository.Repository["Service"]["fetch"]>>;

export const named = Remote.named(ORIGIN);

export const under = refName("refs/heads/main");

export const ask = (
  repo: Repository.Repository["Service"],
  remote: Remote.Remote = named,
  wanted = under,
  strict: { readonly strict?: boolean } = {},
) =>
  Effect.result(
    repo.fetch({ remote, under: wanted, ...strict }).pipe(Effect.provide(Credentials.none)),
  );

export const folderMade = (events: ReadonlyArray<Event>): string =>
  events.find((event) => event.op === "makeTempDirectory")?.data ?? "";

export const ANSWER: World = { ...GOOD, refs: `${ID} commit  refs/fetched/refs/heads/main\n` };
