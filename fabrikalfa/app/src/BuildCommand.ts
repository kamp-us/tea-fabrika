/** The build host as `kalfa project serve builds` runs it, and `kalfa project cancel build`. Every job runs in a container: nothing here can run one in another way. */
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { Build } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { SettingGroup } from "@kalfa/config";
import * as Worktree from "@kalfa/git/Worktree";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import {
  type ApprovedPlace,
  fileRefused,
  type Line,
  type OpenProcess,
  type ProjectCancel,
  type ProjectProcess,
  ProjectRefused,
  settingsRefused,
} from "@kalfa/os/command";
import { Effect, Layer, Logger, Schema } from "effect";

import { lines, noteLine } from "./BuildLines.ts";
import * as ContainerSettings from "./ContainerSettings.ts";
import { buildOptions, buildsOf, checkGit, hasBuildHost, holdBuilds } from "./LocalHosts.ts";

const refuse = (reason: string) => () => new ProjectRefused({ reason });
const said = ({ message }: { readonly message: string }) => new ProjectRefused({ reason: message });

const containers = SettingGroup.make(
  "kalfa",
  Builds.image,
  Builds.size,
  Builds.cpus,
  Builds.memory,
  Builds.processes,
  Builds.tmp,
  Builds.stopWait,
  ContainerSettings.data,
);
/** What a part of the host logs is a line like the others. An error in a log is for no person. */
export const sayingLogs = (line: Line) =>
  Logger.layer([
    Logger.make(({ message }) => {
      const [say, ...more] = Array.isArray(message) ? message : [message];
      if (typeof say === "string" && !more.length) Effect.runSync(line("waiting", { say }));
    }),
  ]);
/** What the build host gives to its containers, from the settings of the project in this folder and the person's own. */
export const containerOptions = (settings: string) =>
  containers.pipe(
    Effect.provide(SettingGroup.layer(containers, { version: "0.0.0", repo: settings })),
    Effect.mapError(settingsRefused),
    Effect.map(({ stopWait, data, ...container }) => ({
      ...container,
      ...(data === "" ? {} : { data }),
      stopWait: Schema.decodeSync(Schema.DurationFromString)(stopWait),
    })),
  );
const placeOf = ({ settings, git }: ApprovedPlace) => ({
  settings,
  git,
  builds: buildsOf(settings),
});
const open = (path: string, reason: string) =>
  Effect.acquireRelease(
    Effect.try({
      try: () => new DatabaseSync(path, { timeout: 5_000 }),
      catch: refuse(reason),
    }),
    (db) => Effect.sync(() => db.close()),
  ).pipe(Effect.map(fromNodeSqlite));

/** Checks the Git in these folders, and says to a person what is wrong with it. A commit is packed by the one that `Worktree` finds, whatever their own `PATH` is. */
export const gitOf = (place: { readonly git: string }, path: string) =>
  checkGit(place, path).pipe(
    Effect.mapError((error) =>
      refuse(
        error._tag === "GitTooOld" ? lines.gitTooOld(error.found, error.needs) : lines.noGit,
      )(),
    ),
  );

/** The build host of the project. It says why a build does not go on, and leaves its jobs when it stops. */
export const buildProcess: ProjectProcess = {
  role: "build host",
  open: (approved) =>
    Effect.gen(function* () {
      const place = placeOf(approved);
      // First: a host that waited here works by the file as it is then, and one that is refused has touched nothing of the other's.
      yield* holdBuilds(place).pipe(Effect.mapError(said));
      const options = yield* buildOptions(place).pipe(
        Effect.catchTags({
          HostsRefused: ({ message }) => Effect.fail(fileRefused(message)),
          SettingsError: (error) => Effect.fail(settingsRefused(error)),
        }),
      );
      const container = yield* containerOptions(place.settings);
      yield* gitOf(place, Worktree.PATH);
      const runner = yield* Layer.build(
        Builds.containerRunner({
          ...container,
          builds: place.builds,
          gitDirectory: place.git,
        }),
        // Each value is checked where it is read, so only the two together can be wrong.
      ).pipe(Effect.mapError(refuse(lines.tmpTooLarge(container.tmp, container.memory))));
      return {
        run: ({ ready, line }: Parameters<OpenProcess["run"]>[0]) =>
          Effect.gen(function* () {
            return yield* Builds.serve({
              ...options,
              database: yield* open(place.builds, lines.noFile),
              tell: {
                ready,
                note: (build, note) => {
                  const { state, say } = noteLine(build, note);
                  return line(state, { build, say });
                },
              },
            });
          }).pipe(
            Effect.scoped,
            Effect.provideContext(runner),
            Effect.provide(sayingLogs(line)),
            Effect.catchTag("HostError", ({ taken }) =>
              refuse(taken ? lines.taken : lines.noFile)(),
            ),
          ),
        stopped: open(place.builds, lines.noFile).pipe(
          Effect.flatMap((database) => Builds.running({ database })),
          Effect.map(({ length }) => (length ? lines.jobsLeft(length) : undefined)),
          Effect.scoped,
          // The stop itself went well, so this only leaves its number out.
          Effect.catch(() => Effect.succeed(undefined)),
        ),
      };
    }).pipe(Effect.provide(NodeServices.layer)),
};

const REFUSED = {
  unknown: lines.unknownBuild,
  ended: lines.hasEnded,
  canceled: lines.wasCanceled,
  asked: lines.wasAsked,
} as const;
/** Ends one build for a person. It needs neither the project nor its build host to run. */
export const cancelBuild: ProjectCancel = (approved, id) =>
  Effect.gen(function* () {
    const place = placeOf(approved);
    const unknown = refuse(lines.unknownBuild(id));
    const build = yield* Schema.decodeUnknownEffect(Build.BuildId)(id).pipe(
      Effect.mapError(unknown),
    );
    // Opening the file would make it.
    if (!existsSync(place.builds)) return yield* unknown();
    const database = yield* open(place.builds, lines.noCancel);
    const answer = yield* Builds.cancel({ database }, build).pipe(
      Effect.mapError(refuse(lines.noCancel)),
    );
    if (answer._tag === "Done") return { state: "canceled", build, say: lines.canceled(build) };
    const running = yield* hasBuildHost(place);
    if (answer._tag === "Refused") return yield* refuse(REFUSED[answer.because](build, running))();
    return {
      state: "canceling",
      build,
      say: running ? lines.ending(build) : lines.endsLater(build),
    };
  }).pipe(Effect.scoped);
