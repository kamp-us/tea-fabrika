// IN1 to IN3 of ticket 4206: people file and read tickets from their laptops' room prompts, with the project's own built kalfa.
// What a law expects comes from what was typed, from the screen of the one who typed it, and from a copy of the project's saved file.
// Fixed: each is one path through one installation. The drawn cases are K1 to K9 in Tickets.integration.test.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { installed, sized } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import manifest from "../package.json" with { type: "json" };

let temp: string;
let install: string;
beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "installed-tickets-")));
  install = join(temp, "install");
  const [node, script, output, ...rest] = manifest.scripts["build:command"].split(" ");
  expect([node, output]).toEqual(["node", "dist/kalfa"]);
  const build = spawnSync(process.execPath, [script!, install, ...rest], {
    cwd: join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  expect([build.status, build.stderr]).toEqual([0, ""]);
}, 240_000);
afterAll(() => rm(temp, { recursive: true, force: true }));

/** Both people may use `/public`, and A alone the desk. */
const access = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  "[[access.rooms]]",
  'id = "desk"',
  'path = "/public/desk"',
  ...["read", "write", "use"].map((right) => right + ' = ["human:a"]'),
  // This kalfa's own host for builds asks for its settings before the project opens.
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");
const use = (program: string) => `from /packs/fabrika/tickets use ${program}`;
const criteria = ["Works with the keyboard", "Opens in a new tab"] as const;
const file = (title: string) =>
  `file_ticket --title "${title}" --body "Link to support" --criteria "[\\"${criteria.join('\\",\\"')}\\"]"`;

type Kalfa = ReturnType<typeof installed>;
/** A project and its two people, set up as documented, and the project serving. */
/** The one program of the pack that this kalfa leaves out. `serve` names it first, each time. */
const left = { state: "unloaded", program: "/packs/fabrika/land" };
const scene = async (name: string, preload = "") => {
  const home = join(temp, name);
  await mkdir(home);
  const [mini, a, b] = [join(home, "mini"), join(home, "a"), join(home, "b")];
  const kalfa = installed({
    temp: home,
    install,
    preload,
    env: { PATH: process.env["PATH"] },
  });
  await kalfa.setUp(mini, a, b);
  const give = (name: string, text: string) => writeFile(join(mini, name), text, { mode: 0o600 });
  await give("start.fab", "");
  await give("kalfa.toml", access);
  const digest = createHash("sha256").update(access).digest("hex");
  await kalfa.step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
  // The first words are about the script that this kalfa leaves out, and then the desk, which is new. Then the project is ready.
  const project = await kalfa.service(
    mini,
    "project serve invitation.json answer.json members.json",
    "unloaded",
  );
  expect(project.said[0]).toMatchObject(left);
  expect(await project.ask("")).toBe("room");
  expect(await project.ask("")).toBe("ready");
  for (const to of [a, b]) await kalfa.transfer(mini, to, "connection");
  return { ...kalfa, mini, a, b, project };
};

/** A person's prompt in a window wide enough to show a whole answer on one line. */
const view = { ...sized(4000, 40), NO_COLOR: "1" };
const opened = async (kalfa: Kalfa, home: string, room = "/public") => {
  const tab = kalfa.prompt(home, room, home, view);
  await tab.see("> ");
  return {
    ...tab,
    enter: (line: string) => tab.press(line + "\r"),
    leave: async () => {
      tab.press("\x04");
      expect((await tab.ended())[0]).toBe(0);
    },
  };
};
type Tab = Awaited<ReturnType<typeof opened>>;
/** Everything under My requests, item by item, as Page Up, `m` and the down key show it. */
const requests = async (tab: Tab) => {
  const head = /^My requests · all jobs {2}(\d+)\/(\d+)$/u;
  const poll = { timeout: 25_000 };
  const at = async (n: number) => {
    await expect.poll(() => head.exec(tab.screen()[0]!)?.[1], poll).toBe(String(n));
    return tab.screen();
  };
  tab.press("\x1b[5~");
  await expect.poll(() => tab.screen().join("\n"), poll).toContain("m My requests");
  tab.press("m");
  const first = await at(1);
  const items = [first];
  for (let n = 2; n <= Number(head.exec(first[0]!)![2]); n++) {
    tab.press("\x1b[B");
    items.push(await at(n));
  }
  // The keys after Escape must not join it, so wait until the room is back.
  const back = "\x1b[?1049l";
  const before = tab.count(back);
  tab.press("\x1b");
  await tab.see(back, before + 1);
  // Without what frames the item: the heading and the keys.
  return items.map((lines) => lines.slice(1, -1));
};
/** What a line came to, where its person reads it. */
const answerTo = (items: readonly (readonly string[])[], line: string) => {
  const found = items.filter(([typed]) => typed === line);
  expect(found, JSON.stringify(items)).toHaveLength(1);
  return found[0]!;
};

