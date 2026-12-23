#!/usr/bin/env node
// A small project's own command: one pack, and one host that needs a setting from the project's kalfa.toml.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import { config, packs, type ProjectPlace, type ProjectPrograms, runCommand, settingsRefused } from "@kalfa/os/command";
import { Context, Effect, Layer, Schema } from "effect";

import { answers } from "../../../../.kalfa/etc/settings.ts";
import * as worker from "./sample/worker.fab.ts";

const group = SettingGroup.make(
  "kalfa",
  Setting.make("ci.jobs", Schema.Record(Schema.String, Schema.Struct({ counts: Schema.Boolean }))).pipe(
    Setting.withDescription("The jobs a build runs."),
    Setting.files(["repo"]),
    Setting.fileOnly,
  ),
  Setting.make("ci.look-every", Setting.DurationText).pipe(
    Setting.withDefault("1 second"),
    Setting.withDescription("How often a waiting check looks again."),
  ),
);
const programs: ProjectPrograms<ProjectPlace> = {
  packs,
  ...(config && {
    config: {
      file: config,
      answers: (place, version) =>
        answers({ repo: place.settings, version }).pipe(
          Effect.mapError(settingsRefused),
          Effect.provide(NodeServices.layer),
        ),
    },
  }),
  install: (place) =>
    group.pipe(
      Effect.provide(
        SettingGroup.layer(group, { version: "0.0.0", repo: place.settings }).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
      Effect.mapError(settingsRefused),
      Effect.map(({ jobs }) =>
        Context.make(worker.Work, {
          contract: worker.work,
          call: (what) =>
            Effect.sync(() =>
              appendFileSync(
                join(place.settings, "work"),
                [what, place.repository, ...Object.keys(jobs)].join(" ") + "\n",
              ),
            ),
        }),
      ),
    ),
};
runCommand(process.argv.slice(2), programs);
