/**
 * Turns a start file, the installed packs and their hosts into a project's running programs. Every host of a project uses
 * this one part, so nothing here, or reached from here, exists only in Node. It takes a Ledger and a recovery, and opens
 * neither.
 */
import { TreeRefused } from "@kalfa/kernel";
import { EntryId, Ledger, type LedgerAdmission } from "@kalfa/ledger";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { Array as Arr, Context, Effect, Layer, Schema, type Scope } from "effect";
import { Digest, SecureRandom } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import type { Answers } from "./Defaults.ts";
import type { PayingHost } from "./node.ts";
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
/** A rule on every entry the project saves, and the tag that names it in a refusal. */
export interface HostAdmission {
  readonly tag: LedgerAdmission.AnyAdmission;
  readonly admission: LedgerAdmission.LedgerAdmission;
}
/** The hosts that answer some of the programs, with the rules on what those hosts save. */
export interface ProjectHosts<in Place> {
  /** The project's Ledger takes these when it opens, before `install` runs. */
  readonly admissions: readonly HostAdmission[];
  /** Opens these hosts for one project. */
  readonly install: (
    place: Place,
    host: PayingHost,
  ) => Effect.Effect<Context.Context<never>, OpenFailed | ProjectRefused, Scope.Scope>;
}
/** The packs a project has and the hosts they need, as one value: nothing can name a program and forget its host. */
export interface ProjectPrograms<in Place> {
  readonly packs: readonly Pack[];
  readonly hosts: readonly ProjectHosts<Place>[];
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

interface Admissions {
  readonly _: unique symbol;
}
/** The list and the Layer a Ledger takes, for rules whose tags are known only when the project opens. */
export const admitting = (admissions: readonly HostAdmission[]) => ({
  list: admissions.map(({ tag }) =>
    Context.Service<Admissions, LedgerAdmission.LedgerAdmission>(tag.key),
  ),
  layer: Layer.succeedContext(
    Context.makeUnsafe<Admissions>(
      new Map(admissions.map(({ tag, admission }) => [tag.key, admission])),
    ),
  ),
});
const isRepeated = (names: readonly string[]) => new Set(names).size < names.length;
/** The services of all hosts. Two that give the same service would leave open which one answers. */
const installAll = <Place>(hosts: readonly ProjectHosts<Place>[]) =>
  Effect.fnUntraced(function* (...given: Parameters<ProjectHosts<Place>["install"]>) {
    const services = yield* Effect.forEach(hosts, ({ install }) => install(...given));
    if (isRepeated(services.flatMap(({ mapUnsafe }) => [...mapUnsafe.keys()])))
      return yield* new ProjectRefused({ reason: lines.notLoaded });
    return Context.mergeAll(...services);
  });
export interface Limits {
  /** The waits before a program that died starts again. */
  readonly restart: ProcessLedger.Restart;
}

const registration = "/etc/config";
const unreadable = failed("storage");
/** What the packs' scripts ask when a start leaves an argument out: each role, and the operation it must answer. */
const askedOf = (packs: readonly Parameters<typeof checked>[0][]) =>
  packs
    .flatMap((pack) => [...(checked(pack)?.values() ?? [])].flatMap((room) => [...room.values()]))
    .flatMap(({ detail }) => (detail._tag === "script" ? detail.reading.nodes : []))
    .flatMap((line) => (line._tag === "args" ? line.items : []))
    .flatMap(({ default: asked }) =>
      asked ? [{ role: asked.actor.text, operation: asked.field.text }] : [],
    );
/** What loading a pack's scripts takes from the host: the runner it installs, and the start file whose names their roles mean. */
export interface Scripts {
  readonly interpreter: Parameters<typeof prepareWithInterpreter>[0];
  readonly source: string;
}

/** Check and load every program of the packs once. The rooms and the start file use the same values. */
export const prepare = Effect.fn("os.project.prepare")(
  function* <Place>(programs: ProjectPrograms<Place>, limits: Limits) {
    const admissions = programs.hosts.flatMap((host) => host.admissions);
    if (isRepeated(admissions.map(({ tag }) => tag.key)))
      return yield* new ProjectRefused({ reason: lines.notLoaded });
    const packs = yield* Effect.forEach(programs.packs, ({ name, files }) => assemble(name, files));
    const { config } = programs;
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
     * one that the start file starts under it. A role that nobody starts means a program that answers what the scripts ask of it, if there is
     * one: a line that lacks the role can then say which name is missing.
     *
     * A script that does not load with those programs may still have a running job, which took others. It loads with what such a job took, so
     * a changed start file takes no script away from a running job. Which job does not matter, since each one stands by its own choice.
     * Any other script that cannot be read is left out, and only the lines that name it are refused.
     */
    const withScripts = Effect.fn("os.project.scripts")(
      function* ({ interpreter, source }: Scripts) {
        const tree = yield* Tree;
        const held = yield* transaction(yield* Ledger, heldPrograms).pipe(
          Effect.mapError(unreadable),
        );
        const { entries } = installation;
        const { definitions } = review({ deploy: "scripts", source }, installation);
        const asked = askedOf(packs);
        const answering = (role: string) =>
          [...(installed ? [installed] : []), ...entries.values()].find(({ declaration }) =>
            asked.some(
              (one) =>
                one.role === role &&
                declaration.provides?.some(({ operation }) => operation === one.operation),
            ),
          );
        const answerers = asked.map(({ role }) => [role, answering(role)] as const);
        const named = [
          ...[...definitions.values()].map(({ name, program }) => [name, program] as const),
          ...held.names,
        ].map(([name, program]) => [name, entries.get(program)] as const);
        /** What each role means. The last one that names a program for it counts. */
        const actorsOf = (...meant: readonly (readonly [string, Entry | undefined])[]) =>
          new Map(
            meant.flatMap(([role, entry]) => {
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
            const loadWith = (actors: ReturnType<typeof actorsOf>) =>
              load(pack, path.slice(0, at), path.slice(at + 1), actors).pipe(
                Effect.mapError((error) =>
                  Schema.is(TreeRefused)(error) && error.reason === "unavailable"
                    ? unreadable(error)
                    : mismatch(error),
                ),
                Effect.provideService(Tree, tree),
              );
            const taken = held.jobs.flatMap(({ script, roles }) =>
              script === path ? [roles] : [],
            );
            return Arr.dedupe(taken).reduce(
              (loaded, roles) => {
                const took = [...roles].map(
                  ([role, program]) => [role, entries.get(program)] as const,
                );
                // A script that it calls may ask a role under another name, so the project's name for that role does not decide either.
                const again = () => loadWith(actorsOf(...named, ...answerers, ...took));
                return Effect.catchTag(loaded, "PackRefused", again);
              },
              loadWith(actorsOf(...answerers, ...named)),
            );
          },
        });
      },
      Effect.mapError((error) =>
        Schema.is(OpenFailed)(error) ? error : new ProjectRefused({ reason: lines.notLoaded }),
      ),
    );
    return {
      installation,
      changes,
      admissions,
      install: installAll(programs.hosts),
      answers,
      withScripts,
    };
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
