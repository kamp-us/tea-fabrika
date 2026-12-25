// Ticket 4422: the agents process as an installed person runs it. Every law here starts this project's own kalfa, built and copied away, and
// reads the lines it says. No agent runs in any of them. Where there is an image, it is a real one: without `KALFA_CONTAINER_TOOL` through a
// stand-in over Docker, so a pass says nothing about Apple's command.
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { command } from "@kalfa/agents/claude";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";

import {
  computer,
  CONFIGURE,
  configure,
  programs,
  refusal,
  run,
  settings,
  temp,
  until,
} from "./InstalledKalfa.test-support.ts";

const image = await imageOf("kalfa-app-4422-installed-test:1");
const SERVE = "project serve agents";
const ANOTHER = "Another agents process runs for this project. Stop it before you start this one.";
const AWAY =
  "The project does not run, so no agent gets work. Start it with: kalfa project serve. The agents process goes on by itself once it is there.";
const OTHER =
  "The project runs another version of kalfa, so no agent gets work. Stop both, and start them again from the same one: kalfa project serve agents, and kalfa project serve.";

const HARNESSES = 'claude_code = ["/opt/agent"]';
/** The project's file with the rows of its agents. */
const withAgents = ({
  image: of = `x@sha256:${"a".repeat(64)}`,
  harnesses = HARNESSES,
}: {
  readonly image?: string;
  readonly harnesses?: string;
} = {}) =>
  settings({}) +
  ["[agents]", ...(of && [`image = "${of}"`]), "[agents.harnesses]", harnesses, ""].join("\n");
const at = (home: string, name: string) => join(home, ".kalfa-mini", name);
const waiting = (host: ReturnType<typeof run>) =>
  host.said.filter(({ state }) => state === "waiting").map(({ say }) => String(say));

// Plants: take Claude's command with an argument for any other program; start and let each agent find out; take a command without its path; open the book before the settings.
it("S1 an agents process whose file lacks a row, or has a wrong one, says which, and makes no book", async () => {
  const home = await computer("agents-lacks");
  const lacks = (what: string) =>
    `${what} is required, and nothing sets it. Set it in kalfa.toml. Fix the file and run: ${CONFIGURE}`;
  expect(await refusal(home, SERVE), "a project without agents").toBe(lacks("agents.image"));
  for (const [text, reason] of [
    [withAgents({ image: "" }), lacks("agents.image")],
    [settings({}) + `[agents]\nimage = "x@sha256:${"a".repeat(64)}"\n`, lacks("agents.harnesses")],
    [withAgents({ image: "x:latest" }), /agents\.image/u],
    [withAgents({ harnesses: 'any = ["agent"]' }), /agents\.harnesses/u],
    [withAgents({ harnesses: "any = []" }), /agents\.harnesses/u],
  ] as const) {
    await configure(home, text);
    const said = await refusal(home, SERVE);
    if (typeof reason === "string") expect(said).toBe(reason);
    else expect(said).toMatch(reason);
    expect(said).toContain(CONFIGURE);
    expect(existsSync(at(home, "agents.db")), "no book yet").toBe(false);
  }
  // Claude Code by a way of the person's own would start without its check, so it does not start at all.
  await configure(home, withAgents({ harnesses: `claude = ["${command[0]}", "--cli"]` }));
  expect(await refusal(home, SERVE)).toBe(
    "agents.harnesses names Claude Code in a way that this kalfa does not start. Write its command exactly as the README does.",
  );
  expect(existsSync(at(home, "agents.db")), "no book yet").toBe(false);
}, 120_000);

// Plants: leave the lock out; take the path as it was typed; keep the lock in a file that a kill leaves held.
it("P4 a second agents process refuses, also by another path to the folder, and the next one starts once the first is killed", async () => {
  const home = await computer("agents-two", withAgents());
  const other = join(temp, "agents-two-by-a-link");
  await symlink(home, other);
  const first = run(home, SERVE);
  expect(await first.sees("ready")).toEqual({ state: "ready", role: "agents process" });
  for (const from of [home, other]) expect(await refusal(from, SERVE)).toBe(ANOTHER);
  // The one that was refused has not taken the first one's socket.
  expect(statSync(at(home, "agents.sock")).isSocket()).toBe(true);
  expect(statSync(at(home, "agents.db")).mode & 0o777).toBe(0o600);
  await first.kill();
  const third = run(other, SERVE);
  await third.sees("ready");
  expect(await refusal(home, SERVE)).toBe(ANOTHER);
  expect(await third.stop()).toEqual({ state: "stopped" });
}, 120_000);

