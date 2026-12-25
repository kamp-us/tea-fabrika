/** The agents process as `kalfa project serve agents` runs it. Every agent runs in a container: nothing here can run one in another way. */
import { NodeServices } from "@effect/platform-node";
import * as Builds from "@kalfa/ci/local";
import { SettingGroup } from "@kalfa/config";
import * as Container from "@kalfa/container";
import * as Worktree from "@kalfa/git/Worktree";
import {
  type OpenProcess,
  type ProjectProcess,
  ProjectRefused,
  settingsRefused,
} from "@kalfa/os/command";
import { Duration, Effect, Predicate, Record } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { readAgents, rowOf } from "./AgentSettings.ts";
import { lines, saying } from "./AgentsLines.ts";
import { type AgentsLocal, agentsProcess as openAgents } from "./AgentsProcess.ts";
import { sayingLogs } from "./BuildCommand.ts";
import * as ContainerSettings from "./ContainerSettings.ts";
import { checkGit, holdAgents } from "./LocalHosts.ts";
import { filling } from "./SessionFill.ts";

const refuse = (reason: string) => Effect.fail(new ProjectRefused({ reason }));

/** For one commit and its files as a pack, which goes through this process. The build host has the same limit. */
const PACK: Worktree.Limit = { bytes: 512 * 1024 * 1024, time: Duration.minutes(5) };
/** What a person's own file says of the container service on this computer. */
const computer = SettingGroup.make("kalfa", ContainerSettings.data);

/** Asks until the approved image is there, so a person hears at the start what every agent would wait for. */
const lookFor = (
  containers: Container.Containers,
  image: string,
  trouble: ReturnType<typeof saying>["trouble"],
) =>
  // Nothing is ever made under this name, so this removes nothing. It is the one question that says whether the image is there.
  containers
    .remove(Container.Spec.make({ name: "kalfa-look", labels: { "kalfa.look": "image" }, image }))
    .pipe(
      Effect.flatMap((found) =>
        found === "gone" ? Effect.succeed(true) : Effect.as(trouble({ reason: "image" }), false),
      ),
      Effect.catch((refused) => Effect.as(trouble(refused), false)),
      Effect.tap((there) => (there ? Effect.void : Effect.sleep("5 seconds"))),
      Effect.repeat({ until: (there) => there }),
    );

/** What the disposable trial's own entry adds. The installed `kalfa` gives none, and no setting stands for it. */
export interface Trial {
  /** The refusal of a project's file with a harness that is no chat. */
  readonly chatsOnly: string;
  readonly open: (
    folder: string,
    say: (text: string) => Effect.Effect<void>,
  ) => {
    /** The first line that its person reads, at each start. */
    readonly start: string;
    readonly local: Omit<AgentsLocal, "containers" | "spec" | "harnesses" | "fill" | "unpublished">;
  };
}

/** The agents process of the project. It is ready while the project is away too, and says what its agents wait for. */
export const agentsProcessWith = (trial?: Trial): ProjectProcess => ({
  role: "agents process",
  open: ({ settings, git }) =>
    Effect.gen(function* () {
      // First: one that waited here works by the file as it is then, and one that is refused has touched nothing of the other's.
      yield* holdAgents({ settings }).pipe(
        Effect.catchTag("HostsRefused", ({ message }) => refuse(message)),
      );
      const { image, size, cpus, memory, harnesses } = yield* readAgents(settings).pipe(
        Effect.mapError(settingsRefused),
      );
      const rows = Record.map(harnesses, rowOf);
      if (!Record.every(rows, Predicate.isNotUndefined)) return yield* refuse(lines.claude);
      if (trial && !Record.every(rows, ({ chat }) => chat === true))
        return yield* refuse(trial.chatsOnly);
      const { data } = yield* computer.pipe(
        Effect.provide(SettingGroup.layer(computer, { version: "0.0.0", repo: settings })),
        Effect.mapError(settingsRefused),
      );
      yield* checkGit({ git }, Worktree.PATH).pipe(
        Effect.catch((error) =>
          refuse(
            error._tag === "GitTooOld" ? lines.gitTooOld(error.found, error.needs) : lines.noGit,
          ),
        ),
      );
      const run = Effect.fnUntraced(function* ({ ready, line }: Parameters<OpenProcess["run"]>[0]) {
        const says = saying(line);
        const opened = trial?.open(settings, (say) => line("waiting", { say }));
        if (opened) yield* line("trial", { say: opened.start });
        const read = Builds.reader(yield* ChildProcessSpawner.ChildProcessSpawner);
        const containers = yield* Container.make(data === "" ? {} : { data });
        yield* openAgents(
          settings,
          {
            ...opened?.local,
            containers,
            spec: { image, size, cpus, memory },
            // Each of them speaks the same protocol over its standard input and output, and starts by its command alone.
            harnesses: rows,
            fill: (files) => (origin, home) =>
              Effect.flatMap(filling(files, { store: git, read }, PACK), (fill) =>
                fill(origin, home),
              ),
            // Nothing here asks for the end of a job yet, and a home that nobody can judge is never removed.
            unpublished: () => Effect.succeed("unread"),
          },
          says,
        ).pipe(
          Effect.catchTags({
            NoBook: () => refuse(lines.noBook),
            ConnectionFailed: () => refuse(lines.noSocket),
          }),
        );
        yield* ready;
        yield* lookFor(containers, image, says.trouble);
        return yield* Effect.never;
      });
      return {
        run: (says: Parameters<OpenProcess["run"]>[0]) =>
          run(says).pipe(
            Effect.scoped,
            Effect.provide([NodeServices.layer, sayingLogs(says.line)]),
          ),
        // Each agent's container stops with this process, and its files stay for the next start.
        stopped: Effect.undefined,
      };
    }).pipe(Effect.provide(NodeServices.layer)),
});
export const agentsProcess = agentsProcessWith();
