// Ticket 4742: two programs that take their commit checks from the Fabrika pack's checks.ts hand a commit and a list to each other in the built
// kalfa. A program that writes equal checks itself cannot. The programs and scripts are in fixtures/commits.
// Fixed: it is one path through one installation. The drawn cases are K1 in the pack's checks.test.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";

import { installed } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import manifest from "../package.json" with { type: "json" };

const access = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "rooms = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  // This kalfa's own host for builds asks for its settings before the project opens.
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");
const [one, two] = ["a1".repeat(20), "b2".repeat(20)];
const given = (commit: string, ...commits: ReadonlyArray<string>) =>
  `--commit ${commit} --commits "[${commits.map((id) => `\\"${id}\\"`).join(",")}]"`;

// Plant: make `giver` write its checks itself, as `twin` does.
it("I scenario: the installed kalfa hands a commit and a list from one program to another, typed and by a script, and refuses bad ones and an equal copy of the checks", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "checks-")));
  const install = join(temp, "install");
  const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
  const kalfa = installed({ temp, install, env: { PATH: process.env["PATH"] } });
  try {
    const [node, script, output, ...rest] = manifest.scripts["build:command"].split(" ");
    expect([node, output]).toEqual(["node", "dist/kalfa"]);
    const build = spawnSync(
      process.execPath,
      [script!, install, ...rest, "--pack", "src/fixtures/commits"],
      { cwd: join(import.meta.dirname, ".."), encoding: "utf8" },
    );
    expect([build.status, build.stderr]).toEqual([0, ""]);
    await kalfa.setUp(mini, a, b);
    const give = (name: string, text: string) => writeFile(join(mini, name), text, { mode: 0o600 });
    await give("start.fab", "");
    await give("kalfa.toml", access);
    const digest = createHash("sha256").update(access).digest("hex");
    await kalfa.step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);

    // 1. The project loads `hand` and leaves `alike` out, with the checker's reason.
    const project = await kalfa.service(
      mini,
      "project serve invitation.json answer.json members.json",
      "unloaded",
    );
    while ((await project.ask("")) === "unloaded");
    expect(project.said.at(-1)).toMatchObject({ state: "ready" });
    expect(
      project.said.filter(({ program }) => String(program).startsWith("/packs/commits/")),
    ).toEqual([
      {
        state: "unloaded",
        program: "/packs/commits/alike",
        reason:
          "Line 10: The declaration does not cover this use. Correct the script, then build this kalfa again.",
      },
    ]);
    await kalfa.transfer(mini, a, "connection");
    const laptop = await kalfa.service(a, "up connection.json");

    // 2. A member starts the script in a room, and both values arrive.
    const tab = kalfa.prompt(a);
    tab.type("from /packs/commits use hand, giver, taker, twin");
    tab.type(`hand ${given(one, one, two)} as handed`);
    await tab.see(`took ${one} and ${one} ${two}`);

    // 3. The same line with one bad value starts nothing.
    const bad = [
      given(one.slice(1), one),
      given(one.toUpperCase(), one),
      given(one),
      given(one, two, one.slice(1)),
    ];
    for (const [at, line] of bad.entries()) {
      tab.type(`hand ${line} as bad${at}`);
      await tab.see("The project could not accept this line.", at + 1);
    }

    // 4. Typed lines are held to the same: the shared checks connect, and the copy does not.
    tab.type("taker as last");
    await tab.see("last started");
    for (const [program, alias, answer] of [
      ["giver", "first", "connected @first: gave -> @last.take"],
      ["twin", "copy", "not connected · gave does not fit what the line sends it to."],
    ]) {
      tab.type(`${program} ${given(two, two)} as ${alias}`);
      await tab.see(`${alias!.padEnd(9)}·  gave`);
      tab.type(`@${alias}: gave -> @last.take`);
      await tab.see(answer!);
    }
    const all = await tab.close();
    expect(all).not.toMatch(/bad\d (?:started| *·)/u);

    await laptop.stop();
    await project.stop();
  } finally {
    kalfa.close();
    await rm(temp, { recursive: true, force: true });
  }
}, 240_000);
