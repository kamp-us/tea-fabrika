// The Claude Code row and its check as they are, in a real Linux container, with a scripted agent at the adapter's path.
// No model is asked. Without `KALFA_CONTAINER_TOOL` the command is a stand-in over Docker, so a pass there says nothing
// about Apple's command, and none says anything about Claude.
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { make } from "@kalfa/container";
import { able, tool } from "@kalfa/container/test/image";
import { Effect, Schedule } from "effect";

import type { Script } from "./ClaudeAgent.test-support.ts";
import { check, NAME, TURNS } from "./ClaudeCheck.test-support.ts";
import { buildClaude } from "./ClaudeImage.test-support.ts";
import { Agents } from "./index.ts";
import * as Test from "./Test.ts";

const exec = promisify(execFile);
const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const image = able
  ? await buildClaude("kalfa-agents-claude-scripted:1", path("./ClaudeAgent.test-support.ts"))
  : "";
const law = it.live.runIf(able);
const loginOf = (scripted: Script) =>
  JSON.stringify({
    claudeAiOauth: { scripted, refreshToken: "refresh", expiresAt: Date.now() + 3_600_000 },
    mcpOAuth: { other: "token" },
  });
const root = path("../../..");

/** The command itself, past the package. */
const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() => exec(tool, args).then(({ stdout }) => stdout));
const nothingLeft = Effect.gen(function* () {
  for (const list of [
    ["list", "--all"],
    ["volume", "list"],
    ["network", "list"],
  ])
    expect(yield* by(...list, "--format", "json")).not.toContain(NAME);
});

const run = (login: Script, suite: typeof Test.suite) =>
  Effect.gen(function* () {
    const containers = yield* make({ tool });
    const lines: string[] = [];
    const say = (line: string) => void lines.push(line);
    const passed = yield* check({ containers, image, login: loginOf(login), say, suite });
    yield* nothingLeft;
    return { passed, said: lines.join("\n") };
  }).pipe(Effect.provide(NodeServices.layer));

/** The command as it is documented, from the root of the checkout and in a process group of its own, up to its end. */
const program = (
  input: string | undefined,
  hear: (said: string, stop: () => void) => void = () => {},
  env: Record<string, string> = {},
) =>
  Effect.gen(function* () {
    const ended = yield* Effect.promise(
      () =>
        new Promise<{ code: number | null; said: string; all: string }>((resolve, reject) => {
          const child = spawn("node", ["kalfa/agents/src/ClaudeCheck.test-support.ts", image], {
            cwd: root,
            env: { ...process.env, ...env },
            detached: true,
            stdio: ["pipe", "pipe", "pipe"],
          });
          child.on("error", reject);
          /** Ctrl-C at a terminal, which goes to the whole group. */
          const stop = () => {
            const { pid = 0 } = child;
            if (child.exitCode !== null || child.signalCode !== null) return;
            const group = Number(
              execFileSync("ps", ["-o", "pgid=", "-p", `${pid}`], { encoding: "utf8" }),
            );
            if (pid <= 1 || group !== pid) return reject(new Error("not a group of its own"));
            process.kill(-group, "SIGINT");
          };
          let said = "";
          let all = "";
          child.stdout.setEncoding("utf8").on("data", (text: string) => {
            said += text;
            all += text;
            hear(said, stop);
          });
          child.stderr.setEncoding("utf8").on("data", (text: string) => {
            all += text;
          });
          child.on("close", (code) => resolve({ code, said, all }));
          child.stdin.end(input ?? "");
        }),
    );
    yield* nothingLeft;
    return ended;
  });

law("I1 the check passes with the login over standard input, and leaves nothing", () =>
  Effect.gen(function* () {
    const login = loginOf({});
    const { code, said } = yield* program(login);
    expect(said).toMatch(/^PASSED/m);
    expect(code).toBe(0);
    expect(said.match(/^turn \d of 8: /gm)).toHaveLength(TURNS);
    expect(said).not.toContain(login);
  }),
);

law("I1 without a login the check says signed out, and no turn is taken", () =>
  Effect.gen(function* () {
    const { code, said } = yield* program(undefined);
    expect(code).toBe(1);
    expect(said).toMatch(new RegExp(`^FAILED: .*signed out.* 0 of ${TURNS} turns`, "m"));
  }),
);

