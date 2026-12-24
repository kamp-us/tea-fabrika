// What `kalfa project serve agents` hands to the agents process, over a real folder and its file (ticket 4710). The process itself
// is a stand-in here, which only keeps what it was given: `InstalledAgents.integration.test.ts` runs the whole one.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Local } from "@kalfa/agents/mac";
import { Deferred, Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { vi } from "vitest";

import { agentsProcess } from "./AgentsCommand.ts";

type Given = Pick<Local, "spec" | "harnesses">;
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

const CLAUDE = "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp";
const image = "kalfa-agent:1@sha256:" + "a".repeat(64);
/** What the agents process gets for a project's file with these harnesses. */
const givenFor = Effect.fnUntraced(function* (
  harnesses: Readonly<Record<string, readonly string[]>>,
) {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-agents-command-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true })),
  );
  const git = join(folder, "git");
  execFileSync("git", ["init", "--quiet", "--bare", git]);
  const rows = Object.entries(harnesses).map(
    ([name, words]) => `${name} = ${JSON.stringify(words)}`,
  );
  yield* Effect.promise(async () => {
    await mkdir(join(folder, ".kalfa"));
    await writeFile(
      join(folder, ".kalfa/kalfa.toml"),
      ["[agents]", `image = "${image}"`, "[agents.harnesses]", ...rows, ""].join("\n"),
    );
  });
  const given = yield* Deferred.make<Given>();
  kept.to = (local) => void Deferred.doneUnsafe(given, Effect.succeed(local as Given));
  const { run } = yield* agentsProcess.open({ settings: folder, git } as Parameters<
    typeof agentsProcess.open
  >[0]);
  yield* Effect.forkScoped(
    run({ ready: Effect.void, line: () => Effect.void } as Parameters<typeof run>[0]),
  );
  return yield* Deferred.await(given);
});

// Plants: turn the chat row back into a program; give each command as a program; send every row to the check.
it.live(
  "K7 the agents process runs Claude's own command as a chat, under any name, and any other command as the file has it",
  () =>
    Effect.gen(function* () {
      const others = { script: ["/opt/scripted-agent"], more: ["/usr/bin/agent", "--acp", "a b"] };
      const { spec, harnesses } = yield* givenFor({
        claude_code: [CLAUDE],
        ...others,
        mine: [CLAUDE],
      });
      expect(spec.image).toBe(image);
      expect(Object.keys(harnesses).toSorted()).toEqual(["claude_code", "mine", "more", "script"]);
      expect(harnesses["claude_code"]).toEqual({ chat: true });
      expect(harnesses["mine"]).toEqual({ chat: true });
      for (const [name, words] of Object.entries(others)) {
        const row = harnesses[name]!;
        expect(Object.keys(row), name).toEqual(["harness"]);
        const commands: ChildProcess.Command[] = [];
        const spawner = ChildProcessSpawner.make((command) => {
          commands.push(command);
          return Effect.die("nothing starts here");
        });
        yield* Effect.exit(
          row
            .harness!.start("/session/a")
            .pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
        );
        const [program, ...args] = words;
        expect(commands).toEqual([expect.objectContaining({ command: program, args })]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