const entries = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      stream: Schema.String,
      type: Schema.String,
      body: Schema.fromJsonString(Schema.Json),
    }),
  ),
);
/** The saved entries, read from a copy of the project's file and of the journal beside it. The original is never opened. */
const saved = async (mini: string) => {
  const file = join(mini, ".kalfa-mini", "history.db");
  const bytes = () =>
    [file, file + "-journal"].map((path) => (existsSync(path) ? readFileSync(path) : undefined));
  // While the project runs it may write between two reads. Two equal reads are one moment of the file.
  let copy = bytes();
  for (let again = bytes(); !isDeepStrictEqual(copy, again); again = bytes()) copy = again;
  const folder = await mkdtemp(join(temp, "copy-"));
  const path = join(folder, "history.db");
  await writeFile(path, copy[0]!);
  if (copy[1]) await writeFile(path + "-journal", copy[1]);
  const db = new DatabaseSync(path);
  try {
    return entries(
      db.prepare("SELECT stream, type, body FROM ledger_entries ORDER BY position").all(),
    );
  } finally {
    db.close();
    await rm(folder, { recursive: true });
  }
};
type Saved = Awaited<ReturnType<typeof saved>>;
const tickets = (rows: Saved) => rows.filter(({ stream }) => stream.startsWith("tracker/"));
const starts = (rows: Saved) =>
  rows.filter(({ stream, type }) => stream.startsWith("processes/unnamed/") && type === "starting");
/** The project's decision to take a typed line. */
const taken = (rows: Saved, line: string) => {
  const Taken = Schema.Struct({
    source: Schema.Literal(line),
    decision: Schema.TaggedStruct("accepted", {}),
  });
  return rows.filter(({ stream, body }) => stream === "os/sends" && Schema.is(Taken)(body));
};

// Plants: read the original file while the project still runs; save the criteria the other way round.
it("IN1 scenario: a person reads back the ticket they filed, after they closed the prompt and the project was killed, and the saved file holds the same", async () => {
  const f = await scene("in1");
  try {
    const up = [
      await f.service(f.a, "up connection.json"),
      await f.service(f.b, "up connection.json"),
    ];
    const filing = await opened(f, f.a);
    filing.enter(use("file_ticket"));
    filing.enter(file("Help link"));
    await filing.see("filed ticket 1");
    await filing.leave();
    await f.project.kill();
    const project = await f.service(f.mini, "project serve", "unloaded");
    expect(project.said[0]).toMatchObject(left);
    expect(await project.ask("")).toBe("ready");
    for (const side of up) await side.until("sync", "synced");

    const reading = await opened(f, f.a);
    reading.enter(use("read_ticket"));
    reading.enter("read_ticket --ticket 1");
    await reading.see("found ticket 1");
    const [, , answer] = answerTo(await requests(reading), "read_ticket --ticket 1");
    expect(JSON.parse(answer!.replace(/^found /u, ""))).toMatchObject({
      brief: {
        ticket: 1,
        revision: 1,
        author: { _tag: "human", id: "a" },
        title: "Help link",
        body: "Link to support",
        criteria: criteria.map((words, at) => ({ id: at + 1, words, state: "open" })),
      },
    });
    await reading.leave();
    for (const side of up) await side.stop();
    await project.stop();

    const rows = tickets(await saved(f.mini));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "file",
      body: {
        ticket: 1,
        revision: 1,
        senders: [{ _tag: "human", id: "a" }],
        mutation: { contents: { title: "Help link", body: "Link to support", criteria } },
      },
    });
  } finally {
    f.close();
  }
}, 120_000);

/** Laptops reach the project here, at another address of this machine. A Mac has only `::1` for that, and Linux may lack it. */
const relay = process.platform === "darwin" ? "::1" : "127.0.0.2";
const wired = `
if(process.argv.includes("up")){
  const here=dns.lookup;
  dns.lookup=(host,...args)=>host==="mini.local"?lookup("${relay}",...args):here(host,...args);
}
`;
/** The wire between the laptops and the project. While `losing` says so, nothing more from the project arrives. */
const wire = async (port: number) => {
  const state = { losing: async () => false, lost: 0 };
  const server = createServer((laptop) => {
    const project = connect(port, "127.0.0.1");
    let cut = false;
    laptop.pipe(project);
    project.on("data", async (bytes) => {
      project.pause();
      cut ||= await state.losing();
      if (cut) state.lost += bytes.length;
      else laptop.write(bytes);
      project.resume();
    });
    for (const [one, other] of [
      [laptop, project],
      [project, laptop],
    ] as const) {
      one.on("error", () => {});
      one.on("close", () => other.destroy());
    }
  });
  server.listen(port, relay);
  await once(server, "listening");
  return { state, close: () => server.close() };
};

