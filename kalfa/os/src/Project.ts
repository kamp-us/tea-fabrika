/**
 * Turns a start file, the installed packs and their hosts into a project's running programs. Every host of a project uses
 * this one part, so nothing here, or reached from here, exists only in Node. It takes a Ledger and a recovery, and opens
 * neither.
 */
import { TreeRefused } from "@kalfa/kernel";
import { EntryId, Ledger } from "@kalfa/ledger";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { type Context, Effect, Schema, type Scope } from "effect";
import { Digest, SecureRandom } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import type { Answers } from "./Defaults.ts";
import type { ProjectHost } from "./node.ts";
import { failed, OpenFailed } from "./OpenFailed.ts";
import { installed as checked, mismatch, type PackRefused } from "./Pack.ts";
import { lines } from "./ProjectLines.ts";
import { openStartup } from "./ProjectStart.ts";
import { prepareWithInterpreter } from "./Script.ts";
import { StartupHost } from "./Start.ts";
import { type Entry, prepareStartup, review } from "./StartFile.ts";
import { heldPrograms, transaction } from "./StartLedger.ts";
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
const unreadable = failed("storage");
/** The roles that the packs' scripts ask for an argument that a start leaves out. */
const askedOf = (packs: readonly Parameters<typeof checked>[0][]) =>
  packs
    .flatMap((pack) => [...(checked(pack)?.values() ?? [])].flatMap((room) => [...room.values()]))
    .flatMap(({ detail }) => (detail._tag === "script" ? detail.reading.nodes : []))
    .flatMap((line) => (line._tag === "args" ? line.items : []))
    .flatMap((item) => item.default?.actor.text ?? []);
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
     * The same programs with the packs' scripts. A role that a script names means the program the project holds under that name, or else the
     * one that the start file starts under it. So a start file that loses a name takes no script away from a running job. A role that nobody
     * starts and a script asks for a default means the program that would answer: the line that lacks it can then say which name is missing.
     * A script that cannot be read is left out, and only the lines that name it are refused.
     */
    const withScripts = Effect.fn("os.project.scripts")(
      function* ({ interpreter, source }: Scripts) {
        const tree = yield* Tree;
        const held = yield* transaction(yield* Ledger, heldPrograms).pipe(
          Effect.mapError(unreadable),
        );
        const { entries } = installation;
        const { definitions } = review({ deploy: "scripts", source }, installation);
        const answering = (role: string) =>
          installed ?? [...entries.values()].find(({ declaration }) => declaration.name === role);
        const meant = new Map<string, Entry | undefined>(
          askedOf(packs).map((role) => [role, answering(role)]),
        );
        for (const { name, program } of definitions.values()) meant.set(name, entries.get(program));
        for (const [role, program] of held)
          if (entries.has(program)) meant.set(role, entries.get(program));
        const actors = new Map(
          [...meant].flatMap(([role, entry]) => {
            if (!entry) return [];
            const { source, version, declaration } = entry;
            return [[role, { ...source, version, declaration }] as const];
          }),
        );
        const load = prepareWithInterpreter(interpreter);
        return yield* prepareStartup({
          ...options,
          script: ({ path }) => {
            const at = path.lastIndexOf("/");
            const pack = packs.find((_, i) =>
              path.startsWith(`/packs/${programs.packs[i]!.name}/`),
            )!;
            return load(pack, path.slice(0, at), path.slice(at + 1), actors).pipe(
              Effect.mapError((error) =>
                Schema.is(TreeRefused)(error) && error.reason === "unavailable"
                  ? unreadable(error)
                  : mismatch(error),
              ),
              Effect.provideService(Tree, tree),
            );
          },
        });
      },
      Effect.mapError((error) =>
        Schema.is(OpenFailed)(error) ? error : new ProjectRefused({ reason: lines.notLoaded }),
      ),
    );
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
