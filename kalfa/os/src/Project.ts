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
import type { ProjectHost } from "./node.ts";
import type { OpenFailed } from "./OpenFailed.ts";
import { lines } from "./ProjectLines.ts";
import { openStartup } from "./ProjectStart.ts";
import { StartupHost } from "./Start.ts";
import { prepareStartup } from "./StartFile.ts";

type Host = StartupHost["Service"];
type Build = Parameters<typeof openStartup>[0];

/** Why a project did not start, in words for the person who runs it. */
export class ProjectRefused extends Schema.TaggedError<ProjectRefused>()("ProjectRefused", {
  reason: Schema.NonEmptyString,
}) {}

/** What `assemble` takes: a pack's name and its files. */
export interface Pack {
  readonly name: string;
  readonly files: Parameters<typeof assemble>[1];
}
/** The packs a project has and the hosts they need, as one value: nothing can name a program and forget its host. */
export interface ProjectPrograms<in Place> {
  readonly packs: readonly Pack[];
  /** Opens the hosts these programs need, for one project. */
  readonly install: (
    place: Place,
    host: ProjectHost,
  ) => Effect.Effect<Context.Context<never>, OpenFailed | ProjectRefused, Scope.Scope>;
}
export interface Limits {
  /** The waits before a program that died starts again. */
  readonly restart: ProcessLedger.Restart;
}

/** Check and load every program of the packs once. The rooms and the start file use the same values. */
export const prepare = Effect.fn("os.project.prepare")(
  function* <Place>(programs: ProjectPrograms<Place>, limits: Limits) {
    const packs = yield* Effect.forEach(programs.packs, ({ name, files }) => assemble(name, files));
    const installation = yield* prepareStartup({ packs, changes: [], direct: [], ...limits });
    // The project tree lists what the packs bring, so that a member can start it by name.
    const changes = packs.flatMap((pack) => pack.changes);
    return { installation, changes, install: programs.install };
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.mapError(() => new ProjectRefused({ reason: lines.notLoaded })),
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
  const deploySource = (source: string) => {
    const request = EntryId.make(SecureRandom.uuidV4Unsafe());
    return startup
      .deploy({ request, deploy: request, source })
      .pipe(Effect.mapError(() => new ProjectRefused({ reason: lines.notStarted })));
  };
  return { ...startup, deploySource };
});