// Plants: go on without the book; end with no line; say `ready` first.
it("P4 a book that another program holds, or that is none, stops the start with a sentence", async () => {
  const home = await computer("agents-book", withAgents());
  const NO_BOOK =
    "The file agents.db in the project's folder cannot be used. Stop every other program that has it open, and check that this account may write it. Then run: kalfa project serve agents";
  const db = new DatabaseSync(at(home, "agents.db"));
  db.exec("BEGIN EXCLUSIVE");
  const refused = run(home, SERVE);
  expect(await refused.sees("refused")).toEqual({ state: "refused", reason: NO_BOOK });
  expect(await refused.ended()).toBe(1);
  expect(refused.said.map(({ state }) => state)).not.toContain("ready");
  db.exec("ROLLBACK");
  db.close();
  const host = run(home, SERVE);
  await host.sees("ready");
  await host.stop();
  await rm(at(home, "agents.db"));
  await writeFile(at(home, "agents.db"), "no database".repeat(100));
  const none = run(home, SERVE);
  expect((await none.sees("refused"))["reason"]).toBe(NO_BOOK);
  expect(await none.ended()).toBe(1);
  await rm(at(home, "agents.db"));
  await mkdir(at(home, "agents.db"));
  const folder = run(home, SERVE);
  expect((await folder.sees("refused"))["reason"]).toBe(NO_BOOK);
  expect(await folder.ended()).toBe(1);
}, 120_000);

/** A project of another build: it answers the one question that every build answers, with its own name. */
const otherBuild = async (home: string) => {
  const peers = new Set<Socket>();
  const asked = new Set<string>();
  const server = createServer((peer) => {
    peers.add(peer);
    peer.on("error", () => {});
    createInterface({ input: peer }).on("line", (line) => {
      for (const { id, method } of [JSON.parse(line)].flat()) {
        if (method) asked.add(method);
        if (method === "build")
          peer.write(JSON.stringify({ jsonrpc: "2.0", id, result: "another" }) + "\n");
      }
    });
  });
  const before = process.umask(0o077);
  server.listen(at(home, "project.sock"));
  await until("the other project", () => server.listening);
  process.umask(before);
  return {
    asked,
    close: async () => {
      for (const peer of peers) peer.destroy();
      await new Promise((done) => server.close(done));
    },
  };
};

// Plants: say it at each try; say nothing of the other build; call a project that is away another build.
it("P4 with no project, or with one of another build at the other end, it is ready and says once what it waits for", async () => {
  const home = await computer("other", withAgents());
  // Its image is a line of its own, and another law's.
  const about = () => waiting(host).filter((say) => !/image|container/u.test(say));
  const host = run(home, SERVE);
  await host.sees("ready");
  await until("the first line", () => about().includes(AWAY));
  await setTimeout(2_000);
  expect(about()).toEqual([AWAY]);
  const project = await otherBuild(home);
  await until("the other build", () => about().includes(OTHER));
  await setTimeout(2_000);
  expect(about()).toEqual([AWAY, OTHER]);
  await project.close();
  await until("the project to be away again", () => about().length === 3);
  const next = await otherBuild(home);
  await until("the other build again", () => about().length === 4);
  expect(about()).toEqual([AWAY, OTHER, AWAY, OTHER]);
  await next.close();
  expect(await host.stop()).toEqual({ state: "stopped" });
}, 120_000);

