#!/usr/bin/env node
// A small project's own command: one pack, one host that needs a setting from the project's kalfa.toml, and one for `echo`. Nothing here
// answers what `mail` asks.
import { appendFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import {
  config,
  packs,
  type ProjectCancel,
  type ProjectPlace,
  type ProjectPrograms,
  type ProjectProcess,
  ProjectRefused,
  runCommand,
  settingsRefused,
} from "@kalfa/os/command";
import { Context, Effect, Layer, Schema } from "effect";

import { configOf } from "./config.ts";
import * as echo from "./sample/echo.fab.ts";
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
    {
      admissions: [],
      install: (place) =>
        Effect.succeed(
          Context.make(echo.Echo, {
            contract: echo.repeat,
            // A law puts this file here, and `echo` gets no answer for as long as it is there.
            call: (words) =>
              Effect.sync(() =>
                appendFileSync(join(place.settings, "asked"), words + "\n"),
              ).pipe(
                Effect.andThen(
                  Effect.repeat(Effect.sleep("50 millis"), {
                    while: () => existsSync(join(place.settings, "held")),
                  }),
                ),
                Effect.as(words),
              ),
          }),
        ),
    },
  ],
};

const refuse = (reason: string) => new ProjectRefused({ reason });
/** A process beside the project. A law breaks it by the files it puts in the project's folder. */
const bells: ProjectProcess = {
  role: "bell",
  open: ({ repository, settings, git }) =>
    Effect.gen(function* () {
      const has = (name: string) => existsSync(join(settings, name));
      if (has("no-bell")) return yield* refuse("There is no bell.");
      if (has("swap")) {
        appendFileSync(join(settings, ".kalfa", "kalfa.toml"), "# another\n");
        rmSync(join(settings, "swap"));
      }
      return {
        run: ({ ready, line }) =>
          Effect.gen(function* () {
            yield* ready;
            yield* line("ringing", { say: [repository, settings, git].join(" ") });
            while (!has("crack")) yield* Effect.sleep("20 millis");
            return yield* refuse("The bell cracked.");
          }),
        stopped: Effect.succeed("1 bell goes on."),
      };
    }),
};
const cancelBell: ProjectCancel = ({ repository }, id) =>
  id === "one"
    ? Effect.succeed({ state: "canceled", say: `Bell one is silent in ${repository}.` })
    : refuse(`There is no bell ${id}.`);
runCommand(process.argv.slice(2), programs, { bells }, { bell: cancelBell });
