// Ticket 4422: the first talk with an agent through the built `kalfa`, as people type it. A member summons an agent from their laptop,
// mentions it in its room, and reads its answer there. Fixed: it is one path through one installation.
// The agent is a script, so there is no model, no login and no cost. The container is real: without `KALFA_CONTAINER_TOOL` it runs in
// Docker behind a stand-in, so a pass says nothing about Apple's command.
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";

import { installed } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import manifest from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const by = (...args: string[]) => exec(tool, args).then(({ stdout }) => stdout);
const base = "kalfa-app-4422-mention-base:1";
await imageOf(base);
/** The approved image with the scripted agent in it, by its digest. */
const scripted = async (temp: string) => {
  const folder = join(temp, "image");
  const tag = "kalfa-app-4422-mention:1";
  await mkdir(folder);
  await copyFile(
    join(import.meta.dirname, "scripted-agent.test-support.pl"),
    join(folder, "agent.pl"),
  );
  await writeFile(
    join(folder, "Containerfile"),
    `FROM ${base}\nCOPY agent.pl /opt/scripted-agent.pl\n`,
  );
  await by("build", "--tag", tag, folder, "--file", join(folder, "Containerfile"));
  const digest = /"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/u.exec(
    await by("image", "inspect", tag),
  )?.[1];
  expect(digest).toBeDefined();
  return tag + "@" + digest;
};
const HARNESS = 'scripted = ["/usr/bin/perl", "/opt/scripted-agent.pl"]';
const settings = (image: string) =>
  [
    "[access]",
    'repository = "sample/one"',
    "roles = []",
    "rooms = []",
    "relationships = []",
    "[access.controls]",
    ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
    "[ci.jobs]",
    "lint = { counts = true }",
    "[turns]",
    "budget = 5",
    "[agents]",
    `image = "${image}"`,
    "[agents.harnesses]",
    HARNESS,
    "",
  ].join("\n");
/** The containers of agent sessions that are there now, running or not, each with its state. */
const sessions = async () =>
  (
    JSON.parse(await by("list", "--all", "--format", "json")) as {
      id: string;
      configuration: { labels: Record<string, string> };
      status: { state: string };
    }[]
  )
    .filter(({ configuration }) => configuration.labels["kalfa.session"])
    .map(({ id, status }) => ({ id, state: status.state }));
/** What the scripted agent says of its home, which holds no file. */
const ANSWER = "The note says: no note";

