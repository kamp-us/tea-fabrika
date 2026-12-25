// The two entries of this app side by side (ticket 4710): the installed `kalfa`, and the disposable trial, which alone can open one
// conversation at a time. Neither is started: the agents process is a stand-in that keeps what it was given, and the builds are read.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Local } from "@kalfa/agents/mac";
import { Deferred, Effect } from "effect";
import { vi } from "vitest";

import manifest from "../package.json" with { type: "json" };
import { agentsProcess } from "./AgentsCommand.ts";
import { lines, trialProcess } from "./TrialAgents.ts";

const kept = vi.hoisted(() => ({ to: undefined as ((local: unknown) => void) | undefined }));
vi.mock("./AgentsProcess.ts", async () => {
  const { Effect } = await import("effect");
  return {
    agentsProcess: (_folder: string, local: unknown) =>
      Effect.andThen(
        Effect.sync(() => kept.to?.(local)),
        Effect.never,
      ),
  };
});

const app = join(import.meta.dirname, "..");
const CLAUDE = "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp";
/** What a person could write in the project's file to turn the trial on. */
const TRIES = ["one-open = true", "oneOpen = true", "trial = true"];
const temporary = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-trial-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true })),
);
const given = Effect.fnUntraced(function* (
  process: typeof agentsProcess,
  harnesses: readonly string[],
) {
  const folder = yield* temporary;
  const git = join(folder, "git");
  execFileSync("git", ["init", "--quiet", "--bare", git]);
  yield* Effect.promise(async () => {
    await mkdir(join(folder, ".kalfa"));
    await writeFile(
      join(folder, ".kalfa/kalfa.toml"),
      [
        "[agents]",
        `image = "kalfa-agent:1@sha256:${"a".repeat(64)}"`,
        ...TRIES,
        "[agents.harnesses]",
        ...harnesses,
        "",
      ].join("\n"),
    );
  });
  const said: (readonly [state: string, say: string])[] = [];
  const got = yield* Deferred.make<Local>();
  kept.to = (local) => void Deferred.doneUnsafe(got, Effect.succeed(local as Local));
  const { run } = yield* process.open({ settings: folder, git } as Parameters<
    typeof process.open
  >[0]);
  yield* Effect.forkScoped(
    run({
      ready: Effect.void,
      line: (state, { say }) => Effect.sync(() => void said.push([state, say])),
    }),
  );
  return { local: yield* Deferred.await(got), said };
});
const chat = `claude_code = ["${CLAUDE}"]`;

// Plants: give the option to every build; read it from the project's file; say nothing at the start.
it.live(
  "O9 the installed agents process is given no option, whatever the project's file says, and the trial's is",
  () =>
    Effect.gen(function* () {
      const usual = yield* given(agentsProcess, [chat]);
      expect(Object.keys(usual.local).toSorted()).toEqual([
        "containers",
        "fill",
        "harnesses",
        "spec",
        "unpublished",
      ]);
      expect(usual.said).toEqual([]);
      const { local, said } = yield* given(trialProcess, [chat]);
      const { name, waits } = local.oneOpen!;
      expect(name).toMatch(/^kalfa-trial-[0-9a-f]{16}$/);
      expect(said).toEqual([["trial", lines.start(name)]]);
      expect(said[0]![1]).toContain(name);
      yield* waits("scout", "robin");
      yield* waits("robin", "robin");
      const rest =
        ", about a minute after the last answer there. An answer has no time limit. To cut a long one, type stop here and start the agents process again: both conversations stay.";
      expect(said.slice(1)).toEqual([
        [
          "waiting",
          "@scout waits. @robin has the one open conversation of this trial. @scout starts by itself" +
            rest,
        ],
        [
          "waiting",
          "@robin waits: its conversation in another room is the one that is open in this trial. It starts by itself" +
            rest,
        ],
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plant: let a program with tools into the container that holds every conversation.
it.live("O9 the trial refuses a project's file with a harness that is no chat", () =>
  Effect.gen(function* () {
    const refused = yield* Effect.flip(
      given(trialProcess, [chat, 'script = ["/opt/scripted-agent"]']),
    );
    expect(refused).toMatchObject({ _tag: "ProjectRefused", reason: lines.chatsOnly });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** The parts of a built program that come from these files, by the line that the build puts over each. */
const partsOf = (text: string, files: RegExp) =>
  text
    .split(/^(?=\/\/ \S+\.ts$)/mu)
    .filter((part) => files.test(part.slice(0, part.indexOf("\n"))))
    .join("");

// Plants: give the option in the installed entry; load the trial's module there; read a variable in the agents process.
it.live(
  "O9 the installed kalfa holds no way to the trial, and the trial's own build does",
  () =>
    Effect.gen(function* () {
      const folder = yield* temporary;
      const read = (path: string) => Effect.promise(() => readFile(path, "utf8"));
      const build = Effect.fnUntraced(function* (command: string, name: string) {
        const [, script, , ...rest] = command.split(" ");
        const { status, stderr } = spawnSync(
          process.execPath,
          [script!, join(folder, name), ...rest],
          { cwd: app, encoding: "utf8" },
        );
        expect([status, stderr]).toEqual([0, ""]);
        return yield* read(join(folder, name, "kalfa"));
      });
      const page = yield* read(join(app, "TRIAL.md"));
      const installed = yield* build(manifest.scripts["build:command"], "installed");
      const trial = yield* build(page.match(/^node \S*build-mini\.ts .+$/mu)![0], "trial");
      // Whoever gives the option writes its name before a colon. The package only reads it.
      const gives = /\boneOpen\s*(:|=[^=])|["']oneOpen["']/u;
      const own = /^\/\/ .*\/TrialAgents\.ts$|kalfa-trial-/mu;
      expect([gives.test(installed), own.test(installed)]).toEqual([false, false]);
      expect([gives.test(trial), own.test(trial)]).toEqual([true, true]);
      const calls = (text: string) =>
        [...text.matchAll(/= agentsProcessWith\d*\((.*)\);$/gmu)].map(([, by]) => by);
      expect(calls(installed)).toEqual([""]);
      expect(calls(trial)).toHaveLength(2);
      // No variable of the environment and no word of the command line reaches these files.
      const parts = partsOf(
        installed,
        /\/(AgentsCommand|AgentsProcess|mac|mac\/\w+|program\/(oneOpen|host))\.ts$/u,
      );
      expect(parts).toContain("oneOpen");
      expect(parts).not.toMatch(/process\d*\.(env|argv)|globalThis|Config\d*\./u);
    }).pipe(Effect.scoped),
  180_000,
);
