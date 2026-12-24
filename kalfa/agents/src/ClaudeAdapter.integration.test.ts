// What the pinned adapter of Claude Code does with the text a session is told (ticket 4442). The adapter is the real one, from the image's
// own lockfile. The `claude` program is a stand-in, so this asks no model, needs no login and costs nothing.
import { execFile } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { row } from "./claude.ts";
import { Agents } from "./index.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let place: string;
beforeAll(async () => {
  place = await realpath(await mkdtemp(join(tmpdir(), "claude-adapter-")));
  for (const name of ["package.json", "package-lock.json"])
    await copyFile(here("../claude/" + name), join(place, name));
  // As the image installs it, but without the real `claude`, which is an optional dependency. So nothing here could start that one.
  await promisify(execFile)(
    "npm",
    ["ci", "--ignore-scripts", "--omit=optional", "--no-audit", "--no-fund"],
    { cwd: place },
  );
});
afterAll(() => rm(place, { recursive: true, force: true }));

const Line = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ ran: Schema.String, args: Schema.Array(Schema.String) }),
    Schema.Struct({ sent: Schema.Struct({ type: Schema.String, request: Schema.Any }) }),
  ]),
);

it.live(
  "B6 the pinned adapter gives the text to `claude` in its first message, at the opening and at each reopening",
  () =>
    Effect.gen(function* () {
      const files = (name: string) => join(place, name);
      yield* Effect.promise(async () => {
        await mkdir(files("home"));
        await mkdir(files("work"));
        // Node starts it by its full name, so it needs no PATH.
        const program = [
          `#!${process.execPath}`,
          `import(${JSON.stringify(here("./ClaudeAdapter.test-support.ts"))})`,
        ];
        await writeFile(files("claude"), program.join("\n"));
        await chmod(files("claude"), 0o755);
      });
      /** One process of the adapter, and all that its `claude` was started with and sent. */
      const life = Effect.fnUntraced(function* <A, E>(
        name: string,
        run: (agents: Agents["Service"]) => Effect.Effect<A, E>,
      ) {
        const log = files(name + ".log");
        const harness = row([
          "/usr/bin/env",
          "-i",
          "HOME=" + files("home"),
          // Nothing is on it, so no other `claude` can be found by its name.
          "PATH=" + files("nothing"),
          "CLAUDE_CODE_EXECUTABLE=" + files("claude"),
          "STAND_IN_LOG=" + log,
          process.execPath,
          files("node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js"),
        ]);
        const layer = Agents.layer({ claude: harness }).pipe(Layer.provide(NodeServices.layer));
        const saved = yield* Agents.use(run).pipe(Effect.provide(layer));
        const lines = (yield* Effect.promise(() => readFile(log, "utf8"))).trim().split("\n");
        const all = lines.map((line) => Schema.decodeUnknownSync(Line)(line));
        // The stand-in is what ran, each time: to say who is signed in, and once for the session.
        const runs = all.filter((line) => "ran" in line);
        expect(new Set(runs.map(({ ran }) => ran))).toEqual(new Set([files("claude")]));
        const session = runs.filter(({ args }) => args[0] !== "auth");
        expect(session).toHaveLength(1);
        const messages = all.flatMap((line) => ("sent" in line ? [line.sent] : []));
        // Not one prompt: the text comes before any.
        expect(messages.map(({ type }) => type)).not.toContain("user");
        const [first, ...others] = messages;
        expect(first).toMatchObject({
          type: "control_request",
          request: { subtype: "initialize" },
        });
        expect(JSON.stringify([runs, others])).not.toContain("of one role");
        return { saved, told: first?.request.appendSystemPrompt };
      });
      const text = "Brief ünö\r\nof one role.\n";
      const opened = yield* life("new", (agents) =>
        agents.open({
          harness: "claude",
          folder: files("work"),
          servers: [],
          permissions: { _tag: "reject" },
          systemPrompt: text,
        }),
      );
      expect(opened.told).toBe(text);
      const again = yield* life("resume", (agents) =>
        agents.reopen(opened.saved, { servers: [], systemPrompt: text }),
      );
      expect(again.told).toBe(text);
      // The adapter does not keep it: a client that forgets it gets a session without it, and no error.
      const { systemPromptHash: _, ...bare } = opened.saved;
      const forgotten = yield* life("forgotten", (agents) => agents.reopen(bare, { servers: [] }));
      expect(forgotten.told).toBeUndefined();
    }),
);
