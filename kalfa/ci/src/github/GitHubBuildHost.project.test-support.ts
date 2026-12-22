// What the laws of one build's lookup and proof read (GL1 to GL12): a project that closes and opens again over one stand-in GitHub and one Ledger, and
// the calls the laws make of the host and of CI.
import * as GitHub from "@kalfa/github";
import {
  type Array as Arr,
  Context,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  Predicate,
  Result,
  Scope,
} from "effect";

import { BuildRequest, type BuildId, type JobName } from "../Build.ts";
import { toCommit, toJob } from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import * as Builds from "../Builds.ts";
import { memoryLedger, toRepository } from "../CI.test-support.ts";
import * as CI from "../CI.ts";
import { Read } from "../Read.ts";
import { startedValues } from "../Settings.test-support.ts";
import { toClass, toRequest } from "../Slots.test-support.ts";
import { Start } from "../Slots.ts";
import type { Trouble } from "./GitHubBuildHost.reply.test-support.ts";
import {
  hostSettings,
  REPOSITORY,
  StandIn,
  standInLayer,
  type StandInOptions,
} from "./GitHubBuildHost.test-support.ts";
import * as GitHubBuildHost from "./index.ts";

/** How often every host of these laws polls. */
export const POLL = "10 seconds";

/** Every way one read of GitHub gives no answer the host can use. */
export const READ_TROUBLES: ReadonlyArray<Trouble> = [
  { kind: "status", status: 500 },
  { kind: "status", status: 403 },
  { kind: "drop" },
  { kind: "garbled" },
  { kind: "login", over: "Unavailable" },
];

/** The troubles a poll gets over by itself. */
export const PASSING: ReadonlyArray<Trouble> = [
  { kind: "status", status: 500 },
  { kind: "drop" },
  { kind: "login", over: "Unavailable" },
];

/** The one job that counts in the project's settings, and one that does not. */
export const ASKED: Arr.NonEmptyReadonlyArray<JobName> = [toJob("ci-required"), toJob("extra")];

interface ProjectOptions extends StandInOptions {
  readonly pageSize?: number;
  readonly slots?: number;
}

/** One project over one stand-in GitHub: each `open` is a new CI and a new host on the same Ledger, until its `close`. */
export const project = Effect.fnUntraced(function* (options: ProjectOptions) {
  const world = yield* Layer.build(
    standInLayer({ poll: POLL, startAs: "in_progress", ...options }),
  );
  const values = yield* startedValues({
    classes: ["land"],
    slots: options.slots ?? 3,
    jobs: [
      { name: "ci-required", counts: true },
      { name: "extra", counts: false },
    ],
    conflicts: 3,
  });
  const standIn = Context.get(world, StandIn);
  const settings = hostSettings({ pageSize: options.pageSize ?? 100 });
  const ledger = () => Layer.build(memoryLedger());
  let kept = yield* ledger();

  const open = Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer((exit) => Scope.close(scope, exit));
    const context = yield* CI.layer(values, toRepository("kamp-us/tea-fabrika")).pipe(
      Layer.provideMerge(GitHubBuildHost.layer({ repository: REPOSITORY, settings })),
      Layer.provide(Layer.succeedContext(Context.merge(world, kept))),
      Layer.buildWithScope(scope),
    );

    return {
      ci: Context.get(context, CI.CI),
      host: Context.get(context, BuildHost),
      close: Scope.close(scope, Exit.void),
    };
  });

  return {
    standIn,
    open,
    /** CI's record is gone: the next `open` starts from an empty Ledger. */
    loseRecord: Effect.map(ledger(), (empty) => {
      kept = empty;
    }),
  };
});

type Service = CI.CI["Service"];

/** CI's ask for a build of a commit. */
export const ask = (ci: Service, commit: string, request: string) =>
  ci.request(
    new BuildRequest({ commit: toCommit(commit), class: toClass("land") }),
    toRequest(request),
  );

/** Where a build stands: its tag. */
export const stands = (ci: Service, build: BuildId) =>
  Effect.map(ci.get(Read.build(build)), (now) => now._tag);

/** Every ending CI kept, as plain words: its build, its tag and each job's verdict. */
export const endings = (ci: Service) =>
  Effect.map(ci.get(Read.slots), (slots) =>
    slots.endings(Option.none()).map(({ ending }) => ({
      build: ending.build,
      tag: ending._tag,
      jobs: Predicate.isTagged(ending, "Canceled") ? {} : ending.jobs,
    })),
  );

/** The error's tag of a failed call, or `answered`. */
export const refusal = <A, E>(call: Effect.Effect<A, E>): Effect.Effect<string> =>
  Effect.map(Effect.result(call), (result) =>
    Result.isSuccess(result)
      ? "answered"
      : Predicate.hasProperty(result.failure, "_tag")
        ? String(result.failure._tag)
        : "untagged",
  );

/** The seat of a build, as CI gives it to the host. */
export const seatOf = (
  build: BuildId,
  commit: string,
  jobs: Arr.NonEmptyReadonlyArray<JobName> = ASKED,
): Start => new Start({ build, commit: toCommit(commit), jobs });

/** The host's lookup of one seat. A host that has none dies, saying so. */
export const lookup = (host: BuildHost["Service"], work: Start) =>
  host.lookup?.(work) ?? Effect.die("the GitHub host has no lookup");

/** A lookup as plain words: the host build's tag, `none`, or the error's tag. */
export const said = (host: BuildHost["Service"], work: Start): Effect.Effect<string> =>
  Effect.map(Effect.result(lookup(host, work)), (result) =>
    Result.isFailure(result)
      ? result.failure._tag
      : Option.match(result.success, { onNone: () => "none", onSome: (now) => now._tag }),
  );

/** The lines a scene logged that hold a text, each as its message and its data. */
export const logged = () => {
  const lines: Array<{ readonly message: string; readonly data: unknown }> = [];
  const logger = Logger.make((options) => {
    const [message, data] = Array.isArray(options.message) ? options.message : [options.message];
    lines.push({ message: String(message), data });
  });

  return { lines, layer: Logger.layer([logger]) };
};

/** A new host over a stand-in GitHub that is already there. */
export const hostOver = (world: Context.Context<GitHub.GitHub>) =>
  Layer.build(
    GitHubBuildHost.layer({ repository: REPOSITORY, settings: hostSettings() }).pipe(
      Layer.provide(Layer.succeedContext(world)),
    ),
  ).pipe(Effect.map((context) => Context.get(context, BuildHost)));

/** A stand-in GitHub, and a host over it with its proof of builds. */
export const proof = Effect.fnUntraced(function* ({
  pageSize = 100,
  logBytes = 8192,
  ...options
}: StandInOptions & { readonly pageSize?: number; readonly logBytes?: number }) {
  const context = yield* Layer.build(
    GitHubBuildHost.layerWithBuilds({
      repository: REPOSITORY,
      settings: hostSettings({ pageSize }),
      logBytes,
    }).pipe(Layer.provideMerge(standInLayer({ poll: POLL, startAs: "in_progress", ...options }))),
  );

  return {
    standIn: Context.get(context, StandIn),
    host: Context.get(context, BuildHost),
    builds: Context.get(context, Builds.Builds),
  };
});
