// Ticket 4422, I1: the first conversation with an agent through the built `kalfa`, as people type it. A member summons an agent from
// their laptop, a job asks it for one paid turn, and it answers from its own container. Fixed: it is one path through one installation.
// The agent is a script, so there is no model, no login and no cost. The container is real: without `KALFA_CONTAINER_TOOL` it runs in
// Docker behind a stand-in, so a pass says nothing about Apple's command.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";

import { installed } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import manifest from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const by = (...args: string[]) => exec(tool, args).then(({ stdout }) => stdout);
const base = "kalfa-app-4422-conversation-base:1";
await imageOf(base);
/** The approved image with the scripted agent in it, by its digest. */
const scripted = async (temp: string) => {
  const folder = join(temp, "image");
  const tag = "kalfa-app-4422-conversation:1";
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
const NOTE = "the first conversation";
const ask = "What does the note say?";

// Plants: leave the closed host in the slot; ask for the turn with no reservation; leave the prompt's row out.
it.runIf(able)(
  "I1 scenario: a member summons an agent through the installed kalfa, it answers one paid turn from its container, and stops",
  async () => {
    const temp = await realpath(await mkdtemp(join(tmpdir(), "first-")));
    const install = join(temp, "install");
    const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
    const bin = join(temp, "bin");
    await mkdir(bin);
    await writeFile(join(bin, "container"), `#!/bin/sh\nexec ${tool} "$@"\n`, { mode: 0o755 });
    const { start, service, step, prompt, transfer, setUp, close } = installed({
      temp,
      install,
      env: { PATH: bin + ":" + process.env["PATH"] },
    });
    const before = new Set((await sessions()).map(({ id }) => id));
    const mine = async () => (await sessions()).filter(({ id }) => !before.has(id));
    const until = async (what: string, ready: () => Promise<boolean>) => {
      for (const end = Date.now() + 60_000; !(await ready()); await setTimeout(100))
        if (Date.now() > end) throw new Error("Never came: " + what + JSON.stringify(said));
    };
    const said: string[] = [];
    try {
      // The build line of the product, with another start file and one more pack.
      const [, script, , ...rest] = manifest.scripts["build:command"].split(" ");
      const built = spawnSync(
        process.execPath,
        [
          script!,
          install,
          ...rest.map((part) =>
            part === "src/command.ts" ? "src/FirstConversation.command.test-support.ts" : part,
          ),
          "--pack",
          "test-packs/rehearsal",
        ],
        { cwd: join(import.meta.dirname, ".."), encoding: "utf8" },
      );
      expect([built.status, built.stderr]).toEqual([0, ""]);
      const text = settings(await scripted(temp));

      // 1. The project's computer, and two people.
      await setUp(mini, a, b);
      await writeFile(join(mini, "start.fab"), "# nothing yet\n", { mode: 0o600 });
      await writeFile(join(mini, "kalfa.toml"), text, { mode: 0o600 });
      const digest = createHash("sha256").update(text).digest("hex");
      await step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
      const work = join(temp, "work");
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@localhost", ...args], {
          cwd: work,
          stdio: "pipe",
        });
      await mkdir(work);
      git("init", "--quiet", "--initial-branch", "main");
      await writeFile(join(work, "note.txt"), NOTE + "\n");
      git("add", "note.txt");
      git("commit", "--quiet", "--message", "A note");
      const store = join(mini, ".kalfa-mini", ".kalfa", "repository.git");
      git("push", "--quiet", store, "main");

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

      // 4. A ticket, and one paid turn on it.
      room.type("from /packs/fabrika/tickets use file_ticket");
      room.type(
        'file_ticket --title "A note" --body "Read it" --criteria "[\\"It is read\\"]" as filing',
      );
      await room.see("filed ticket 1");
      room.type("from /packs/rehearsal use conversation");
      room.type(`conversation --ticket 1 --agent scout --prompt "${ask}" as talking`);
      await room.see("the agent's turn: ended end_turn").catch((cause) => {
        throw new Error(JSON.stringify(said), { cause });
      });
      expect((await mine()).map(({ state }) => state)).toEqual(["running"]);

      // 5. The stop of the agent ends its container.
      room.type("stop @scout");
      await room.see("scout stopped by you");
      await until("the end of the container", async () =>
        (await mine()).every(({ state }) => state !== "running"),
      );
      const after = await mine();
      const screen = await room.close();
      await right.stop();
      await left.stop();
      await project.stop();
      agents.child.stdin.write("stop\n");
      expect(await agents.ended).toBe(0);

      // 6. What the agent said is in the agents process's own book alone.
      const book = new DatabaseSync(join(mini, ".kalfa-mini", "agents.db"), { readOnly: true });
      const rows = book.prepare("SELECT body FROM ledger_entries ORDER BY position").all();
      book.close();
      const answers = rows.filter(({ body }) => String(body).includes("The note says: " + NOTE));
      expect(answers).toHaveLength(1);
      if (process.env["KALFA_SHOW"])
        console.log(
          [...said, screen, String(answers[0]!["body"]), JSON.stringify(after)].join("\n"),
        );
      expect(after).toEqual([]);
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
