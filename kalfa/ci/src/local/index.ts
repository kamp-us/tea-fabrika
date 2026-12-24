/** A local build host for one repository. The application supplies independent SQLite connections. */
import { Setting } from "@kalfa/config";
import { Spec } from "@kalfa/container";
import { Schema } from "effect";

import { Commands } from "./Store.ts";

export { Builds, Note, Trouble } from "../Builds.ts";
export { type ContainerOptions, containerRunner, reader } from "./ContainerRunner.ts";
export { type JobKey, JobRunner, type JobState, RunnerRefused, type Work } from "./JobRunner.ts";
export {
  cancel,
  type ClientOptions,
  type History,
  history,
  type HostOptions,
  layer,
  running,
  serve,
  type Tell,
} from "./LocalBuildHost.ts";
export { type Canceled, Evidence } from "./Store.ts";

/** The host and each reader check for new work or changes once per second by default. */
export const pollInterval = Setting.make("ci.local.poll-interval", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("1 second")),
  Setting.withDescription("How long the local build host and its readers wait between checks."),
);

/** How much of each job's output the host keeps, from its end. */
export const logBytes = Setting.make(
  "ci.local.log-bytes",
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
).pipe(
  Setting.withDefault(8192),
  Setting.withDescription("The most bytes of its output the local build host keeps for each job."),
);

/** A child the job left behind can hold its output open, so the host stops waiting. */
export const logWait = Setting.make("ci.local.log-wait", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("1 second")),
  Setting.withDescription(
    "How long the local build host waits, once a job exited, for the rest of its output.",
  ),
);

/** How often the host tries again what the container tool refused. */
export const retryInterval = Setting.make("ci.local.retry-interval", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("30 seconds")),
  Setting.withDescription(
    "How long the local build host waits before it tries again to start a job that could not start, or to remove its container.",
  ),
);

/** A canceled job is asked to end first. */
export const stopWait = Setting.make("ci.local.stop-wait", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("5 seconds")),
  Setting.withDescription("How long a canceled job has to end by itself, before it is killed."),
);

/** The image each job's container is made from. It has no default, and only the project's own file may set it. */
export const image = Setting.make("ci.local.image", Spec.fields.image).pipe(
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "The container image each job runs in, by its name and digest on this computer, as name@sha256:... It is never pulled.",
  ),
);

/** How much of the computer one job may use. The host may run as many builds at once as CI has slots. */
export const size = Setting.make("ci.local.size", Spec.fields.size).pipe(
  Setting.withDefault("20G"),
  Setting.withDescription(
    "How large the volume of one job may grow, as a number and K, M, G or T.",
  ),
);
export const cpus = Setting.make("ci.local.cpus", Spec.fields.cpus).pipe(
  Setting.withDefault(2),
  Setting.withDescription("How many processors one job gets."),
);
export const memory = Setting.make("ci.local.memory", Spec.fields.memory).pipe(
  Setting.withDefault("2G"),
  Setting.withDescription("How much memory one job gets, as a number and M or G."),
);
export const processes = Setting.make("ci.local.processes", Spec.fields.processes).pipe(
  Setting.withDefault(1024),
  Setting.withDescription(
    "How many processes and threads one job may have at once. A job on many processors may need more.",
  ),
);
export const tmp = Setting.make("ci.local.tmp", Spec.fields.tmp).pipe(
  Setting.withDefault("256M"),
  Setting.withDescription(
    "How much /tmp may hold in one job. It is part of the job's memory, so it has to be below it.",
  ),
);

/** What each job runs. It has no default, and only the project's own file may set it. */
export const commands = Setting.make("ci.local.commands", Commands).pipe(
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    'The program and arguments the local build host runs for each job, as lint = ["pnpm", "lint"].',
  ),
);
