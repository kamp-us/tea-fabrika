/**
 * Turns a start file, the installed packs and their hosts into a project's running programs. Every host of a project uses
 * this one part, so nothing here, or reached from here, exists only in Node. It takes a Ledger and a recovery, and opens
 * neither.
 */
import { EntryId, type Ledger, type LedgerAdmission } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Result, Schema, type Scope } from "effect";
import { Digest, SecureRandom } from "effect/crypto";

import type { AgentDesk } from "./AgentDesk.ts";
import { assemble } from "./build-pack.ts";
import type { Answers } from "./Defaults.ts";
import type { AgentHost, PayingHost } from "./node.ts";
import type { OpenFailed } from "./OpenFailed.ts";
import { installed as installedIn, mismatch, type PackRefused } from "./Pack.ts";
import type { TurnHosts } from "./PaidTurns.ts";
import { lines } from "./ProjectLines.ts";
import { type ScriptHost, installedTree, scriptsOf } from "./ProjectScripts.ts";
import { openStartup } from "./ProjectStart.ts";
import { StartupHost } from "./Start.ts";
import { faultyIn, prepareStartup } from "./StartFile.ts";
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

/** What `assemble` takes, a pack's name and its files, with the pack's documents beside them. */
export interface Pack {
  readonly name: string;
  readonly files: Parameters<typeof assemble>[1];
  /** Each Markdown file of the pack, with the very bytes it was written with. What one is for is the project's business. */
  readonly documents: readonly { readonly path: string; readonly bytes: Uint8Array }[];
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
type Turns = ReturnType<PayingHost["turns"]>;
/** The host that each one in the list gets. Its paid turns are ready made with the project's one budget, so none can name another. */
export interface ListedHost extends Omit<PayingHost, "turns"> {
  /** The same value for every host. `own` is always there: a project with a list is opened with one command key. */
  readonly turns: Turns & { readonly own: NonNullable<Turns["own"]> };
}
/** The hosts that answer some of the programs, with the rules on what those hosts save. */
export interface ProjectHosts<in Place> {
  /** The project's Ledger takes these when it opens, before `install` runs. */
  readonly admissions: readonly HostAdmission[];
  /** Opens these hosts for one project. */
  readonly install: (
    place: Place,
    host: ListedHost,
  ) => Effect.Effect<Context.Context<never>, OpenFailed | ProjectRefused, Scope.Scope>;
}
/** The agents that people may summon on a project. No start file or room starts their program, only `desk` does. */
export interface ProjectAgents<in Place> {
  /** Raise it when the program changes what it takes or saves. An agent opens again only under the version it started with. */
  readonly version: ProgramVersion;
  /** Gives the program its host of turns. It opens with the project's other hosts, before any agent runs. */
  readonly turns: ProjectHosts<Place>;
  /** The program every summoned agent runs, with the desk that starts that very program. */
  readonly make: (restart: Limits["restart"]) => {
    readonly program: Program.Any;
    /** Opened once the project is, since only then the project can start an agent. */
    readonly desk: (
      place: Place,
      host: AgentHost & { readonly ledger: Ledger["Service"] },
    ) => Effect.Effect<AgentDesk, ProjectRefused>;
  };
}
/** The packs a project has and the hosts they need, as one value: nothing can name a program and forget its host. */
export interface ProjectPrograms<in Place> {
  readonly packs: readonly Pack[];
  readonly hosts: readonly ProjectHosts<Place>[];
  readonly agents?: ProjectAgents<Place>;
  /** The program that answers for the project's settings, and how to read those answers. A project may have none. */
  readonly config?: {
    readonly file: Config;
    /** What a start file is accepted with, for the version of `/etc/config` that this project runs. */
    readonly answers: (
      place: Place,
      version: ProgramVersion,
    ) => Effect.Effect<Answers, ProjectRefused>;
  };
  /** What only this project can say of a paid turn: its tickets, and what a job may spend. Without it no paid turn starts. */
  readonly turns?: (place: Place) => Effect.Effect<TurnHosts, ProjectRefused>;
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
const noTurns: TurnHosts = {
  budget: () => Result.succeed(undefined),
  current: () => Result.fail("This project says nothing of paid turns."),
};
/** The services of all hosts. Two that give the same service would leave open which one answers. */
const installAll = <Place>({ hosts, turns }: ProjectPrograms<Place>) =>
  Effect.fnUntraced(function* (place: Place, host: PayingHost) {
    const made = host.turns(turns ? yield* turns(place) : noTurns);
    const { own } = made;
    if (!own) return yield* new ProjectRefused({ reason: lines.noKey });
    const given: ListedHost = { ...host, turns: { ...made, own } };
    const services = yield* Effect.forEach(hosts, ({ install }) => install(place, given));
    if (isRepeated(services.flatMap(({ mapUnsafe }) => [...mapUnsafe.keys()])))
      return yield* new ProjectRefused({ reason: lines.notLoaded });
    return Context.mergeAll(...services);
  });
export interface Limits {
  /** The waits before a program that died starts again. */
  readonly restart: ProcessLedger.Restart;
  /** What the packs' scripts load with. */
  readonly scripts: ScriptHost;
}

const registration = "/etc/config";

/** Check and load every program of the packs once. The rooms and the start file use the same values. */
export const prepare = Effect.fn("os.project.prepare")(
  function* <Place>(programs: ProjectPrograms<Place>, { restart, scripts }: Limits) {
    const { agents } = programs;
    const hosts = [...programs.hosts, ...(agents ? [agents.turns] : [])];
    const admissions = hosts.flatMap((host) => host.admissions);
    if (isRepeated(admissions.map(({ tag }) => tag.key)))
      return yield* new ProjectRefused({ reason: lines.notLoaded });
    const packs = yield* Effect.forEach(programs.packs, ({ name, files }) =>
      assemble(name, files, "leave out"),
    );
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
    const started = yield* prepareStartup({
      packs,
      changes: own,
      direct,
      restart,
      script: scriptsOf(packs, scripts),
    });
    const installation = { ...started, onlyAtPrompt: true } as const;
    const installed = installation.entries.get(registration);
    if (config && !installed) return yield* mismatch();
    // The project tree lists what the project and its packs bring, so that a member can start it by name.
    // A saved name keeps its first version (4237), so a script that has a fault gets its name only once it is corrected.
    const faulty = faultyIn(installation.unloaded);
    const changes = [
      ...own,
      ...packs.flatMap((pack) => {
        const rooms = installedIn(pack);
        return pack.changes.filter(({ parent, entry }) => {
          const path = rooms?.get(parent)?.get(entry.name)?.path;
          return path === undefined || !faulty.includes(path);
        });
      }),
    ];
    /** The answers to accept with a start file, or none for a project without a config. */
    const answers = (place: Place): Effect.Effect<Answers | undefined, ProjectRefused> =>
      config && installed ? config.answers(place, installed.version) : Effect.succeed(undefined);
    // A script's runner reads the rooms it was loaded with. `Given.ts` hands this tree to those runners alone.
    const scripted = [...installation.entries.values()].some(({ plan }) => plan);
    const rooms = scripted
      ? Context.make(Tree, installedTree(installation.tree, scripts))
      : Context.empty();
    return {
      installation,
      changes,
      /** The scripts that a person has to correct. The approved file may still name them. */
      faulty,
      admissions,
      install: (place: Place, host: PayingHost) =>
        Effect.map(installAll({ ...programs, hosts })(place, host), (services) =>
          Context.merge(services, rooms),
        ),
      agents: agents && { version: agents.version, ...agents.make(restart) },
      answers,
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
