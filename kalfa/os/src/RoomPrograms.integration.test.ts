// Ticket 4280: two people start a project's programs from a room of the built kalfa, over a project that is killed once.
// Fixed: it is one path through one installation. The drawn cases are in RoomPrograms.test.ts and RoomAdmission.test.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { installed } from "./InstalledRoom.test-support.ts";

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    body: Schema.Struct({ program: Schema.String }),
    metadata: Schema.Struct({
      identity: Schema.Struct({
        senders: Schema.Array(Schema.Struct({ actsFor: Schema.String })),
      }),
    }),
  }),
);
const access = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  // B reads and writes here, and starts nothing.
  "[[access.rooms]]",
  'id = "desk"',
  'path = "/public/desk"',
  'read = ["human:b"]',
  'write = ["human:b"]',
  "use = []",
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");

// Plant: leave the packs out of `shell` in node.ts.
it("N7 scenario: two people start a pack's programs from the rooms of the installed kalfa, read what they say, and find it again after a kill", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "programs-")));
  const install = join(temp, "install");
  const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
  const { service, step, prompt, transfer, setUp, close } = installed({
    temp,
    install,
    env: { PATH: process.env["PATH"] },
  });
  try {
    const build = spawnSync(
      process.execPath,
      [
        "src/build-mini.ts",
        install,
        "--entry",
        "src/fixtures/entry.ts",
        "--pack",
        "src/fixtures/sample",
      ],
      { cwd: join(import.meta.dirname, ".."), encoding: "utf8" },
    );
    expect([build.status, build.stderr]).toEqual([0, ""]);
    await setUp(mini, a, b);
    const give = (name: string, text: string) => writeFile(join(mini, name), text, { mode: 0o600 });
    await give("start.fab", "from /packs/sample use worker\nsummon worker as one\n");
    await give("kalfa.toml", access);
    const digest = createHash("sha256").update(access).digest("hex");
    await step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
    const open = async (args: string, first: string) => {
      const project = await service(mini, args, first);
      for (let said = first; said !== "ready";) said = await project.ask("");
      return project;
    };
    let project = await open("project serve invitation.json answer.json members.json", "room");
    for (const home of [a, b]) await transfer(mini, home, "connection");
    const left = await service(a, "up connection.json");
    const right = await service(b, "up connection.json");

    const held = join(mini, ".kalfa-mini", "held");
    const asked = () => readFile(join(mini, ".kalfa-mini", "asked"), "utf8");

    // 1. A starts a program by its name, and both people read what it says.
    let mine = prompt(a);
    mine.type("from /packs/sample use echo, mail");
    mine.type("echo --words hello as first");
    await mine.see("echo says hello");
    const theirs = prompt(b);
    await theirs.see("echo says hello");

    // 2. A program whose service this project does not have says so, a name that is not there too, and the next line runs.
    mine.type("mail as letter");
    await mine.see('mail needs "mail", and this project does not supply it. Nothing was started.');
    mine.type("from /packs/sample use nobody");
    await mine.see("The project could not accept this line.");
    mine.type("echo --words again as second");
    await mine.see("echo says again");

    // 3. The project's own programs are there too.
    const asking = prompt(a);
    asking.type("from /bin use help");
    asking.type("help --program echo as help1");
    await asking.see("described");
    await asking.close();

    // 4. B may read and write at the desk, and start nothing there. The next post still appears.
    const desk = prompt(b, "/public/desk");
    desk.type("from /packs/sample use echo");
    desk.type("echo --words no as third");
    await desk.see("The project could not accept this line.");
    desk.type("#still here");
    await desk.see("#  still here");
    await desk.close();

    // 5. A closes the prompt and opens it again. The job that runs still answers, and a program starts by its name with no import.
    mine.type("from /packs/sample use worker");
    mine.type("worker as helper");
    await mine.see("helper started");
    await mine.close();
    mine = prompt(a);
    mine.type("@helper nothing");
    await mine.see("The actor does not declare this input.");
    mine.type("echo --words reopened as fifth");
    await mine.see("echo says reopened");

    // 6. The project dies while a job waits for its answer. It opens again with the same job, which then says its words once.
    await writeFile(held, "");
    const early = mine.count("  running");
    mine.type("echo --words late as fourth");
    await mine.see("  running", early + 1);
    await expect.poll(asked, { timeout: 25_000 }).toContain("late");
    await project.kill();
    await rm(held);
    project = await open("project serve", "program");
    for (const side of [left, right]) await side.until("sync", "synced");

    // 7. Whoever opens the room again reads all of it, once.
    await mine.close();
    await theirs.close();
    for (const home of [a, b]) {
      const again = prompt(home);
      await again.see("echo says late");
      const text = await again.close();
      for (const words of ["hello", "again", "reopened", "late"])
        expect(text.split("echo says " + words), words + " in " + text).toHaveLength(2);
    }
    await right.stop();
    await left.stop();
    await project.stop();

    // Each job has one start, also the one that was cut, and it names A.
    const saved = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"), { readOnly: true });
    const starts = saved
      .prepare(
        "SELECT body, metadata FROM ledger_entries WHERE type = 'starting' AND stream GLOB 'processes/steps/*' ORDER BY position",
      )
      .all()
      .map(({ body, metadata }) =>
        decode({ body: JSON.parse(String(body)), metadata: JSON.parse(String(metadata)) }),
      );
    saved.close();
    const byA = (program: string) => ({
      body: { program },
      metadata: { identity: { senders: [{ actsFor: "a" }] } },
    });
    const echo = byA("/packs/sample/echo");
    const worker = byA("/packs/sample/worker");
    expect(starts).toEqual([echo, echo, byA("/bin/help"), worker, echo, echo]);
  } finally {
    close();
    await rm(temp, { recursive: true, force: true });
  }
}, 240_000);
