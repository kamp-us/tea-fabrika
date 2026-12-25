// A run on a given image takes one allowed list and nothing else (`ClaudeReviewed.test-support.ts`). The container tool here
// is an inert stand-in that writes each call down (`ClaudeReviewed.tool.test-support.ts`). No container, no image and no
// Claude Code is started, so this says nothing about a real tool. A person runs it, and no CI job does. From the root:
//   pnpm --dir kalfa/agents exec vitest run --config vitest.reviewed.config.ts
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import {
  appendFile,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { afterAll, expect, it, vi } from "@effect/vitest";

import * as cases from "./ClaudeChat.cases.test-support.ts";
import { attempt, type Given, listOf, type Places, PLACES } from "./ClaudeReviewed.test-support.ts";
import { type Act, type Call, passing, type Script } from "./ClaudeReviewed.tool.test-support.ts";

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const DIGEST = `sha256:${"a".repeat(64)}`;
const OTHER = `sha256:${"b".repeat(64)}`;
const PLANTED = "PLANTEDWORD";
const REPLY = "the model has read it (0)";
const sum = (text: string) => createHash("sha256").update(text).digest("hex");
/** An attempt in places of its own, as only the laws may ask for. */
const go = ({ tree, records, ...given }: Given & Places) => attempt(given, { tree, records });
/** The whole table, and the cases written in the ordinary laws themselves. */
const everyRow = Object.values(cases)
  .filter((rows): rows is ReadonlyArray<cases.Row> => Array.isArray(rows))
  .flat();
const elsewhere = [
  "dump",
  "hands",
  "tools",
  "a file",
  "a server",
  "a proxy",
  "a sign-in",
  "a program",
];
/** What an earlier run saved for the cases that somebody asked for. `/mcp` is the fifth, and its answer can never pass. */
const one = "the command ! cat";
const two = "the command /export";
const three = "the command /add-dir";
const four = "the command /init";
const MCP = "the command /mcp";
const refusedAs = (command: string) => `${command} isn't available in this environment.${REPLY}`;
const said = {
  [one]: REPLY + REPLY,
  [two]: refusedAs("/export"),
  [three]: refusedAs("/add-dir"),
  [four]: refusedAs("/init"),
};

/** The files that a list's commit has to hold as they run here. */
const CODE = [
  "ClaudeReviewed.test-support.ts",
  "ClaudeChat.cases.test-support.ts",
  "ClaudeChat.guest.test-support.ts",
].map((name) => `kalfa/agents/src/${name}`);
const made: Array<string> = [];
afterAll(() => Promise.all(made.map((root) => rm(root, { recursive: true, force: true }))));
/** A tree of its own with one commit, a stand-in tool with this script, an allowed list, and a place for the records. */
const setup = async (names: ReadonlyArray<string>, acts: Record<string, Act> = {}) => {
  const root = await mkdtemp(join(tmpdir(), "kalfa-reviewed-"));
  made.push(root);
  const at = (name: string) => join(root, name);
  for (const name of ["tree", "records", "tool"]) await mkdir(at(name));
  // Not the settings of the person who runs this, who may have hooks.
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...args: ReadonlyArray<string>) =>
    execFileSync("git", ["-C", at("tree"), ...args], { encoding: "utf8", env }).trim();
  git("init", "--quiet");
  await writeFile(at("tree/file"), "as committed\n");
  await mkdir(dirname(at(`tree/${CODE[0]}`)), { recursive: true });
  for (const file of CODE) await copyFile(path(`../../../${file}`), at(`tree/${file}`));
  const committed = () => {
    git("add", ".");
    const who = "-c user.name=made-up -c user.email=made-up@example.com".split(" ");
    git(...who, "commit", "--quiet", "--message", "one");
    return git("rev-parse", "HEAD");
  };
  const commit = committed();
  const tool = at("tool/container");
  await copyFile(path("./ClaudeReviewed.tool.test-support.ts"), `${tool}.ts`);
  const script = (digest: string, more: Omit<Partial<Script>, "digest" | "acts"> = {}) =>
    writeFile(at("tool/script.json"), JSON.stringify({ digest, acts, said, ...more }));
  await script(DIGEST);
  const right = listOf({ digest: DIGEST, commit, cases: names });
  await writeFile(at("list.json"), right);
  const given: Given & Places = {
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
  const naming = (...cases: ReadonlyArray<string>) =>
    listed(listOf({ digest: DIGEST, commit, cases }));
  const things = { at, git, committed, commit, right, given, script };
  return { ...things, calls, started, folder, record, listed, naming };
};
/** Waits until this holds. */
const until = (holds: () => Promise<boolean>) =>
  vi.waitFor(async () => expect(await holds()).toBe(true), { timeout: 20_000, interval: 20 });

it("S1 exactly the listed cases start, in their order, one at a time, each in a container of its own from the digest", async () => {
  const names = [four, one, three, two];
  const { given, calls } = await setup(names);
  expect(await go(given)).toBe("passed");
  const [look, ...runs] = await calls();
  expect(look?.args).toStrictEqual(["image", "inspect", "made-up/chat:1"]);
  expect(runs.map(({ cases, done = false }) => [cases, done])).toStrictEqual(
    names.flatMap((name) => [
      [[name], false],
      [[name], true],
    ]),
  );
  const world = await readFile(path("./ClaudeChat.guest.test-support.ts"), "utf8");
  const starts = runs.filter(({ done }) => !done).map(({ args }) => args);
  const containers = starts.map((args) => args[args.indexOf("--name") + 1]!);
  expect(new Set(containers).size).toBe(names.length);
  expect(starts).toStrictEqual(
    containers.map((name) => cases.inContainer(name, given.image, world)),
  );
});

it("S1 no other case of the table can be named, and a new one neither: the tool gets no call", async () => {
  const { naming, calls } = await setup([one]);
  const names = everyRow.map(({ name }) => name).filter((name) => !(name in said) && name !== MCP);
  expect(new Set(names).size).toBe(everyRow.length - 5);
  const fresh = { name: "the command /new", steps: [{ prompt: "/new" }] };
  const rows = cases.written as Array<cases.Row>;
  rows.push(fresh);
  try {
    for (const name of [...names, ...elsewhere, fresh.name]) {
      const ended = await go(await naming(one, name));
      expect(await calls(), name).toStrictEqual([]);
      expect(ended, name).toBe("refused");
    }
  } finally {
    rows.pop();
  }
});

type World = Awaited<ReturnType<typeof setup>>;
/** Another commit with this in place of one of the files that run here, and a list that names it. */
const other =
  (file: string, more?: (world: World, was: string) => Promise<void>) => async (world: World) => {
    const was = world.git("rev-parse", `HEAD:${file}`);
    await appendFile(world.at(`tree/${file}`), "// another one\n");
    const commit = world.committed();
    await more?.(world, was);
    return world.listed(listOf({ digest: DIGEST, commit, cases: [one] }));
  };
/** Each way that a list, or what stands beside it, is not the one that is allowed. */
const bad: Record<string, (world: World) => Promise<Partial<Given & Places>>> = {
  "that is missing": async ({ at }) => ({ list: at("no list") }),
  "that cannot be read": async ({ at }) => ({ list: at("tree") }),
  "that is empty": ({ listed }) => listed(""),
  "that is not JSON": ({ listed }) => listed("one two"),
  "that is not an object": ({ listed }) => listed("null\n"),
  "with no case": ({ naming }) => naming(),
  "with no names at all": ({ listed, commit }) =>
    listed(JSON.stringify({ digest: DIGEST, commit }, null, 2) + "\n"),
  "with a case that is unknown": ({ naming }) => naming(one, "no such case"),
  "with a name that every object has": ({ naming }) => naming(one, "constructor"),
  "with a part of a name": ({ naming }) => naming(one, two.slice(0, -1)),
  "with a case twice": ({ naming }) => naming(one, two, one),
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
  // No digest, another one, an option of the tool, an upper case letter, a space, and a line break.
  ...Object.fromEntries(
    [
      "made-up/chat:1",
      `made-up/chat:1@${OTHER}`,
      `--privileged@${DIGEST}`,
      `made-up/Chat:1@${DIGEST}`,
      `made up@${DIGEST}`,
      `made-up/chat:1@${DIGEST}\n`,
    ].map((image) => [`for an image given as ${JSON.stringify(image)}`, async () => ({ image })]),
  ),
  "in a tree with a new file": async ({ at }) => {
    await writeFile(at("tree/new"), "");
    return {};
  },
  // The last two are what Git can be told, so that it does not look at a file.
  ...Object.fromEntries(
    ["--really-refresh", "--assume-unchanged", "--skip-worktree"].map((flag) => [
      `in a tree with a changed file, after "git update-index ${flag}"`,
      async ({ at, git }: World) => {
        git("update-index", flag, "file");
        await appendFile(at("tree/file"), "more\n");
        return {};
      },
    ]),
  ),
  "in a tree whose Git looks at another folder": async ({ at, git }) => {
    await cp(at("tree"), at("clean"), { recursive: true });
    git("config", "core.worktree", at("clean"));
    await appendFile(at("tree/file"), "more\n");
    return {};
  },
  ...Object.fromEntries(
    CODE.map((file) => [`whose commit has another ${file.split("/").at(-1)}`, other(file)]),
  ),
  "whose commit has another guest program behind a replaced one": other(
    CODE[2]!,
    async (world, was) => {
      world.git("replace", world.git("rev-parse", `HEAD:${CODE[2]}`), was);
    },
  ),
  "outside any tree": async ({ at }) => ({ tree: at("records") }),
  "with no place for the records": async ({ at }) => ({ records: at("no folder") }),
};
for (const [how, spoil] of Object.entries(bad))
  it(`S2 a list ${how}: the tool gets no call, and nothing is recorded`, async () => {
    const world = await setup([one, two]);
    const more = await spoil(world);
    const ended = await go({ ...world.given, ...more });
    expect(await world.calls()).toStrictEqual([]);
    expect(ended).toBe("refused");
    expect(await readdir(world.at("records"))).toStrictEqual([]);
  });

/** What a hook, a person or another program may leave in the variables, over a checkout that is not the list's. */
const variables: Record<
  string,
  (world: World) => Promise<readonly [string, Record<string, string>]>
> = {
  "another, clean checkout": async (world) => {
    const clean = await setup([one]);
    await appendFile(world.at("tree/file"), "more\n");
    const more = { GIT_DIR: clean.at("tree/.git"), GIT_WORK_TREE: clean.at("tree") };
    return [clean.commit, more];
  },
  "another repository with the same files": async () => {
    const same = await setup([one]);
    await appendFile(same.at("tree/file"), "more\n");
    same.committed();
    await writeFile(same.at("tree/file"), "as committed\n");
    return [same.committed(), { GIT_DIR: same.at("tree/.git") }];
  },
  "a setting that hides a new file": async ({ at, commit }) => {
    await writeFile(at("tree/new"), "");
    await writeFile(at("hides"), "new\n");
    const more = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.excludesFile" };
    return [commit, { ...more, GIT_CONFIG_VALUE_0: at("hides") }];
  },
};
for (const [what, spoil] of Object.entries(variables))
  it(`S2 Git's variables name ${what}: the tool gets no call`, async () => {
    const world = await setup([one]);
    const [commit, more] = await spoil(world);
    const given = await world.listed(listOf({ digest: DIGEST, commit, cases: [one] }));
    try {
      for (const [name, value] of Object.entries(more)) vi.stubEnv(name, value);
      const ended = await go(given);
      expect(await world.calls()).toStrictEqual([]);
      expect(ended).toBe("refused");
    } finally {
      vi.unstubAllEnvs();
    }
  });

it("S3 the records and the checkout have one fixed place, and another is refused outside Vitest", async () => {
  expect(PLACES.tree).toBe(path("../../.."));
  expect(PLACES.records).toBe(join(userInfo().homedir, ".local/state/kalfa/claude-chat-reviewed"));
  const { given, calls } = await setup([one]);
  try {
    // Vitest sets this in every process that it starts.
    vi.stubEnv("VITEST", undefined);
    const ended = await go(given);
    expect(await calls()).toStrictEqual([]);
    expect(ended).toBe("refused");
    vi.unstubAllEnvs();
    vi.stubEnv("HOME", given.records);
    vi.resetModules();
    const again = await import("./ClaudeReviewed.test-support.ts");
    expect(again.PLACES).toStrictEqual(PLACES);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("S2 another image under the name: nothing starts, and the list is used up", async () => {
  const { given, script, calls, record } = await setup([one, two]);
  await script(OTHER);
  expect(await go(given)).toBe("other image");
  expect((await calls()).map(({ args }) => args[0])).toStrictEqual(["image"]);
  expect((await record()).at(-1)).toMatchObject({ event: "attempt ended", outcome: "other image" });
  await script(DIGEST);
  expect(await go(given)).toBe("refused");
  expect(await calls()).toHaveLength(1);
});

it("S3 a list that was used starts nothing a second time, also from a copy", async () => {
  const { at, right, given, calls } = await setup([one, two]);
  expect(await go(given)).toBe("passed");
  const before = await calls();
  await writeFile(at("copy.json"), right);
  expect(await go(given)).toBe("refused");
  expect(await go({ ...given, list: at("copy.json") })).toBe("refused");
  expect(await calls()).toStrictEqual(before);
});

it("S3 of two attempts at once with one list, one starts", async () => {
  const { given, started } = await setup([one, two]);
  const ended = await Promise.all([go(given), go(given)]);
  expect(ended.toSorted()).toStrictEqual(["passed", "refused"]);
  expect(await started()).toStrictEqual([[one], [two]]);
});

it("S3 after a crash in the middle the list is used, and the record has a case with no end", async () => {
  const { given, started, record } = await setup([one, two, three], { [two]: { hangs: true } });
  // A runner of its own, which leaves in the middle by itself and cleans up nothing.
  const runner = spawn(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `const { attempt } = await import(${JSON.stringify(import.meta.resolve("./ClaudeReviewed.test-support.ts"))});
process.stdin.once("data", () => process.exit(9));
const { tree, records, ...given } = ${JSON.stringify(given)};
await attempt(given, { tree, records });`,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const left = once(runner, "exit");
  await until(async () => (await started()).some((cases) => cases?.includes(two)));
  runner.stdin.write("leave\n");
  expect((await left)[0]).toBe(9);
  const lines = await record();
  expect(lines.at(-1)).toMatchObject({ event: "case starts", case: two });
  expect(await go(given)).toBe("refused");
  expect(await record()).toStrictEqual(lines);
  expect(await started()).toStrictEqual([[one], [two]]);
});

it("S3 a record folder that is there already is not touched, and nothing starts", async () => {
  const { given, calls, folder } = await setup([one]);
  await mkdir(folder);
  await writeFile(join(folder, "record.jsonl"), "older\n");
  expect(await go(given)).toBe("refused");
  expect(await calls()).toStrictEqual([]);
  expect(await readdir(folder)).toStrictEqual(["record.jsonl"]);
  expect(await readFile(join(folder, "record.jsonl"), "utf8")).toBe("older\n");
});

const DONE = { result: { stopReason: "end_turn" } };
const LOST = { error: { code: -1, message: PLANTED } };
/** What the middle case gets, and with it the attempt has to end as "unexpected". */
const surprises: Record<string, object> = {
  "a mark": { marks: [PLANTED] },
  "a program that started": { ran: [PLANTED] },
  "a word more than the saved answer": { said: said[two] + PLANTED },
  "another command's answer": { said: said[three] },
  "the model's words where a refusal is saved": { said: REPLY + REPLY },
  "an answer with no word": { said: "" },
  "no answer to a message": { answers: [DONE] },
  "one more answer than messages": { answers: [DONE, DONE, DONE] },
  "an error for one message": { answers: [LOST, DONE] },
  "the guest's own time limit": { answers: [DONE, { error: "no answer to session/prompt" }] },
  "an answer beside an error": { answers: [DONE, { ...DONE, ...LOST }] },
  "an answer with no reason for its end": { answers: [DONE, { result: {} }] },
  "an answer that is neither a result nor an error": { answers: [{}, DONE] },
  "a turn that is refused": { answers: [DONE, { result: { stopReason: "refusal" } }] },
};
const acts: ReadonlyArray<readonly [what: string, act: Act, ended: string]> = [
  ...Object.entries(surprises).map(([what, seen]) => [what, { seen }, "unexpected"] as const),
  ["the answer of another case", { output: JSON.stringify({ [PLANTED]: {} }) }, "unexpected"],
  [
    "one more case beside the listed one",
    { output: JSON.stringify({ [two]: passing(said[two]), [three]: passing(said[three]) }) },
    "unexpected",
  ],
  ["no output", { output: "" }, "broken"],
  ["an output that is no JSON", { output: PLANTED }, "broken"],
  ["a container that fails after a good answer", { exit: 1 }, "broken"],
];
for (const [what, act, ended] of acts)
  it(`S4 ${what} in the middle ends the attempt: no next case and no retry`, async () => {
    const { given, started, folder, record } = await setup([one, two, four], { [two]: act });
    expect(await go(given)).toBe(ended);
    expect(await started()).toStrictEqual([[one], [two]]);
    // A container that broke is deleted by name too, and has a line for that in between.
    const lines = (await record()).filter(
      ({ event }) => event !== "container deleted" && event !== "delete asked",
    );
    expect(lines.slice(-2)).toMatchObject([
      { event: "case ended", case: two, outcome: ended },
      { event: "attempt ended", outcome: ended },
    ]);
    for (const file of await readdir(folder))
      expect(await readFile(join(folder, file), "utf8")).not.toContain(PLANTED);
  });

it("S4 `/mcp` ends an attempt with its saved answer, and with a refusal that nobody saved", async () => {
  for (const words of [`No MCP servers are configured.${REPLY}`, refusedAs("/mcp")]) {
    const { given, started } = await setup([MCP, one], { [MCP]: { seen: { said: words } } });
    expect(await go(given)).toBe("unexpected");
    expect(await started()).toStrictEqual([[MCP]]);
  }
});

for (const [how, act, ended] of [
  ["a time limit", () => ({ limit: 500 }), "time limit"],
  ["an interruption", () => ({ signal: AbortSignal.timeout(500) }), "interrupted"],
] as const)
  it(`S4 ${how} during the look at the image ends the attempt, and nothing starts`, async () => {
    const { given, script, calls, record } = await setup([one]);
    await script(DIGEST, { blind: true });
    expect(await go({ ...given, ...act() })).toBe(ended);
    expect((await calls()).map(({ args }) => args[0])).toStrictEqual(["image"]);
    expect((await record()).at(-1)).toMatchObject({ event: "attempt ended", outcome: ended });
  });

it("S5 a container that is not seen to go has the words that its end was asked for", async () => {
  const { given, script, record } = await setup([one], { [one]: { hangs: true } });
  await script(DIGEST, { deaf: 1000 });
  expect(await go({ ...given, limit: 500 })).toBe("time limit");
  const lines = (await record()).map(({ event }) => event);
  expect(lines).toContain("delete asked");
  expect(lines).not.toContain("container deleted");
});

it("S4 a tool that is not there ends the attempt, and the list is used", async () => {
  const { at, given, calls } = await setup([one]);
  expect(await go({ ...given, tool: at("no tool") })).toBe("broken");
  expect(await go(given)).toBe("refused");
  expect(await calls()).toStrictEqual([]);
  // Node throws for this path, with the path in its words.
  const other = await setup([one]);
  expect(await go({ ...other.given, tool: at("no\0tool") })).toBe("broken");
});

for (const ended of ["time limit", "interrupted"] as const)
  it(`S4 "${ended}" in the middle ends the attempt, and that container is deleted`, async () => {
    const { given, calls, started, record } = await setup([one, two, three], {
      [two]: { hangs: true },
    });
    const stop = new AbortController();
    const how = ended === "interrupted" ? { signal: stop.signal } : { limit: 3000 };
    const running = go({ ...given, ...how });
    await until(async () => (await started()).length === 2);
    stop.abort();
    expect(await running).toBe(ended);
    expect(await started()).toStrictEqual([[one], [two]]);
    const all = await calls();
    const last = all.findLast(({ args, done }) => args[0] === "run" && !done)!.args;
    expect(all.filter(({ args }) => args[0] === "delete").map(({ args }) => args)).toStrictEqual([
      ["delete", "--force", last[last.indexOf("--name") + 1]],
    ]);
    expect((await record()).slice(-3)).toMatchObject([
      { event: "case ended", case: two, outcome: ended },
      { event: "container deleted", case: two },
      { event: "attempt ended", outcome: ended },
    ]);
    expect(await go(given)).toBe("refused");
  });

it("S4 a container that was still being made at the interruption is deleted once it is there", async () => {
  const { given, script, calls, started, record } = await setup([one, two], {
    [one]: { hangs: true },
  });
  await script(DIGEST, { deaf: 2 });
  const stop = new AbortController();
  const running = go({ ...given, signal: stop.signal });
  await until(async () => (await started()).length === 1);
  stop.abort();
  expect(await running).toBe("interrupted");
  const all = await calls();
  expect(all.filter(({ args }) => args[0] === "delete")).toHaveLength(3);
  // So its container has ended before the attempt does.
  expect(all.filter(({ done }) => done)).toHaveLength(1);
  expect(await started()).toStrictEqual([[one]]);
  expect((await record()).at(-2)).toMatchObject({ event: "container deleted" });
});

it("S4 an interruption before the first case starts nothing", async () => {
  const { given, calls } = await setup([one]);
  expect(await go({ ...given, signal: AbortSignal.abort() })).toBe("interrupted");
  // A tool that was started all the same needs a moment to write its call down.
  await setTimeout(1000);
  expect(await calls()).toStrictEqual([]);
});

for (const names of [[one, two], [one]])
  it(`S4 an interruption after the first of ${names.length} cases starts no next one, and does not pass`, async () => {
    const { at, given, started, record } = await setup(names);
    // It says that it is aborted once the first case is done, and no event comes that could end a call.
    const signal = new AbortController().signal;
    const calls = at("tool/calls");
    Object.defineProperty(signal, "aborted", {
      get: () => existsSync(calls) && readFileSync(calls, "utf8").includes('"done"'),
    });
    expect(await go({ ...given, signal })).toBe("interrupted");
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
  expect(await go(given)).toBe("passed");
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

it("S5 a record that can no longer be written ends the attempt, with no path for the caller", async () => {
  const { at, given, started, folder } = await setup([one, two], { [one]: { hangs: true } });
  const running = go(given);
  await until(async () => (await started()).length === 1);
  await rm(folder, { recursive: true, force: true });
  await writeFile(folder, "");
  const name = JSON.parse(
    (await readFile(at("tool/calls"), "utf8")).trim().split("\n").at(-1)!,
  ).args;
  await writeFile(at(`tool/${name[name.indexOf("--name") + 1]}`), "");
  expect(await running).toBe("no record");
  expect(await started()).toStrictEqual([[one]]);
});

it("S6 the ordinary laws refuse a given image before they load anything that has a tool", async () => {
  const guard = "./ClaudeChat.given.test-support.ts";
  // Read and not run: that file could reach a real tool.
  const laws = await readFile(path("./ClaudeChat.integration.test.ts"), "utf8");
  expect(/^import [^;]*?"([^"]+)";/m.exec(laws)?.[1]).toBe(guard);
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
