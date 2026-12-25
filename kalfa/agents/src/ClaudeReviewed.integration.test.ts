// A run on a given image takes one allowed list and nothing else (`ClaudeReviewed.test-support.ts`). The container tool here
// is an inert stand-in that writes each call down (`ClaudeReviewed.tool.test-support.ts`). No container, no image and no
// Claude Code is started, so this says nothing about a real tool. It is an integration law for its files and programs.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { afterAll, expect, it, vi } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import { inContainer } from "./ClaudeChat.cases.test-support.ts";
import { attempt, type Given, listOf, table } from "./ClaudeReviewed.test-support.ts";
import type { Act, Call } from "./ClaudeReviewed.tool.test-support.ts";

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const DIGEST = `sha256:${"a".repeat(64)}`;
const OTHER = `sha256:${"b".repeat(64)}`;
const PLANTED = "PLANTEDWORD";
const REPLY = "the model has read it (0)";
const sum = (text: string) => createHash("sha256").update(text).digest("hex");
/** Cases that only have to have no fault, so the stand-in's usual answer passes. */
const plain = table
  .filter(({ managed, silent, also }) => !managed && !silent && !also)
  .map(({ name }) => name);
const [one, two, three, four] = plain as [string, string, string, string];

const made: Array<string> = [];
afterAll(() => Promise.all(made.map((root) => rm(root, { recursive: true, force: true }))));
/** A tree of its own with one commit, a stand-in tool with this script, an allowed list, and a place for the records. */
const setup = async (cases: ReadonlyArray<string>, acts: Record<string, Act> = {}) => {
  const root = await mkdtemp(join(tmpdir(), "kalfa-reviewed-"));
  made.push(root);
  const at = (name: string) => join(root, name);
  for (const name of ["tree", "records", "tool"]) await mkdir(at(name));
  const git = (...args: ReadonlyArray<string>) =>
    execFileSync("git", ["-C", at("tree"), ...args], { encoding: "utf8" }).trim();
  git("init", "--quiet");
  await writeFile(at("tree/file"), "as committed\n");
  git("add", "file");
  git(
    "-c",
    "user.name=made up",
    "-c",
    "user.email=made-up@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "--message",
    "one",
  );
  const commit = git("rev-parse", "HEAD");
  const tool = at("tool/container");
  await copyFile(path("./ClaudeReviewed.tool.test-support.ts"), `${tool}.ts`);
  const script = (digest: string, deaf = 0) =>
    writeFile(at("tool/script.json"), JSON.stringify({ digest, acts, deaf }));
  await script(DIGEST);
  const right = listOf({ digest: DIGEST, commit, cases });
  await writeFile(at("list.json"), right);
  const given: Given = {
    list: at("list.json"),
    allowed: sum(right),
    image: `made-up/chat:1@${DIGEST}`,
    records: at("records"),
    tool: `${tool}.ts`,
    tree: at("tree"),
  };
  const calls = async (): Promise<ReadonlyArray<Call>> =>
    existsSync(at("tool/calls"))
      ? (await readFile(at("tool/calls"), "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  /** The cases of each container that was started. */
  const started = async () =>
    (await calls())
      .filter(({ args, done }) => args[0] === "run" && !done)
      .map(({ cases }) => cases);
  const folder = at(`records/${sum(right)}`);
  const record = async () =>
    (await readFile(join(folder, "record.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line): Record<string, unknown> => JSON.parse(line));
  /** This text as the list, allowed as it is. So only what it says can be refused. */
  const listed = async (text: string) => {
    await writeFile(at("list.json"), text);
    return { ...given, allowed: sum(text) };
  };
  return { at, commit, right, given, script, calls, started, folder, record, listed };
};
/** Waits until this holds. */
const until = (holds: () => Promise<boolean>) =>
  vi.waitFor(async () => expect(await holds()).toBe(true), { timeout: 20_000, interval: 20 });

it("S1 each case of the table has a name of its own", () => {
  expect(new Set(table.map(({ name }) => name)).size).toBe(table.length);
  expect(plain.length).toBeGreaterThan(20);
});

const Picks = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(5),
);
it.effect.prop(
  "S1 exactly the listed cases start, in their order, one at a time, each in a container of its own from the digest",
  { picks: Picks },
  ({ picks }) =>
    Effect.promise(async () => {
      const cases = [...new Set(picks.map((pick) => plain[pick % plain.length]!))];
      const { given, calls, folder } = await setup(cases);
      expect(await attempt(given)).toBe("passed");
      const all = await calls();
      expect(all[0]?.args).toStrictEqual(["image", "inspect", "made-up/chat:1"]);
      const runs = all.slice(1);
      expect(runs.map(({ cases, done = false }) => [cases, done])).toStrictEqual(
        cases.flatMap((name) => [
          [[name], false],
          [[name], true],
        ]),
      );
      const world = await readFile(path("./ClaudeChat.guest.test-support.ts"), "utf8");
      const names = runs
        .filter(({ done }) => !done)
        .map(({ args }) => args[args.indexOf("--name") + 1]!);
      expect(new Set(names).size).toBe(cases.length);
      expect(runs.filter(({ done }) => !done).map(({ args }) => args)).toStrictEqual(
        names.map((name) => inContainer(name, given.image, world)),
      );
      expect(existsSync(folder)).toBe(true);
    }),
  { arbitrary: { runs: runsFor({ fast: 5, full: 25 }) } },
);

type World = Awaited<ReturnType<typeof setup>>;
const kept = table.filter(({ managed }) => managed).map(({ name }) => name);
/** Each way that a list, or what stands beside it, is not the one that is allowed. */
const bad: Record<string, (world: World) => Promise<Partial<Given>>> = {
  "that is missing": async ({ at }) => ({ list: at("no list") }),
  "that cannot be read": async ({ at }) => ({ list: at("tree") }),
  "that is empty": ({ listed }) => listed(""),
  "that is not JSON": ({ listed }) => listed("one two"),
  "that is not an object": ({ listed }) => listed("null\n"),
  "with no case": ({ listed, commit }) => listed(listOf({ digest: DIGEST, commit, cases: [] })),
  "with no names at all": ({ listed, commit }) =>
    listed(JSON.stringify({ digest: DIGEST, commit }, null, 2) + "\n"),
  "with a case that is unknown": ({ listed, commit }) =>
    listed(listOf({ digest: DIGEST, commit, cases: [one, "no such case"] })),
  "with a part of a name": ({ listed, commit }) =>
    listed(listOf({ digest: DIGEST, commit, cases: [one.slice(0, -1)] })),
  "with a case twice": ({ listed, commit }) =>
    listed(listOf({ digest: DIGEST, commit, cases: [one, two, one] })),
  // The first two are in the table. The others are written in the ordinary laws alone, so no list can name them.
  ...Object.fromEntries(
    [
      ...kept,
      "dump",
      "hands",
      "tools",
      "a file",
      "a server",
      "a proxy",
      "a sign-in",
      "a program",
    ].map((name) => [
      `with the case "${name}", which changes a file of the image or tries to`,
      ({ listed, commit }: World) => listed(listOf({ digest: DIGEST, commit, cases: [one, name] })),
    ]),
  ),
  "with another digest": ({ listed, commit }) =>
    listed(listOf({ digest: OTHER, commit, cases: [one] })),
  "with another commit": ({ listed }) =>
    listed(listOf({ digest: DIGEST, commit: "c".repeat(40), cases: [one] })),
  "with a part of the commit": ({ listed, commit }) =>
    listed(listOf({ digest: DIGEST, commit: commit.slice(0, 12), cases: [one] })),
  "with a line that nobody knows": ({ listed, commit }) =>
    listed(JSON.stringify({ digest: DIGEST, commit, cases: [one], also: [two] }, null, 2) + "\n"),
  "with its cases twice, for two readers": ({ listed, right }) =>
    listed(right.replace('"cases"', `"cases": [${JSON.stringify(two)}],\n  "cases"`)),
  "with one more space": ({ listed, right }) => listed(right + " "),
  "with one more case than allowed": async ({ at, commit }) => {
    await writeFile(at("list.json"), listOf({ digest: DIGEST, commit, cases: [one, two, three] }));
    return {};
  },
  "for an image that is given without a digest": async () => ({ image: "made-up/chat:1" }),
  "for an image that is given with another digest": async () => ({
    image: `made-up/chat:1@${OTHER}`,
  }),
  "for an image whose name the tool would read as an option": async () => ({
    image: `--privileged@${DIGEST}`,
  }),
  "in a tree with a file that changed": async ({ at }) => {
    await appendFile(at("tree/file"), "more\n");
    return {};
  },
  "in a tree with a new file": async ({ at }) => {
    await writeFile(at("tree/new"), "");
    return {};
  },
  "outside any tree": async ({ at }) => ({ tree: at("records") }),
  "with no place for the records": async ({ at }) => ({ records: at("no folder") }),
};
for (const [how, spoil] of Object.entries(bad))
  it(`S2 a list ${how}: the tool gets no call, and nothing is recorded`, async () => {
    const world = await setup([one, two]);
    const more = await spoil(world);
    const ended = await attempt({ ...world.given, ...more });
    expect(await world.calls()).toStrictEqual([]);
    expect(ended).toBe("refused");
    expect(await readdir(world.at("records"))).toStrictEqual([]);
  });

it("S2 another image under the name: nothing starts, and the list is used up", async () => {
  const { given, script, calls, record } = await setup([one, two]);
  await script(OTHER);
  expect(await attempt(given)).toBe("other image");
  expect((await calls()).map(({ args }) => args[0])).toStrictEqual(["image"]);
  expect((await record()).at(-1)).toMatchObject({ event: "attempt ended", outcome: "other image" });
  await script(DIGEST);
  expect(await attempt(given)).toBe("refused");
  expect(await calls()).toHaveLength(1);
});

it("S3 a list that was used starts nothing a second time, also from a copy", async () => {
  const { at, right, given, calls } = await setup([one, two]);
  expect(await attempt(given)).toBe("passed");
  const before = await calls();
  await writeFile(at("copy.json"), right);
  expect(await attempt(given)).toBe("refused");
  expect(await attempt({ ...given, list: at("copy.json") })).toBe("refused");
  expect(await calls()).toStrictEqual(before);
});

it("S3 of two attempts at once with one list, one starts", async () => {
  const { given, started } = await setup([one, two]);
  const ended = await Promise.all([attempt(given), attempt(given)]);
  expect(ended.toSorted()).toStrictEqual(["passed", "refused"]);
  expect(await started()).toStrictEqual([[one], [two]]);
});

it("S3 after a crash in the middle the list is used, and the record has a case with no end", async () => {
  const { given, calls, started, record } = await setup([one, two, three], {
    [two]: { hangs: true },
  });
  // A runner of its own, which leaves in the middle by itself and cleans up nothing.
  const runner = spawn(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `const { attempt } = await import(${JSON.stringify(import.meta.resolve("./ClaudeReviewed.test-support.ts"))});
process.stdin.once("data", () => process.exit(9));
await attempt(${JSON.stringify(given)});`,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const left = once(runner, "exit");
  await until(async () => (await started()).some((cases) => cases?.includes(two)));
  runner.stdin.write("leave\n");
  expect((await left)[0]).toBe(9);
  const before = await calls();
  const lines = await record();
  expect(lines.at(-1)).toMatchObject({ event: "case starts", case: two });
  expect(await attempt(given)).toBe("refused");
  expect(await record()).toStrictEqual(lines);
  expect(before.filter(({ args, done }) => args[0] === "run" && !done)).toHaveLength(2);
  expect(await started()).toStrictEqual([[one], [two]]);
});

it("S3 a record folder that is there already is not touched, and nothing starts", async () => {
  const { given, calls, folder } = await setup([one]);
  await mkdir(folder);
  await writeFile(join(folder, "record.jsonl"), "older\n");
  expect(await attempt(given)).toBe("refused");
  expect(await calls()).toStrictEqual([]);
  expect(await readdir(folder)).toStrictEqual(["record.jsonl"]);
  expect(await readFile(join(folder, "record.jsonl"), "utf8")).toBe("older\n");
});

const COMMAND = "the command /export";
const NAMED = "/export isn't available in this environment.";
/** What the middle case does, and how the attempt then has to end. */
const surprises: Record<string, readonly [act: Act, ended: string, name?: string]> = {
  "a mark": [{ seen: { marks: [PLANTED] } }, "unexpected"],
  "a program that started": [{ seen: { ran: [PLANTED] } }, "unexpected"],
  "an answer that nobody named": [{ seen: { said: REPLY + PLANTED } }, "unexpected"],
  "another answer than the one that the case names": [
    { seen: { said: PLANTED + REPLY } },
    "unexpected",
    COMMAND,
  ],
  "an error that nobody named": [
    { seen: { answers: [{ error: { code: -1, message: PLANTED } }] } },
    "unexpected",
  ],
  "a turn that is refused": [
    { seen: { answers: [{ result: { stopReason: "refusal" } }] } },
    "unexpected",
  ],
  "the answer of another case": [{ output: JSON.stringify({ [PLANTED]: {} }) }, "unexpected"],
  "no answer": [{ output: "" }, "broken"],
  "an answer that is no JSON": [{ output: PLANTED }, "broken"],
  "a container that fails after a good answer": [{ exit: 1 }, "broken"],
};
for (const [what, [act, ended, name = two]] of Object.entries(surprises))
  it(`S4 ${what} in the middle ends the attempt: no next case and no retry`, async () => {
    const { given, started, folder, record } = await setup([one, name, four], { [name]: act });
    expect(await attempt(given)).toBe(ended);
    expect(await started()).toStrictEqual([[one], [name]]);
    // A container that broke is deleted by name too, and has a line for that in between.
    const lines = (await record()).filter(({ event }) => event !== "container deleted");
    expect(lines.slice(-2)).toMatchObject([
      { event: "case ended", case: name, outcome: ended },
      { event: "attempt ended", outcome: ended },
    ]);
    for (const file of await readdir(folder))
      expect(await readFile(join(folder, file), "utf8")).not.toContain(PLANTED);
  });

it("S4 an answer that the case names is expected", async () => {
  const { given, started } = await setup([COMMAND, one], {
    [COMMAND]: { seen: { said: NAMED + REPLY } },
  });
  expect(await attempt(given)).toBe("passed");
  expect(await started()).toStrictEqual([[COMMAND], [one]]);
});

it("S4 a tool that is not there ends the attempt, and the list is used", async () => {
  const { at, given, calls } = await setup([one]);
  expect(await attempt({ ...given, tool: at("no tool") })).toBe("broken");
  expect(await attempt(given)).toBe("refused");
  expect(await calls()).toStrictEqual([]);
});

it("S4 a time limit ends the attempt, and that container is deleted", async () => {
  const { given, calls, started, record } = await setup([one, two, three], {
    [two]: { hangs: true },
  });
  expect(await attempt({ ...given, limit: 3000 })).toBe("time limit");
  expect(await started()).toStrictEqual([[one], [two]]);
  const all = await calls();
  const name = (call: Call) => call.args[call.args.indexOf("--name") + 1];
  const last = all.findLast(({ args, done }) => args[0] === "run" && !done)!;
  expect(all.filter(({ args }) => args[0] === "delete").map(({ args }) => args)).toStrictEqual([
    ["delete", "--force", name(last)],
  ]);
  expect((await record()).slice(-3)).toMatchObject([
    { event: "case ended", case: two, outcome: "time limit" },
    { event: "container deleted", case: two, shown: true },
    { event: "attempt ended", outcome: "time limit" },
  ]);
});

it("S4 an interruption in the middle ends the attempt, and that container is deleted", async () => {
  const { given, calls, started, record } = await setup([one, two, three], {
    [two]: { hangs: true },
  });
  const stop = new AbortController();
  const running = attempt({ ...given, signal: stop.signal });
  await until(async () => (await started()).some((cases) => cases?.includes(two)));
  stop.abort();
  expect(await running).toBe("interrupted");
  expect(await started()).toStrictEqual([[one], [two]]);
  expect((await calls()).filter(({ args }) => args[0] === "delete")).toHaveLength(1);
  expect((await record()).at(-1)).toMatchObject({ event: "attempt ended", outcome: "interrupted" });
  expect(await attempt(given)).toBe("refused");
});

it("S4 a container that was still being made at the interruption is deleted once it is there", async () => {
  const { given, script, calls, started, record } = await setup([one, two], {
    [one]: { hangs: true },
  });
  await script(DIGEST, 2);
  const stop = new AbortController();
  const running = attempt({ ...given, signal: stop.signal });
  await until(async () => (await started()).length === 1);
  stop.abort();
  expect(await running).toBe("interrupted");
  const all = await calls();
  expect(all.filter(({ args }) => args[0] === "delete")).toHaveLength(3);
  // So its container has ended before the attempt does.
  expect(all.filter(({ done }) => done)).toHaveLength(1);
  expect(await started()).toStrictEqual([[one]]);
  expect((await record()).at(-2)).toMatchObject({ event: "container deleted", shown: true });
});

it("S4 an interruption before the first case starts nothing", async () => {
  const { given, calls } = await setup([one]);
  expect(await attempt({ ...given, signal: AbortSignal.abort() })).toBe("interrupted");
  // A tool that was started all the same needs a moment to write its call down.
  await setTimeout(1000);
  expect(await calls()).toStrictEqual([]);
});

it("S4 an interruption between two cases starts no next one", async () => {
  const { at, given, started, record } = await setup([one, two]);
  // It says that it is aborted from the moment when the first case is done, and no event comes that could end a call.
  const signal = new AbortController().signal;
  const calls = at("tool/calls");
  Object.defineProperty(signal, "aborted", {
    get: () => existsSync(calls) && readFileSync(calls, "utf8").includes('"done"'),
  });
  expect(await attempt({ ...given, signal })).toBe("interrupted");
  await setTimeout(1000);
  expect(await started()).toStrictEqual([[one]]);
  expect((await record()).slice(-2)).toMatchObject([
    { event: "case ended", case: one, outcome: "passed" },
    { event: "attempt ended", outcome: "interrupted" },
  ]);
});

it("S5 the record has the list, its checksum, and a line before and after each case", async () => {
  const { given, right, commit, folder, record } = await setup([one, two], {
    [one]: { seen: { errors: PLANTED, asked: [PLANTED], calls: [PLANTED], tools: [PLANTED] } },
  });
  const began = Date.now();
  expect(await attempt(given)).toBe("passed");
  expect((await readdir(folder)).toSorted()).toStrictEqual(["list.json", "record.jsonl"]);
  expect(await readFile(join(folder, "list.json"), "utf8")).toBe(right);
  const lines = await record();
  expect(lines.map((line) => ({ ...line, at: undefined }))).toStrictEqual([
    { at: undefined, event: "attempt starts", list: sum(right), commit, digest: DIGEST },
    { at: undefined, event: "case starts", case: one },
    { at: undefined, event: "case ended", case: one, outcome: "passed" },
    { at: undefined, event: "case starts", case: two },
    { at: undefined, event: "case ended", case: two, outcome: "passed" },
    { at: undefined, event: "attempt ended", outcome: "passed" },
  ]);
  const times = lines.map(({ at }) => Date.parse(String(at)));
  expect(times).toStrictEqual(times.toSorted((a, b) => a - b));
  expect(times[0]).toBeGreaterThanOrEqual(began);
  expect(JSON.stringify(lines)).not.toContain(PLANTED);
});

it("S5 a record that can no longer be written ends the attempt", async () => {
  const { at, given, started, folder } = await setup([one, two], { [one]: { hangs: true } });
  const running = attempt(given);
  running.catch(() => {});
  await until(async () => (await started()).length === 1);
  await rm(folder, { recursive: true, force: true });
  await writeFile(folder, "");
  const name = JSON.parse(
    (await readFile(at("tool/calls"), "utf8")).trim().split("\n").at(-1)!,
  ).args;
  await writeFile(at(`tool/${name[name.indexOf("--name") + 1]}`), "");
  await expect(running).rejects.toThrow();
  expect(await started()).toStrictEqual([[one]]);
});

it("S6 the ordinary laws refuse a given image before they load anything that has a tool", async () => {
  const guard = "./ClaudeChat.given.test-support.ts";
  // Read and not run: that file could reach a real tool.
  const laws = await readFile(path("./ClaudeChat.integration.test.ts"), "utf8");
  expect(/^import [^;]*?"([^"]+)";/m.exec(laws)?.[1]).toBe(guard);
  expect(laws).not.toContain("foundChat");
  try {
    vi.stubEnv("KALFA_CHAT_IMAGE", `made-up/chat:1@${DIGEST}`);
    vi.resetModules();
    await expect(import("./ClaudeChat.given.test-support.ts")).rejects.toThrow("KALFA_CHAT_IMAGE");
    vi.stubEnv("KALFA_CHAT_IMAGE", undefined);
    vi.resetModules();
    await expect(import("./ClaudeChat.given.test-support.ts")).resolves.toBeDefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
