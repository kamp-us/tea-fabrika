/** A local build host for one repository. The application supplies independent SQLite connections. */
import { Setting } from "@kalfa/config";
import { Schema } from "effect";

import { Commands } from "./Store.ts";

export { Builds, Note, Trouble } from "../Builds.ts";
export { type JobKey, JobRunner, type JobState, RunnerRefused, type Work } from "./JobRunner.ts";
export {
  type ClientOptions,
  type History,
  history,
  type HostOptions,
  layer,
  serve,
} from "./LocalBuildHost.ts";
export { Evidence } from "./Store.ts";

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

/** What each job runs. It has no default, and only the project's own file may set it, since these commands run on the host. */
export const commands = Setting.make("ci.local.commands", Commands).pipe(
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    'The program and arguments the local build host runs for each job, as lint = ["pnpm", "lint"].',
  ),
);