// Plants: leave the closed host in the slot; leave the room out of the summon; keep the container after the stop.
it.runIf(able)(
  "M1 scenario: a member mentions their agent through the installed kalfa, it answers twice from one container, and stops",
  async () => {
    const temp = await realpath(await mkdtemp(join(tmpdir(), "mention-")));
    const install = join(temp, "install");
    const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
    const bin = join(temp, "bin");
    const calls = join(temp, "calls");
    await writeFile(calls, "");
    await mkdir(bin);
    await writeFile(
      join(bin, "container"),
      `#!/bin/sh\necho "$(date +%T) $*" >> "${calls}"\n${tool} "$@"; r=$?\necho "$(date +%T) $1 ended $r" >> "${calls}"\nexit $r\n`,
      { mode: 0o755 },
    );
    const { start, service, step, prompt, transfer, setUp, close } = installed({
      temp,
      install,
      env: { PATH: bin + ":" + process.env["PATH"] },
    });
    // Only what this law's own two processes asked for: another run on this computer has sessions too.
    const mine = async () => {
      const asked = await readFile(calls, "utf8");
      return (await sessions()).filter(({ id }) => asked.includes(id));
    };
    const until = async (what: string, ready: () => Promise<boolean>) => {
      for (const end = Date.now() + 90_000; !(await ready()); await setTimeout(100))
        if (Date.now() > end) throw new Error("Never came: " + what + JSON.stringify(said));
    };
    const said: string[] = [];
    try {
      // The build line of the product, as it is.
      const [, script, , ...rest] = manifest.scripts["build:command"].split(" ");
      const ready = process.env["KALFA_BUILT"];
      if (ready) await cp(ready, install, { recursive: true });
      const built = ready
        ? { status: 0, stderr: "" }
        : spawnSync(process.execPath, [script!, install, ...rest], {
            cwd: join(import.meta.dirname, ".."),
            encoding: "utf8",
          });
      expect([built.status, built.stderr]).toEqual([0, ""]);
      const text = settings(await scripted(temp));

      // 1. The project's computer, and two people.
      await setUp(mini, a, b);
      await writeFile(join(mini, "start.fab"), "# nothing yet\n", { mode: 0o600 });
      await writeFile(join(mini, "kalfa.toml"), text, { mode: 0o600 });
      const digest = createHash("sha256").update(text).digest("hex");
      await step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);

      // 2. The agents process, then the project. Neither makes a container.
      const agents = start(mini, "project serve agents");
      createInterface({ input: agents.child.stdout }).on("line", (line) => said.push(line));
      agents.child.stderr.on("data", (data) => said.push("stderr " + data));
      await until("the agents process", async () => said.some((line) => line.includes('"ready"')));
      const project = await service(
        mini,
        "project serve invitation.json answer.json members.json",
        "program",
      );
      // The first word is about a program of the pack that this project has no use for.
      expect(await project.ask("")).toBe("ready");
      for (const home of [a, b]) await transfer(mini, home, "connection");
      const left = await service(a, "up connection.json");
      const right = await service(b, "up connection.json");

      // 3. A member summons their own agent, and still there is no container.
      const room = prompt(b);
      room.type("summon agent --harness scripted --model scripted-one as scout");
      await room.see("@scout runs on the project's computer, not on yours.");
      expect(await mine()).toEqual([]);

      // 4. Two mentions in the agent's own room, and both answers come from one container.
      const own = prompt(b, "/users/b/agents/scout");
      const heard = async (words: string, times: number) => {
        own.type("#@scout " + words);
        await own.see(ANSWER, times).catch((cause) => {
          throw new Error(JSON.stringify(said), { cause });
        });
      };
      await heard("hello?", 1);
      const first = await mine();
      expect(first.map(({ state }) => state)).toEqual(["running"]);
      await heard("and again?", 2);
      expect(await mine()).toEqual(first);

      // 5. The stop of the agent ends its container, up to a minute after its last answer: until then a late cost may come.
      room.type("stop @scout");
      await room.see("scout stopped by you");
      await until("the end of the container", async () =>
        (await mine()).every(({ state }) => state !== "running"),
      );
      const after = await mine();
      const screens = [await room.close(), await own.close()];
      await right.stop();
      await left.stop();
      await project.stop();
      agents.child.stdin.write("stop\n");
      expect(await agents.ended).toBe(0);
      const show = process.env["KALFA_SHOW"];
      if (show) await writeFile(show, [...said, ...screens, JSON.stringify(after)].join("\n"));
      // Nothing removes a stopped container yet.
      expect(after.map(({ state }) => state)).toEqual(["stopped"]);
    } catch (cause) {
      // For a person who looks into a red run: what each side saved, and what was asked of the containers.
      const keep = process.env["KALFA_KEEP"];
      if (keep) {
        await setTimeout(20_000);
        await cp(join(mini, ".kalfa-mini"), join(keep, "mini"), {
          recursive: true,
          filter: (path) => !path.endsWith(".sock"),
        });
        await cp(calls, join(keep, "calls"));
        for (const { id } of await mine())
          await writeFile(join(keep, id), await by("logs", id).catch(String));
      }
      throw cause;
    } finally {
      close();
      for (const { id } of await mine())
        for (const args of [
          ["delete", "--force"],
          ["volume", "delete"],
          ["network", "delete"],
        ])
          await by(...args, id).catch(() => undefined);
      await rm(temp, { recursive: true, force: true });
    }
  },
  300_000,
);
