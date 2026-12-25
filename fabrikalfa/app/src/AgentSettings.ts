/**
 * What the agents process runs each agent session with. The project itself reads only the names of the harnesses, so one without agents
 * still starts.
 */
import { posix } from "node:path";

import * as Claude from "@kalfa/agents/claude";
import type { Local } from "@kalfa/agents/mac";
import { Setting, SettingGroup } from "@kalfa/config";
import { Spec } from "@kalfa/container";
import { Effect, Option, Schema } from "effect";

const { image, size, cpus, memory, tmp } = Spec.fields;
const defaults = Schema.Struct({ size, cpus, memory, tmp }).make({});
/** A container that differs from any other only in its memory. The Spec itself says which memory is enough, so its rule is not here twice. */
const sample = { name: "any", labels: { any: "any" }, image: "any@sha256:" + "0".repeat(64) };
const Memory = memory.check(
  Schema.makeFilter((value) => Option.isSome(Spec.makeOption({ ...sample, memory: value })), {
    expected: `more memory than the ${defaults.tmp} that a session's /tmp may take of it`,
  }),
);

/** A program is named by its whole path inside the image. A name with `=` in it would set a variable there and start nothing. */
const Program = Schema.String.check(Schema.isPattern(/^\/[^=]*[^/=]$/));
const Table = Schema.Record(
  Schema.String,
  Schema.TupleWithRest(Schema.Tuple([Program]), [Schema.NonEmptyString]),
).check(
  // Each name is one that a person can type after `--harness`, so nobody approves a harness that no summon can name.
  // It is a filter, since a record passes over a key that its own schema of keys does not take.
  Schema.makeFilter((table) => Object.keys(table).every((name) => /^\S{1,200}$/u.test(name)), {
    expected: "a name with no space for each harness",
  }),
);
const Harnesses = Table.check(Schema.isMinProperties(1));

const AgentSettings = {
  image: Setting.make("agents.image", image).pipe(
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription(
      "The image each agent session runs in, by its name on this computer and its digest, as name@sha256:... It is never downloaded. Change agents.harnesses with it: the path of a program can hold its version.",
    ),
  ),
  size: Setting.make("agents.size", size).pipe(
    Setting.withDefault(defaults.size),
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription(
      "How much disk each agent session may fill, as 20G. A new size reaches only sessions that start their own home after it.",
    ),
  ),
  cpus: Setting.make("agents.cpus", cpus).pipe(
    Setting.withDefault(defaults.cpus),
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription("How many processors each agent session may use at once."),
  ),
  memory: Setting.make("agents.memory", Memory).pipe(
    Setting.withDefault(defaults.memory),
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription(
      "How much memory each agent session may use, as 2G. Its /tmp is part of it.",
    ),
  ),
  harnesses: Setting.make("agents.harnesses", Harnesses).pipe(
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription(
      `The programs an agent may run as, each by its name and its command inside the image, as claude_code = ${JSON.stringify(Claude.command)}. Change it together with agents.image, which holds the programs.`,
    ),
  ),
};
const group = SettingGroup.make(
  "kalfa",
  AgentSettings.image,
  AgentSettings.size,
  AgentSettings.cpus,
  AgentSettings.memory,
  AgentSettings.harnesses,
);

/** Reads them from the project's file in this folder. One without a default stops the start and is named. */
export const readAgents = Effect.fn("fabrikalfa.agents.settings")(function* (folder: string) {
  return yield* group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "0.0.0", repo: folder })),
  );
});

const named = SettingGroup.make(
  "kalfa",
  Setting.make("agents.harnesses", Table).pipe(
    Setting.withDefault({}),
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription(AgentSettings.harnesses.description),
  ),
);
/** Where an image keeps Claude Code, as a word of a command names it. */
const CLAUDE = /\/opt\/(claude-agent-acp|kalfa-chat)(?![\w.-])/u;
/**
 * What one command of the settings starts: Claude Code as a chat when it is Claude's own command and nothing else, or the
 * program it names. Nothing for a command that gets to Claude Code in another way, since that would start it without its check.
 * What a program at another path does is not seen here.
 */
export const rowOf = (
  command: readonly [string, ...string[]],
): Local["harnesses"][string] | undefined => {
  if (command.length === 1 && command[0] === Claude.command[0]) return { chat: true };
  return command.some((word) => CLAUDE.test(word) || CLAUDE.test(posix.normalize(word)))
    ? undefined
    : { harness: Claude.row(command) };
};

/** The names an agent of this project may be summoned with, or none when the project's file approves no harness. */
export const readHarnesses = (folder: string) =>
  named.pipe(
    Effect.map(({ harnesses }) => Object.keys(harnesses)),
    Effect.provide(SettingGroup.layer(named, { version: "0.0.0", repo: folder })),
  );
