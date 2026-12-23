// Tickets 4204 and 4349: this project's own kalfa, built with the Fabrika pack and copied away, starts the pack's real `ci` over a
// real Git folder and the project's own config, and finds the same processes again after a kill. Fixed: it is one path through one installation. The
// refusals and a second project are in kalfa/os, ProjectComputer.integration.test.ts.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

import manifest from "../package.json" with { type: "json" };
import { leftOut, noChanges } from "./LeftOut.test-support.ts";

const Report = Schema.fromJsonString(
  Schema.Struct({
    state: Schema.String,
    status: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(Schema.String),
    program: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
    id: Schema.optionalKey(Schema.String),
  }),
);
const decode = Schema.decodeUnknownSync(Report);
/** What a start file was accepted with. */
const Activated = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      record: Schema.Struct({
        answers: Schema.Array(Schema.Struct({ answer: Schema.Json, source: Schema.String })),
      }),
    }),
  ),
);

it("the built kalfa starts the pack's ci and the project's config once, and finds them again after a kill", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "programs-")));
  const children = new Set<ReturnType<typeof spawn>>();
  try {
    const built = join(temp, "built");
    const [node, script, output, ...rest] = manifest.scripts["build:command"].split(" ");
    expect([node, output]).toEqual(["node", "dist/kalfa"]);
    const build = spawnSync(process.execPath, [script!, built, ...rest], {
      cwd: join(import.meta.dirname, ".."),
      encoding: "utf8",
    });
    expect([build.status, build.stderr]).toEqual([0, ""]);
    const kalfa = join(temp, "copied");
    await cp(built, kalfa, { recursive: true });
    await rm(built, { recursive: true });
    const open = (home: string, line: string) => {
      const child = spawn(process.execPath, [join(kalfa, "kalfa"), ...line.split(" ")], {
        cwd: home,
        env: { HOME: home, PATH: process.env["PATH"] },
        stdio: ["pipe", "pipe", "inherit"],
      });
      children.add(child);
      const ended = once(child, "close").then(([code, signal]) => {
        children.delete(child);
        return code ?? signal;
      });
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      const next = async () => {
        const said = await lines.next();
        if (said.done) throw new Error(line + " ended with " + (await ended));
        return decode(said.value);
      };
      return { child, ended, next };
    };
    const [home, a, b] = [join(temp, "project"), join(temp, "a"), join(temp, "b")];
    /** Opens the project. Its first lines name the scripts of the pack that this kalfa leaves out. */
    const serve = async (line: string) => {
      const opened = open(home, line);
      for (const line of leftOut) expect(await opened.next()).toEqual(line);
      return opened;
    };
    const step = async (home: string, line: string) => {
      const { child, ended, next } = open(home, line);
      const said = await next();
      child.stdin.end();
      expect([line, said.state, said.reason, await ended]).toEqual([line, "saved", undefined, 0]);
    };
    for (const folder of [home, a, b]) await mkdir(folder, { mode: 0o700 });
    const move = (from: string, to: string, name: string) =>
      copyFile(join(from, name + ".json"), join(to, name + ".json"));
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("Missing port");
    listener.close();
    await once(listener, "close");
    await step(home, "project init mini.local 127.0.0.1 " + address.port);
    await move(home, a, "project");
    await move(home, b, "project");
    await step(b, "project candidate project.json");
    await move(b, a, "candidate");
    await step(a, "project invite project.json candidate.json");
    await move(a, b, "invitation");
    await move(a, home, "invitation");
    await step(b, "project accept invitation.json");
    await move(b, a, "answer");
    await move(b, home, "answer");
    await step(a, "project finish answer.json");
    await move(a, home, "members");

    const give = (name: string, text: string) => writeFile(join(home, name), text, { mode: 0o600 });
    await give(
      "start.fab",
      "from . use config\nsummon config as config\nfrom /packs/fabrika use ci\nsummon ci as ci\n",
    );
    // L9 with the setting the pack's host really reads: which jobs a commit must pass has no default.
    const access = [
      "[access]",
      'repository = "sample/one"',
      "roles = []",
      "rooms = []",
      "relationships = []",
      "[access.controls]",
      ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
      "",
    ].join("\n");
    const configure = async (text: string) => {
      await give("kalfa.toml", text);
      const digest = createHash("sha256").update(text).digest("hex");
      await step(home, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
    };
    await configure(access);
    const early = await serve("project serve invitation.json answer.json members.json");
    const stopped = await early.next();
    expect(stopped).toEqual({ state: "refused", reason: expect.stringMatching(/^ci\.jobs is /u) });
    expect(await early.ended).toBe(1);
    const turns = access + "[ci.jobs]\nlint = { counts = true }\n[turns]\nbudget = ";
    // What a job may spend on paid turns comes from the project's own file too.
    await configure(turns + '"much"\n');
    const unpaid = await serve("project serve invitation.json answer.json members.json");
    expect(await unpaid.next()).toEqual({
      state: "refused",
      reason: expect.stringMatching(/turns\.budget is not a valid value/u),
    });
    expect(await unpaid.ended).toBe(1);
    const jobs = turns + "20\n";
    // C5 of 4371 with this project's own settings: a broken one stops the open, and says where it is.
    const broken = jobs + '[delivery]\nreview-max-age = "soon"\n';
    await configure(broken);
    const wrong = await serve("project serve invitation.json answer.json members.json");
    const row = broken.split("\n").findIndex((line) => line.startsWith("review-max-age")) + 1;
    expect(await wrong.next()).toEqual({
      state: "refused",
      reason: expect.stringMatching(
        new RegExp(`kalfa\\.toml, line ${row}: delivery\\.review-max-age `, "u"),
      ),
    });
    expect(await wrong.ended).toBe(1);
    await configure(broken.replace("soon", "40 seconds"));
    // A person's own file says nothing about this project's setting: first another value, then the same fault.
    await mkdir(join(home, ".kalfa"), { mode: 0o700 });
    const person = (age: string) =>
      give(".kalfa/kalfa.toml", `[delivery]\nreview-max-age = "${age}"\n`);
    await person("7 seconds");
    // The builds file is where the program's host keeps its work. A folder in its place cannot open, and text is no database.
    const builds = join(home, ".kalfa-mini", "builds.db");
    for (const spoil of [
      () => mkdir(builds),
      () => writeFile(builds, "not a database".repeat(100)),
    ]) {
      await spoil();
      const spoiled = await serve("project serve invitation.json answer.json members.json");
      expect(await spoiled.next()).toEqual({
        state: "refused",
        reason: `This file of the project cannot be used: ${builds}. Check that this account may write it and that nothing else was saved in its place. Then run this again.`,
      });
      expect(await spoiled.ended).toBe(1);
      await rm(builds, { recursive: true });
    }
    const first = await serve("project serve invitation.json answer.json members.json");
    for (const line of noChanges) expect(await first.next()).toEqual(line);
    const started = [await first.next(), await first.next()];
    expect(started).toEqual(
      [
        ["config", "/etc/config"],
        ["ci", "/packs/fabrika/ci"],
      ].map(([name, program]) => ({
        state: "program",
        status: "started",
        name,
        program,
        id: expect.any(String),
      })),
    );
    expect((await first.next()).state).toBe("ready");
    first.child.kill("SIGKILL");
    expect(await first.ended).toBe("SIGKILL");
    await person("soon");
    const second = await serve("project serve");
    for (const line of noChanges) expect(await second.next()).toEqual(line);
    for (const one of started) expect(await second.next()).toEqual({ ...one, status: "running" });
    expect((await second.next()).state).toBe("ready");
    second.child.stdin.end("stop\n");
    expect((await second.next()).state).toBe("stopped");
    expect(await second.ended).toBe(0);
    const history = new DatabaseSync(join(home, ".kalfa-mini", "history.db"), { readOnly: true });
    try {
      const accepted = history
        .prepare(
          "SELECT body FROM ledger_entries WHERE stream = 'os/startup' AND type = 'activated'",
        )
        .all();
      expect(accepted.map(({ body }) => Activated(body).record.answers)).toEqual(
        Array(2).fill([{ answer: { _tag: "Millis", value: 40_000 }, source: "project file" }]),
      );
    } finally {
      history.close();
    }
  } finally {
    for (const child of children) child.kill("SIGKILL");
    await rm(temp, { recursive: true, force: true });
  }
}, 180_000);
