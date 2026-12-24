// Ticket 4387: two people summon an agent each at the room prompt of the built kalfa, over a project that is killed once.
// Fixed: it is one path through one installation. The drawn cases are in Agents.test.ts and in kalfa/os. The product
// brings every key, room, service and saved row here. The law gives only the project's `.local` name, and pipes for a terminal.
import { createHash } from "node:crypto";
import { cp, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { inject } from "vitest";

import { installed, sized } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import { changesLeftOut, serve } from "./LeftOut.test-support.ts";

const Row = Schema.Struct({ stream: Schema.String, type: Schema.String, body: Schema.Json });
const decode = Schema.decodeUnknownSync(Row);
const decodeStart = Schema.decodeUnknownSync(Schema.Struct({ room: Schema.String }));
const line = "summon agent --harness claude_code --model fast-one --effort high as scout";
const answer = (human: string) => [
  "@scout runs on the project's computer, not on yours.",
  "You pay for its turns.",
  "Its model and effort are not checked yet. They are checked before its first turn.",
  `Open its room: kalfa program fabsh --room /users/${human}/agents/scout`,
];
/** The rows of a closed prompt, without their time, their person and their sign. */
const shown = (screen: string) =>
  screen.split("\n").flatMap((row) => /^\d\d:\d\d {2}.*? {2,}\S {2}(.*)$/u.exec(row)?.[1] ?? []);
const noJob = "No such job in this room. Check the name and try again.";
const access = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "rooms = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");
const harness = '[agents.harnesses]\nclaude_code = ["/opt/agent"]\n';

it("S11 scenario: a person summons an agent at the installed prompt, finds it again after a kill, and stops it", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "summon-")));
  const install = join(temp, "install");
  const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
  const { service, step, prompt, transfer, setUp, close } = installed({
    temp,
    install,
    env: { PATH: process.env["PATH"] },
  });
  /** What the project saved, oldest first. A running project keeps its file to itself. */
  const rows = (stream: string) => {
    const saved = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"), { readOnly: true });
    try {
      return saved
        .prepare(
          "SELECT stream, type, body FROM ledger_entries WHERE stream GLOB ? ORDER BY position",
        )
        .all(stream)
        .map((row) => decode({ ...row, body: JSON.parse(String(row["body"])) }));
    } finally {
      saved.close();
    }
  };
  try {
    await cp(inject("kalfa"), install, { recursive: true });
    await setUp(mini, a, b);
    const give = (name: string, text: string) => writeFile(join(mini, name), text, { mode: 0o600 });
    await give("start.fab", "from /packs/fabrika use ci\nsummon ci as ci\n");
    const configure = async (text: string) => {
      await give("kalfa.toml", text);
      const digest = createHash("sha256").update(text).digest("hex");
      await step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
    };
    await configure(access + harness);
    // What it leaves out comes first: the scripts, then the three programs for changes. The pack's own `ci` is next, and then the project is ready.
    const open = async (args: string) => {
      const project = await serve({ service }, mini, args);
      await changesLeftOut(project);
      expect(await project.ask("")).toBe("program");
      expect(await project.ask("")).toBe("ready");
      return project;
    };
    let project = await open("project serve invitation.json answer.json members.json");
    for (const home of [a, b]) await transfer(mini, home, "connection");
    const left = await service(a, "up connection.json");
    const right = await service(b, "up connection.json");
    /** Types the summon and reads its four lines. */
    const summon = async (tab: ReturnType<typeof prompt>, human: string, times = 1) => {
      tab.type(line);
      for (const text of answer(human)) await tab.see(text, times);
    };

    // 1. A summons. The agent has a room, which its person can open and use.
    const mine = prompt(a);
    await summon(mine, "a");
    const own = "/users/a/agents/scout";
    const room = prompt(a, own);
    room.type("#hello scout");
    await room.see("#  hello scout");
    // In a window its prompt and its history name it by its path, and not by the random id it was saved under.
    const named = prompt(a, own, a, sized(100, 24));
    await named.see(own + "> ");
    named.press("\x1b[5~");
    await named.see("Posting in " + own);
    await named.close();

    // 2. The project dies and comes back. The same line finds the same agent.
    await project.kill();
    project = await open("project serve");
    for (const side of [left, right]) await side.until("sync", "synced");
    await summon(mine, "a", 2);

    // 3. B has a `scout` too, and no way into A's room.
    const theirs = prompt(b);
    await summon(theirs, "b");
    expect(await prompt(b, own).ended()).toEqual([
      1,
      `Couldn’t open ${own}. Check the path and your access. [os.room]\n`,
    ]);

    // 4. The agent's room is one of the project's, so an import there goes to the project. Its `/bin`
    // has no `ci`, so it says no.
    room.type("from /bin use ci");
    await room.see("The project could not accept this line.");
    await room.close();

    // 5. A `--yes` that answers no question ends nothing: the same line still finds the live agent. A plain stop ends it.
    mine.type("stop @scout --yes");
    await mine.see(noJob);
    await summon(mine, "a", 3);
    mine.type("stop @scout");
    await mine.see("scout stopped by you");
    mine.type("stop @scout");
    await mine.see(noJob, 2);
    await summon(theirs, "b", 2);
    const screen = await mine.close();
    // Each typed line is there as it was typed, every time, and what it got comes right under it.
    const summoned = [line, ...answer("a")];
    expect(shown(screen)).toEqual([
      ...summoned,
      ...summoned,
      "stop @scout --yes",
      noJob,
      ...summoned,
      "stop @scout",
      "scout stopped by you",
      "stop @scout",
      noJob,
    ]);
    // B was in the same room all along, and saw nothing of A's lines.
    const others = [line, ...answer("b")];
    expect(shown(await theirs.close())).toEqual([...others, ...others]);
    await right.stop();
    await left.stop();
    await project.stop();

    // One join and one start each, whatever was typed again. A's agent came back once, and only A's has ended.
    const saved = (stream: string) => rows(stream).map(({ type }) => type);
    const changes = saved("identity/membership").filter((type) => /^(?:joined|left)$/u.test(type));
    expect(changes).toEqual(["joined", "joined", "left"]);
    expect(saved("processes/a/scout")).toEqual([
      "starting",
      "started",
      "started",
      "closing",
      "exited",
      "released",
    ]);
    expect(saved("processes/b/scout").slice(0, 2)).toEqual(["starting", "started"]);
    expect(saved("processes/b/scout")).not.toContain("closing");
    // It started in the room where A posted, and not in the one where A summoned it.
    const [start] = rows("processes/a/scout");
    const { room: started } = decodeStart(start!.body);
    expect(saved("os/rooms/" + started)).not.toEqual([]);
    expect(rows("os/rooms/*").map(({ stream }) => stream)).not.toContain("os/rooms/public");

    // 6. No turn was asked for: of an agent only its request and its receipt are saved.
    expect(saved("agents/*")).toEqual(["requested", "summoned", "requested", "summoned"]);

    // 7. The project takes its harnesses away. Nobody summons an agent any more, and B still ends the one from before.
    await configure(access);
    project = await open("project serve");
    const later = await service(b, "up");
    const last = prompt(b);
    last.type(line.replace("scout", "kite"));
    await last.see("This project has no agents.");
    // It hears a question all the same, and that ends at once.
    last.type("#@scout which rooms?");
    await last.see("@scout could not start. Nothing was paid.");
    last.type("stop @scout");
    await last.see("scout stopped by you");
    await last.close();
    await later.stop();
    await project.stop();
  } finally {
    close();
    await rm(temp, { recursive: true, force: true });
  }
}, 180_000);