// Plants: let the laptop send the line again under a new id; let it never send the line again.
it("IN2 scenario: a project killed after it took a line, before the laptop heard of it, holds one ticket once the laptop has sent the line again by itself", async () => {
  const f = await scene("in2", wired);
  const address = /"address":"wss:\/\/mini\.local:(\d+)\/"/u;
  const { state, close } = await wire(
    Number(address.exec(await readFile(join(f.a, "connection.json"), "utf8"))![1]),
  );
  const line = file("Help link");
  try {
    const laptop = await f.service(f.a, "up connection.json");
    const tab = await opened(f, f.a);
    tab.enter(use("file_ticket"));
    // Each time the project says something, its file is read first. Once the line is in there, nothing it says arrives.
    state.losing = async () => taken(await saved(f.mini), line).length > 0;
    tab.enter(line);
    await expect.poll(() => state.lost, { timeout: 25_000 }).toBeGreaterThan(0);
    await f.project.kill();
    expect(taken(await saved(f.mini), line)).toHaveLength(1);
    // The laptop still does not know.
    expect(answerTo(await requests(tab), line)[1]).toBe(
      "Local pending · delivery uncertain · work unknown",
    );
    expect(tab.count("filed ticket")).toBe(0);

    state.losing = async () => false;
    const project = await f.service(f.mini, "project serve", "unloaded");
    expect(project.said[0]).toMatchObject(left);
    expect(await project.ask("")).toBe("ready");
    await tab.see("filed ticket 1");
    await laptop.until("sync", "synced");
    // Its own waiting request is gone, so it asked again and heard the answer.
    expect(answerTo(await requests(tab), line).slice(1, 3)).toEqual([
      "Team · inbox received · started",
      'filed {"ticket":1,"revision":1}',
    ]);
    await tab.leave();
    await laptop.stop();
    await project.stop();
    const rows = await saved(f.mini);
    expect([taken(rows, line), starts(rows), tickets(rows)].map((all) => all.length)).toEqual([
      1, 1, 1,
    ]);
  } finally {
    f.close();
    close();
  }
}, 120_000);

// Plants: let every sender through the room check of Tickets.ts; give B the desk.
it("IN3 scenario: a person without a ticket's room reads the same for its number as for one that does not exist, and cannot file in that room", async () => {
  const f = await scene("in3");
  try {
    const left = await f.service(f.a, "up connection.json");
    const right = await f.service(f.b, "up connection.json");
    const desk = await opened(f, f.a, "/public/desk");
    desk.enter(use("file_ticket"));
    desk.enter(file("Help link"));
    await desk.see("filed ticket 1");
    await desk.leave();

    const tab = await opened(f, f.b);
    tab.enter(use("read_ticket"));
    for (const [n, number] of [1, 99].entries()) {
      tab.enter("read_ticket --ticket " + number);
      await tab.see(
        "failed to find the ticket: no such ticket, or this person cannot read it",
        n + 1,
      );
    }
    const items = await requests(tab);
    await tab.leave();
    const [hidden, missing] = [1, 99].map((number) => {
      const id = answerTo(items, "read_ticket --ticket " + number).at(-1)!;
      expect(id).toMatch(/^id /u);
      // The typed line, the job's own message and the job. Only the number and what is new for every job may differ.
      const all = items.filter((lines) => lines.includes(id));
      expect(all).toHaveLength(3);
      return all.map((lines) =>
        lines.map((text) =>
          text
            .replace(/(--ticket |"ticket":)\d+/u, "$1the number")
            .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/u, "an id"),
        ),
      );
    });
    expect(hidden).toEqual(missing);
    // The room's own rows, which others read too, without their times.
    const text = await f.prompt(f.b).close();
    const rows = text.split("\n").flatMap((row) => /read_ticket .*$/u.exec(row) ?? []);
    expect(rows, text).toHaveLength(4);
    expect(rows.slice(0, 2)).toEqual(rows.slice(2));

    // B types the filing of A at the desk's own prompt.
    const outside = f.prompt(f.b, "/public/desk");
    outside.type(use("file_ticket"));
    outside.type(file("Another"));
    expect(await outside.close(1)).toBe(
      "Couldn’t open /public/desk. Check the path and your access. [os.room]\n",
    );
    await right.stop();
    await left.stop();
    await f.project.stop();
    expect(tickets(await saved(f.mini))).toMatchObject([{ body: { ticket: 1, room: "desk" } }]);
  } finally {
    f.close();
  }
}, 120_000);
