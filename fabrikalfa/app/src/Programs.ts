/** The programs this project's computer has, with the hosts they need: the Fabrika pack, and what they ask for. */
import { NodeServices } from "@effect/platform-node";
import { SettingGroup } from "@kalfa/config";
import { TurnSettings } from "@kalfa/os";
import {
  config,
  packs,
  type ProjectPlace,
  type ProjectPrograms,
  settingsRefused,
} from "@kalfa/os/command";
import { answers } from "@kampus/etc/settings";
import { Effect } from "effect";

import { projectAgents } from "./Agents.ts";
import { turnHosts } from "./AgentTurns.ts";
import { commitHosts } from "./Commits.ts";
import { inPack } from "./KalfaPack.ts";
import { localHosts } from "./ProjectChanges.ts";
import { ticketHosts } from "./Tickets.ts";
import { tracker } from "./Tracker.ts";

/** What the turns of an agent read of the project's file. */
export const paying = SettingGroup.make("kalfa", TurnSettings.budget);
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
    localHosts,
    commitHosts,
    ticketHosts((path) => Effect.map(inPack(path), ({ version }) => version), tickets),
  ],
  turns: (place) =>
    paying.pipe(
      Effect.provide(SettingGroup.layer(paying, { version: "0.0.0", repo: place.settings })),
      Effect.mapError(settingsRefused),
      Effect.map(({ budget }) => turnHosts(tickets, budget)),
      Effect.provide(NodeServices.layer),
    ),
  agents: projectAgents(tickets),
};
