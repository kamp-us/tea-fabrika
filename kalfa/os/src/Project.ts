/**
 * Turns a start file, the installed packs and their hosts into a project's running programs. Every host of a project uses
 * this one part, so nothing here, or reached from here, exists only in Node. It takes a Ledger and a recovery, and opens
 * neither.
 */
import { EntryId } from "@kalfa/ledger";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { type Context, Effect, Schema, type Scope } from "effect";
import { Digest, SecureRandom } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import type { Answers } from "./Defaults.ts";
import type { ProjectHost } from "./node.ts";
import type { OpenFailed } from "./OpenFailed.ts";
import { mismatch, type PackRefused } from "./Pack.ts";
import { lines } from "./ProjectLines.ts";
import { openStartup } from "./ProjectStart.ts";
import { prepareWithInterpreter } from "./Script.ts";
import { StartupHost } from "./Start.ts";
import { prepareStartup, review } from "./StartFile.ts";
import { Tree } from "./Tree.ts";
import { TreeChange } from "./TreeLedger.ts";
import type { ProgramVersion } from "./version.ts";

type Host = StartupHost["Service"];
type Build = Parameters<typeof openStartup>[0];

/** Why a project did not start, in words for the person who runs it. */
export class ProjectRefused extends Schema.TaggedError<ProjectRefused>()("ProjectRefused", {
  reason: Schema.NonEmptyString,
}) {}

const refuse = (reason: string) => Effect.mapError(() => new ProjectRefused({ reason }));

/** What `assemble` takes: a pack's name and its files. */
export interface Pack {
  readonly name: string;
  readonly files: Parameters<typeof assemble>[1];
}
/** The project's own `/etc/config`: its version and how to load it. */
export interface Config {
  readonly version: ProgramVersion;
  readonly load: Effect.Effect<unknown, PackRefused>;
}
/** The packs a project has and the hosts they need, as one value: nothing can name a program and forget its host. */
export interface ProjectPrograms<in Place> {
  readonly packs: readonly Pack[];
  /** Opens the hosts these programs need, for one project. */
  readonly install: (
    place: Place,
    host: ProjectHost,
  ) => Effect.Effect<Context.Context<never>, OpenFailed | ProjectRefused, Scope.Scope>;
  /** The program that answers for the project's settings, and how to read those answers. A project may have none. */
  readonly config?: {
    readonly file: Config;
    /** What a start file is accepted with, for the version of `/etc/config` that this project runs. */
    readonly answers: (
      place: Place,
      version: ProgramVersion,
    ) => Effect.Effect<Answers, ProjectRefused>;
  };
}
export interface Limits {
  /** The waits before a program that died starts again. */
  readonly restart: ProcessLedger.Restart;
}

const registration = "/etc/config";
/** What loading a pack's scripts takes from the host: the runner it installs, and the start file whose names their roles mean. */
export interface Scripts {
  readonly interpreter: Parameters<typeof prepareWithInterpreter>[0];
  readonly source: string;
}

/** Check and load every program of the packs once. The rooms and the start file use the same values. */
export const prepare = Effect.fn("os.project.prepare")(
  function* <Place>(programs: ProjectPrograms<Place>, limits: Limits) {
    const packs = yield* Effect.forEach(programs.packs, ({ name, files }) => assemble(name, files));
    const { config, install } = programs;
    const own = config
      ? [
          TreeChange.cases.added.make({
            parent: "etc",
            entry: { kind: "program", name: "config", id: config.file.version },
          }),
        ]
      : [];
    const direct = config ? [{ ...config.file, room: "etc", path: registration }] : [];
    const options = { packs, changes: own, direct, ...limits };
    const installation = yield* prepareStartup(options);
    const installed = installation.entries.get(registration);
    if (config && !installed) return yield* mismatch();
    // The project tree lists what the project and its packs bring, so that a member can start it by name.
    const changes = [...own, ...packs.flatMap((pack) => pack.changes)];
    /** The answers to accept with a start file, or none for a project without a config. */
    const answers = (place: Place): Effect.Effect<Answers | undefined, ProjectRefused> =>
      config && installed ? config.answers(place, installed.version) : Effect.succeed(undefined);
    /**
     * The same programs with the packs' scripts. A role that a script names means the program that the start file starts under that name.
     * A script that cannot be read is left out, and only the lines that name it are refused.
     */
    const withScripts = Effect.fn("os.project.scripts")(function* ({
      interpreter,
      source,
    }: Scripts) {
      const tree = yield* Tree;
      const { definitions } = review({ deploy: "scripts", source }, installation);
      const actors = new Map(
        Array.from(definitions.values(), ({ name, program, version, room }) => {
          const { declaration } = installation.entries.get(program)!;
          return [name, { registration: program, version, room, declaration }];
        }),
      );
      const load = prepareWithInterpreter(interpreter);
      return yield* prepareStartup({
        ...options,
        script: ({ path }) => {
          const at = path.lastIndexOf("/");
          const pack = packs.find((_, i) => path.startsWith(`/packs/${programs.packs[i]!.name}/`))!;
          return load(pack, path.slice(0, at), path.slice(at + 1), actors).pipe(
            Effect.mapError(mismatch),
            Effect.provideService(Tree, tree),
          );
        },
      });
    }, refuse(lines.notLoaded));
    return { installation, changes, install, answers, withScripts };
  },
  Effect.provide(Digest.layerWebCrypto),
  refuse(lines.notLoaded),
);

export type Prepared<Place> = Effect.Success<ReturnType<typeof prepare<Place>>>;

/** What a host of a project gives its start file. */
export interface StartHost
  extends
    Omit<Host, "installation" | "available" | "authorize" | "contracts" | "supply">,
    Partial<Pick<Host, "available" | "authorize" | "contracts" | "supply">> {
  readonly build: Build;
}
/** A program may start only when it asks for no start-up action. Nothing saves such rights for a project yet. */
export const withoutActions: Host["grants"] = (_tx, _project, program, actions) =>
  program === "root" ? actions.join() === "start" : actions.length === 0;

export const start = Effect.fn("os.project.start")(function* (
  { installation }: { readonly installation: Host["installation"] },
  { build, ...host }: StartHost,
) {
  const startup = yield* openStartup(build).pipe(
    Effect.provideService(StartupHost, {
      available: () => true,
      authorize: () => true,
      contracts: new Map(),
      supply: () => undefined,
      ...host,
      installation,
    }),
  );
  /** Each open is a deploy of its own. The id of an earlier one would only repeat that one's answer. */
  const deploySource = (source: string, answers?: Answers) => {
    const request = EntryId.make(SecureRandom.uuidV4Unsafe());
    return startup
      .deploy({ request, deploy: request, source, ...(answers && { answers }) })
      .pipe(refuse(lines.notStarted));
  };
  return { ...startup, deploySource };
});