// Plants: say it at each try; say it once for good; let the tool's words through; look for the image once.
it("an agents process with no container tool or no image starts, says why its agents would wait when that changes, and stops as it was asked", async () => {
  const home = await computer("agents-tool", withAgents());
  const own = join(temp, "agents-own-tool");
  await mkdir(own);
  const container = (text: string) =>
    writeFile(join(own, "container"), "#!/bin/sh\n" + text + "\n", { mode: 0o755 });
  const host = run(home, SERVE, { PATH: `${own}:/usr/bin:/bin` });
  await host.sees("ready");
  const says = [
    "The container tool did not start. Check that it is installed.",
    "The container tool failed or took too long, or its answer was not understood. It is asked again by itself.",
    "The image in agents.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it.",
  ];
  const about = () => waiting(host).filter((say) => say !== AWAY);
  await until("no tool", () => about().length === 1);
  await setTimeout(6_000);
  await container("echo a secret of the tool >&2\nexit 9");
  await until("a tool that fails", () => about().length === 2);
  await container('[ "$1" = image ] && exit 1\necho "[]"');
  await until("no image", () => about().length === 3);
  await setTimeout(6_000);
  expect(about()).toEqual(says);
  expect(await host.stop()).toEqual({ state: "stopped" });
  expect(JSON.stringify(host.said)).not.toMatch(/secret|\.ts:|Error|"at /u);
}, 120_000);

// Plants: read the setting and pass nothing on; leave the setting out.
// Not on a Mac: the real service of the person's computer shows in `/bin/ps`, and it runs.
it.skipIf(process.platform === "darwin")(
  "a container service that is down is started over the folder in the person's own file, and a folder that is not written from the root stops the start",
  async () => {
    const home = await computer("agents-data", withAgents());
    const calls = join(home, "calls");
    const path = await programs("agents-service", {
      container: `case "$1" in
  list) [ -e ${calls} ] && echo "[]" && exit; echo "Connection invalid" >&2; exit 1 ;;
  system) [ "$2" = status ] && echo '{"status":"unregistered"}' && exit 1; printf '%s\\n' "$*" > ${calls} ;;
  *) [ "$1" = image ] && exit 1; echo "[]" ;;
esac`,
    });
    const own = async (folder: string) => {
      await mkdir(join(home, ".kalfa"), { recursive: true });
      await writeFile(join(home, ".kalfa", "kalfa.toml"), `[containers]\ndata = "${folder}"\n`);
    };
    await own("data");
    expect(await refusal(home, SERVE, path)).toMatch(/containers\.data is not an absolute path/u);
    await own(home);
    const host = run(home, SERVE, path);
    await host.sees("ready");
    await until("the start of the service", () => existsSync(calls));
    expect(readFileSync(calls, "utf8")).toBe(
      `system start --disable-kernel-install --app-root ${home}\n`,
    );
    expect(await host.stop()).toEqual({ state: "stopped" });
  },
  120_000,
);

// Plants: say `ready` before the socket is there; make a container for the look; leave the socket's process running after a stop.
it.runIf(able)(
  "the README's own rows, with an image that is there, make an agents process ready, and a stop and a Ctrl-C leave nothing running",
  async () => {
    const readme = readFileSync(join(import.meta.dirname, "../../../kalfa/os/README.md"), "utf8");
    const rows = readme.split("## Run the agents")[1]!.split("```toml\n")[1]!.split("```")[0]!;
    const text =
      settings({}) + rows.replaceAll(/^ {3}/gmu, "").replace(/image = ".*"/u, `image = "${image}"`);
    expect(text).toContain(image);
    expect(rows, "the program that the image ships").toContain(`claude_code = ["${command[0]}"]`);
    const home = await computer("agents-real", text);
    const calls = join(temp, "agents-calls");
    const path = await programs("agents-container", {
      container: `printf '%s\\n' "$*" >> ${calls}\nexec ${tool} "$@"`,
    });
    const host = run(home, SERVE, path);
    expect(await host.sees("ready")).toEqual({ state: "ready", role: "agents process" });
    expect(statSync(at(home, "agents.sock")).mode & 0o077, "closed to other accounts").toBe(0);
    const asked = () => (existsSync(calls) ? readFileSync(calls, "utf8").split("\n") : []);
    await until("the look for the image", () =>
      asked().some((call) => call.startsWith("image inspect ")),
    );
    await setTimeout(6_000);
    expect(waiting(host)).toEqual([AWAY]);
    expect(await host.stop()).toEqual({ state: "stopped" });
    const again = run(home, SERVE, path);
    await again.sees("ready");
    process.kill(again.pid, "SIGINT");
    expect(await again.ended()).toBe(130);
    expect(again.said.at(-1)).toEqual({ state: "stopped" });
    // Every call of both processes went through our own `container`, so this sees all that they made, and nothing of another run.
    expect(
      asked().filter((call) =>
        /^(create|start|run|delete|build|(volume|network) (create|delete))\b/u.test(call),
      ),
    ).toEqual([]);
  },
  120_000,
);
