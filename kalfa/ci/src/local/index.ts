/** A local build host for one repository. The application supplies independent SQLite connections. */
import { Setting } from "@kalfa/config";

export { Builds, type ClientOptions, type HostOptions, layer, serve } from "./LocalBuildHost.ts";
export { Evidence } from "./Store.ts";

/** The host and each reader check for new work or changes once per second by default. */
export const pollInterval = Setting.make("ci.local.poll-interval", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("1 second")),
  Setting.withDescription("How long the local build host and its readers wait between checks."),
);