law("I1 an agent that dies half way fails the check, with the turns before it written", () =>
  Effect.gen(function* () {
    const { passed, said } = yield* run({ dies: 4 }, Test.suite);
    expect(passed).toBe(false);
    expect(said.match(/^turn \d of 8: .*(?:cancelled|end_turn)/gm)).toHaveLength(3);
    expect(said).toMatch(/^FAILED: .*4 of 8 turns/m);
  }),
);

law("I1 a person who stops the check four times in a turn gets a container that is gone", () =>
  Effect.gen(function* () {
    let sent = 0;
    const { code, said } = yield* program(loginOf({ hangs: 2 }), (said, stop) => {
      if (sent > 0 || !said.includes("turn 1 of 8")) return;
      for (; sent < 4; sent++) setTimeout(stop, sent * 700);
    });
    expect(code).not.toBe(0);
    expect(said).toMatch(/^FAILED: .*interrupted.* 2 of 8 turns were taken\n$/m);
  }),
);

law("R3 all that the process prints is safe to show, also when the container tool fails", () =>
  Effect.gen(function* () {
    const folder = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-leaked-"))),
      (folder) => Effect.promise(() => rm(folder, { recursive: true })),
    );
    const failing = join(folder, "tool");
    // The first `stop` is a step of the start. Each later one works, and then says that it did not.
    yield* Effect.promise(() =>
      writeFile(
        failing,
        `#!/bin/sh
[ "$1" = stop ] || exec "$REAL_TOOL" "$@"
"$REAL_TOOL" "$@" || exit
echo >>'${folder}/stops'
[ "$(wc -l <'${folder}/stops')" -eq 1 ] || { echo "leaked by ${homedir()}/tool" >&2; exit 1; }
`,
        { mode: 0o755 },
      ),
    );
    const env = { KALFA_CONTAINER_TOOL: failing, REAL_TOOL: tool };
    const { code, said, all } = yield* program(loginOf({ dies: 1 }), undefined, env);
    expect(code).toBe(1);
    expect(all).toBe(said);
    for (const word of ["leaked", folder, homedir() + "/", root, 'refresh"', "ContainerRefused"])
      expect(all).not.toContain(word);
    expect(all).toContain("stop ended with 1");
    expect(all).toMatch(/^FAILED: .*1 of 8 turns/m);
  }).pipe(Effect.scoped),
);

law("I1 the ninth turn is not sent, and the agent counted eight", () =>
  Effect.gen(function* () {
    let counted = "";
    const suite: typeof Test.suite = (subject) =>
      Effect.scoped(
        Effect.gen(function* () {
          const agents = yield* Agents;
          yield* Effect.addFinalizer(() =>
            Effect.map(by("exec", NAME, "/usr/bin/cat", "/session/prompts"), (text) => {
              counted = text;
            }),
          );
          for (;;) {
            const { id } = yield* agents.open({
              ...subject.open,
              ...subject.choose,
              permissions: { _tag: "allow" },
            });
            for (const _ of [1, 2, 3]) yield* Effect.exit(agents.prompt(id, { text: "one more" }));
          }
        }),
      ).pipe(Effect.orDie);
    const { passed, said } = yield* run({}, suite);
    expect(passed).toBe(false);
    expect(counted).toBe("x".repeat(TURNS));
    expect(said).toContain("ninth turn");
  }),
);

law("I1 closing a session ends its adapter inside the container", () =>
  Effect.gen(function* () {
    const living = Effect.map(
      by("exec", NAME, "/usr/bin/bash", "-c", "cat /proc/[0-9]*/cmdline | tr '\\0' ' '"),
      (all) => all.split("node_modules/.bin/claude-agent-acp").length - 1,
    );
    let most = 0;
    const suite: typeof Test.suite = () =>
      Effect.gen(function* () {
        const agents = yield* Agents;
        for (let index = 0; index < 10; index++) {
          const { id } = yield* agents.open({
            harness: "claude",
            folder: "/session/work",
            servers: [],
            permissions: { _tag: "reject" },
          });
          most = Math.max(most, yield* living);
          yield* agents.close(id);
          yield* living.pipe(
            Effect.repeat({
              until: (count) => count === 0,
              schedule: Schedule.spaced("100 millis"),
            }),
            Effect.timeout("10 seconds"),
          );
        }
        return [];
      }).pipe(Effect.orDie);
    const { said } = yield* run({}, suite);
    expect(most, said).toBe(1);
    expect(said).toContain(`FAILED: the suite took too few turns. 0 of ${TURNS} turns`);
  }),
);
