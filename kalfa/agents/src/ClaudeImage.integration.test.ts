// The image that Claude Code runs in, with the real adapter from npm. It has no login, and Docker's network is off while
// the adapter runs, so no model can answer. This is what turns red when a new version of the adapter reads its settings
// from another place, or lets the session's user change it. It is about the image alone, so it needs Docker itself.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { command } from "@kalfa/agents/claude";
import { make, Spec } from "@kalfa/container";
import { able, real, tool } from "@kalfa/container/test/image";
import { Duration, Effect } from "effect";

import { buildClaude } from "./ClaudeImage.test-support.ts";

const runs = able && !real;
const image = runs ? await buildClaude("kalfa-agents-claude-real:1") : "";
const law = it.live.runIf(runs);

/** One start of the adapter as the session's user, in a fresh home that this script may fill, and its answers. */
const drive = (script: string) =>
  Effect.promise(async () => {
    const child = spawn(
      "docker",
      [
        "run",
        "--rm",
        "--interactive",
        "--init",
        "--network",
        "none",
        "--read-only",
        "--tmpfs",
        "/tmp:mode=1777",
        "--tmpfs",
        "/session:mode=1777",
        "--user",
        "1000:1000",
        "--workdir",
        "/session",
        image.split("@")[0]!,
        "/usr/bin/env",
        "-i",
        "HOME=/session",
        "PATH=/usr/local/bin:/usr/bin:/bin",
        "/usr/bin/bash",
        "-c",
        `${script}\nexec "$@"`,
        "adapter",
        ...command,
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const answers = new Map<number, any>();
    const ended = new Promise((resolve) => child.once("close", resolve));
    const asks = [
      ["initialize", { protocolVersion: 1 }],
      ["auth/status", {}],
      ["session/new", { cwd: "/session", mcpServers: [] }],
    ] as const;
    const ask = (id: number) => {
      const [method, params] = asks[id]!;
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    };
    ask(0);
    for await (const line of createInterface({ input: child.stdout })) {
      const { id, method, result, error } = JSON.parse(line);
      if (method !== undefined) continue;
      answers.set(id, result ?? error);
      if (id + 1 === asks.length) child.stdin.end();
      else ask(id + 1);
    }
    await ended;
    const [initialize, status, session] = asks.map((_, id) => answers.get(id));
    return {
      version: initialize?.agentInfo?.version,
      offers: initialize?.agentCapabilities?.auth?.status,
      status,
      mode: session?.configOptions?.find(({ id }: { id: string }) => id === "mode")?.currentValue,
      models: session?.configOptions
        ?.find(({ category }: { category: string }) => category === "model")
        ?.options.map(({ value }: { value: string }) => value),
    };
  });

law(
  "I2 the pinned adapter starts signed out and in Manual, whatever the session's own settings say",
  () =>
    Effect.gen(function* () {
      const auto = JSON.stringify({ permissions: { defaultMode: "auto" } });
      for (const home of [":", `mkdir .claude && echo '${auto}' > .claude/settings.json`]) {
        const seen = yield* drive(home);
        expect(seen, home).toMatchObject({
          version: command[0].split("/")[3],
          offers: {},
          status: { state: "unauthenticated" },
          mode: "default",
        });
        expect(seen.models).toContain("haiku");
      }
    }),
);

law("I2 nobody in a session can change the adapter, Node or the managed settings", () =>
  Effect.gen(function* () {
    const containers = yield* make({ tool });
    const spec = Spec.make({
      name: "kalfa-claude-image",
      labels: { "kalfa.check": "image" },
      image,
    });
    const kept = ["/opt/claude-agent-acp", "/usr/local/bin/node", "/etc/claude-code"];
    const script = `
for one in $(find "$@" ! -type l); do
  if [ -d "$one" ]; then touch "$one/new" 2>/dev/null && echo "wrote into $one"
  else (: >>"$one") 2>/dev/null && echo "wrote to $one"; fi
done
rm -rf "$@" 2>/dev/null && echo "removed"
# The root is read-only here. So also see that the files alone would say no.
find "$@" ! -type l '(' ! -user 0 -o -perm /022 ')' -printf 'not only root: %p\\n' | head -5
for one; do [ -e "$one" ] && echo "there: $one"; done
touch /session/here && echo "wrote at home"`;
    const seen = yield* Effect.acquireUseRelease(
      containers.remove(spec),
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            yield* containers.make(spec);
            const guest = yield* containers.open(spec);
            return yield* guest.read(["/usr/bin/bash", "--norc", "-c", script, "try", ...kept], {
              bytes: 100_000,
              time: Duration.seconds(50),
            });
          }),
        ),
      () => Effect.orDie(containers.remove(spec)),
    );
    expect(new TextDecoder().decode(seen).trim().split("\n")).toStrictEqual([
      ...kept.map((one) => "there: " + one),
      "wrote at home",
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
