/** The programs this project's computer has, with the hosts they need: the Fabrika pack, and what its `ci` asks for. */
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { Build, Settings } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { Setting, SettingGroup } from "@kalfa/config";
import type * as ci from "@kalfa/fabrika/ci";
import * as Git from "@kalfa/git/process";
import type { Settings as GitSettings } from "@kalfa/git/Settings";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { TurnSettings } from "@kalfa/os";
import {
  config,
  packs,
  type ProjectHosts,
  type ProjectPlace,
  type ProjectPrograms,
  ProjectRefused,
  settingsRefused,
} from "@kalfa/os/command";
import { Program } from "@kalfa/program";
import { answers } from "@kampus/etc/settings";
import { Effect, Layer, Schema } from "effect";

import { turnHosts } from "./AgentTurns.ts";
import { ciServices, whyBytes } from "./CI.ts";
import { buildsOf } from "./LocalHosts.ts";
import { ticketHosts } from "./Tickets.ts";
import { tracker } from "./Tracker.ts";

const group = SettingGroup.make(
  "kalfa",
  Settings.classes,
  Settings.slots,
  Settings.jobs,
  Settings.conflicts,
  whyBytes,
  Setting.make("ci.look-every", Setting.DurationText).pipe(
    Setting.withDefault("1 second"),
    Setting.withDescription("How often a waiting check looks again."),
  ),
);
// `ci` only asks whether a commit is here. It walks no history and writes no commit.
const git: GitSettings = {
  limits: {
    commits: 1_000,
    refs: 1_000,
    bytes: 1_000_000,
    files: 1_000,
    diff: 1_000_000,
    blob: 1_000_000,
    time: "10 seconds",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "kalfa", email: "kalfa@localhost" },
};
const refuse = (reason: string) => () => new ProjectRefused({ reason });

/** One program of the Fabrika pack in this kalfa, by its path there. */
const inPack = (path: string) => {
  const file = packs
    .find(({ name }) => name === "fabrika")
    ?.files.find((one) => one.path === path + ".fab.ts");
  const name = path.slice(path.lastIndexOf("/") + 1);
  return file && "version" in file
    ? Effect.succeed(file)
    : Effect.fail(
        new ProjectRefused({
          reason: `The Fabrika pack in this kalfa has no ${name} program. Install a kalfa that has one.`,
        }),
      );
};

const ciHost: ProjectHosts<ProjectPlace> = {
  admissions: [],
  install: Effect.fnUntraced(function* (place, host) {
    const file = yield* inPack("ci");
    const {
      lookEvery,
      whyBytes: why,
      ...values
    } = yield* group.pipe(
      Effect.provide(SettingGroup.layer(group, { version: "0.0.0", repo: place.settings })),
      Effect.mapError(settingsRefused),
    );
    const database = yield* Effect.acquireRelease(
      // The build host, a process of its own, writes to this file too.
      Effect.try({
        try: () => new DatabaseSync(buildsOf(place.settings), { timeout: 5_000 }),
        catch: refuse(
          "The project's builds could not be opened. Stop any other kalfa and run this again.",
        ),
      }),
      (db) => Effect.sync(() => db.close()),
    );
    const poll = Schema.decodeSync(Schema.DurationFromString)(lookEvery);
    const builds = yield* Layer.build(
      Local.layer({ database: fromNodeSqlite(database), poll }).pipe(
        Layer.provide(Git.layer({ path: place.git, settings: git })),
      ),
    ).pipe(
      Effect.mapError(
        refuse(
          "The project's Git folder or builds could not be opened. Stop any other kalfa and run this again.",
        ),
      ),
    );
    const name = "/packs/fabrika/ci";
    // The pack's own program, to read what its processes have saved. In a built kalfa an import here is another copy, which does not bind.
    const program = yield* file.load.pipe(
      Effect.flatMap((module) => Effect.fromResult(Program.bind(module as typeof ci, { name }))),
      Effect.mapError(refuse("The programs in this kalfa do not load. Install this kalfa again.")),
    );
    const services = yield* ciServices({
      name,
      program,
      version: file.version,
      project: place.project,
      computer: place.computer,
      // Every repository path is such a name.
      repository: Build.Repository.make(place.repository),
      values,
      poll,
      why,
    }).pipe(Effect.provideContext(builds));
    return yield* services(host);
  }, Effect.provide(NodeServices.layer)),
};

const paying = SettingGroup.make("kalfa", TurnSettings.budget);
const tickets = tracker();
export const programs: ProjectPrograms<ProjectPlace> = {
  packs,
  // Only the kalfa of a build holds the project's config.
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
  hosts: [
    ciHost,
    ticketHosts((path) => Effect.map(inPack(path), ({ version }) => version), tickets),
  ],
  turns: (place) =>
    paying.pipe(
      Effect.provide(SettingGroup.layer(paying, { version: "0.0.0", repo: place.settings })),
      Effect.mapError(settingsRefused),
      Effect.map(({ budget }) => turnHosts(tickets, budget)),
      Effect.provide(NodeServices.layer),
    ),
};
