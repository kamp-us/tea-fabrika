#!/usr/bin/env node
// A small project's own command: one pack, and one host that needs a setting from the project's kalfa.toml.
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import { config, packs, type ProjectPlace, type ProjectPrograms, runCommand, settingsRefused } from "@kalfa/os/command";
import { Context, Effect, Layer, Schema } from "effect";

import { configOf } from "./config.ts";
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
  ...(config && { config: configOf(config) }),
  hosts: [
    {
      admissions: [],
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
                Effect.sync(() => {
                  // A law puts this file here, and the tracker dies at its work for as long as it is there.
                  if (what === "worked" && existsSync(join(place.settings, "broken")))
                    throw new Error("the work is broken");
                  appendFileSync(
                    join(place.settings, "work"),
                    [what, place.repository, ...Object.keys(jobs)].join(" ") + "\n",
                  );
                }),
            }),
          ),
        ),
    },
  ],
};
runCommand(process.argv.slice(2), programs);
