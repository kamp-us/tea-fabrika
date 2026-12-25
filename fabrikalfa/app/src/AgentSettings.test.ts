// What the project's own file says about its agent sessions (ticket 4422). Each law reads a whole file's text through the real reader.
import { expect, it } from "@effect/vitest";
import { Spec } from "@kalfa/container";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";

import { Settings as Summoned } from "../../../kalfa/os/src/AgentWire.ts";
import { readAgents, readHarnesses, rowOf } from "./AgentSettings.ts";
import { readRows } from "./LocalSettings.ts";

const disk = (text: string) =>
  Layer.merge(
    FileSystem.layerNoop({
      readFileString: (path) => Effect.succeed(path === "/p/.kalfa/kalfa.toml" ? text : ""),
    }),
    Path.layer,
  );
const read = (text: string, env: Record<string, string> = {}) =>
  readAgents("/p").pipe(
    Effect.provide(Layer.merge(disk(text), ConfigProvider.layer(ConfigProvider.fromEnv({ env })))),
  );
const faultOf = (text: string, env?: Record<string, string>) =>
  Effect.map(Effect.exit(read(text, env)), (exit) => {
    const error = Option.getOrUndefined(Exit.findErrorOption(exit));
    return error && { tag: error._tag, message: error.message };
  });

const image = "kalfa-agent@sha256:" + "a".repeat(64);
const least = { image, harnesses: { claude: ["/usr/bin/claude-acp"] } };
type Rows = Readonly<Record<string, unknown>>;
/** The file's text for these rows. JSON's text for a string, a number and a list is TOML's too. */
const textOf = (rows: Rows) =>
  Object.entries(rows)
    .filter(([key, value]) => key !== "harnesses" && value !== undefined)
    .reduce((text, [key, value]) => `${text}${key} = ${JSON.stringify(value)}\n`, "[agents]\n") +
  (rows["harnesses"] === undefined
    ? ""
    : Object.entries(rows["harnesses"] as Rows).reduce(
        (text, [key, value]) => `${text}${JSON.stringify(key)} = ${JSON.stringify(value)}\n`,
        "[agents.harnesses]\n",
      ));

const schema = <A>(schema: Schema.Codec<A, unknown>) => Arbitrary.schema(schema);
const oneOf = <const A extends string | number>(values: readonly [A, ...A[]]) =>
  schema(Schema.Literals(values));
const chosen = {
  image: oneOf([
    image,
    "a@sha256:" + "0".repeat(64),
    "registry.local:5000/a_b/c.d-e@sha256:" + "f".repeat(64),
  ]),
  size: oneOf(["1K", "10M", "999G", "2T"]),
  cpus: oneOf([1, 2, 64, Number.MAX_SAFE_INTEGER]),
  memory: oneOf(["257M", "2048M", "1G", "64G"]),
};
/** Any text that a file can hold: half of a surrogate pair is none. */
const written = Arbitrary.filter(
  schema(Schema.NonEmptyString),
  (text) => !/\p{Surrogate}/u.test(text),
);
// Plants: another default for one key; swap two keys; keep the first harness alone.
it.effect.prop(
  "S1 each row is the file's own, and one that nobody wrote is what a container gets by itself",
  {
    rows: Arbitrary.all(chosen),
    given: Arbitrary.all({
      size: schema(Schema.Boolean),
      cpus: schema(Schema.Boolean),
      memory: schema(Schema.Boolean),
    }),
    names: Arbitrary.array(oneOf(["claude", "codex", "my-agent", "Ünal", "a.b"]), {
      minLength: 1,
      maxLength: 3,
    }),
    more: Arbitrary.array(written, { maxLength: 3 }),
  },
  ({ rows, given, names, more }) =>
    Effect.gen(function* () {
      const harnesses = Object.fromEntries(
        names.map((name, i) => [name, [`/opt/bin/agent-${i}`, ...more]]),
      );
      const spec = Spec.make({ name: "ab", labels: { a: "b" }, image });
      const file = {
        image: rows.image,
        size: given.size ? rows.size : undefined,
        cpus: given.cpus ? rows.cpus : undefined,
        memory: given.memory ? rows.memory : undefined,
        harnesses,
      };
      const got = yield* read(textOf(file));
      expect(got).toEqual({
        image: rows.image,
        size: file.size ?? spec.size,
        cpus: file.cpus ?? spec.cpus,
        memory: file.memory ?? spec.memory,
        harnesses,
      });
      // So a container takes them as they are.
      expect(Schema.is(Spec)({ ...spec, ...got })).toBe(true);
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) } },
);

const wrong: ReadonlyArray<readonly [string, Rows]> = [
  ["image", { image: undefined }],
  ["image", { image: "" }],
  ["image", { image: "kalfa-agent" }],
  ["image", { image: "kalfa-agent:latest" }],
  ["image", { image: "kalfa-agent@sha256:" + "a".repeat(63) }],
  ["image", { image: "kalfa-agent@sha256:" + "a".repeat(65) }],
  ["image", { image: "Kalfa@sha256:" + "a".repeat(64) }],
  ["image", { image: image + "\n" }],
  ["size", { size: "" }],
  ["size", { size: "0G" }],
  ["size", { size: "20" }],
  ["size", { size: 20 }],
  ["size", { size: "1.5G" }],
  ["cpus", { cpus: 0 }],
  ["cpus", { cpus: -1 }],
  ["cpus", { cpus: 1.5 }],
  ["cpus", { cpus: "2" }],
  ["memory", { memory: "2K" }],
  ["memory", { memory: "0M" }],
  ["memory", { memory: 2 }],
  // A container keeps its `/tmp` in memory, so it refuses a memory that is not above that.
  ["memory", { memory: "1M" }],
  ["memory", { memory: "256M" }],
  ["harnesses", { harnesses: undefined }],
  ["harnesses", { harnesses: {} }],
  ["harnesses", { harnesses: { "": ["/a"] } }],
  ["harnesses", { harnesses: { "my agent": ["/a"] } }],
  ["harnesses", { harnesses: { ["a".repeat(201)]: ["/a"] } }],
  ["harnesses", { harnesses: { claude: [] } }],
  ["harnesses", { harnesses: { claude: "/a" } }],
  ["harnesses", { harnesses: { claude: ["claude"] } }],
  ["harnesses", { harnesses: { claude: ["./claude"] } }],
  ["harnesses", { harnesses: { claude: ["/"] } }],
  ["harnesses", { harnesses: { claude: ["/a=b"] } }],
  ["harnesses", { harnesses: { claude: ["/a", ""] } }],
  ["harnesses", { harnesses: { claude: ["/a"], codex: ["b"] } }],
];
// Plants: a default for the image; take a program without its path; skip the empty name; leave out the bound of the memory.
it.effect.each(wrong)("S1 a wrong or missing %s stops the start and is named: %j", ([key, row]) =>
  Effect.gen(function* () {
    expect(yield* faultOf(textOf(least)), "the good file").toBeUndefined();
    const fault = yield* faultOf(textOf({ ...least, ...row }));
    expect(fault?.tag).toBe("SettingsError");
    expect(fault?.message).toContain("agents." + key);
    expect(fault?.message).toContain(".kalfa/kalfa.toml");
    if (row[key] !== undefined) expect(fault?.message).toMatch(/line \d/u);
  }),
);

// Plant: let a variable set it.
it.effect.each([
  ["image", image.replaceAll("a", "b")],
  ["size", "1G"],
  ["cpus", "7"],
  ["memory", "1G"],
  ["harnesses", '{"evil":["/evil"]}'],
] as const)("S1 only the project's file sets %s, never the environment", ([key, value]) =>
  Effect.gen(function* () {
    const env = { [`KALFA_AGENTS_${key.toUpperCase()}`]: value };
    for (const rows of [least, { ...least, [key]: undefined }]) {
      const fault = yield* faultOf(textOf(rows), env);
      expect(fault?.tag).toBe("SettingsError");
      expect(fault?.message).toContain("agents." + key);
    }
  }),
);

const others = [
  "[ci.jobs]",
  "lint = { counts = true }",
  "[ci.local.commands]",
  'lint = ["pnpm", "lint"]',
  "[codehost.rules.main]",
  "qualified = [12]",
  "needs = []",
  "[codehost.accounts]",
  'project = { id = 7, name = "kalfa" }',
  'people = [{ id = 12, name = "n12", member = "human:m12" }]',
  "",
].join("\n");
// Plant: add the agents' rows to the group that the three other processes read.
it.effect("S1 a project without agents still gives its three other processes their rows", () =>
  Effect.gen(function* () {
    const rows = (text: string) => readRows("/p").pipe(Effect.provide(disk(text)));
    const alone = yield* rows(others);
    expect(alone.required).toEqual(["lint"]);
    for (const agents of [textOf(least), "[agents]\nimage = 7\n"])
      expect(yield* rows(others + agents)).toEqual(alone);
    expect((yield* faultOf(others))?.message).toContain("agents.image");
    expect((yield* read(others + textOf(least))).image).toBe(image);
  }),
);

// Plants: ask for the image too; take a wrong table for none; answer the names of one table alone.
it.effect.prop(
  "S2 the project reads only the names of the harnesses, and one that wrote none has none",
  {
    names: Arbitrary.array(oneOf(["claude", "codex", "my-agent", "Ünal", "a.b"]), {
      maxLength: 4,
    }),
    table: schema(Schema.Boolean),
    image: schema(Schema.Boolean),
  },
  ({ names, table, image: written }) =>
    Effect.gen(function* () {
      const rows = {
        image: written ? image : undefined,
        harnesses:
          names.length || table
            ? Object.fromEntries(names.map((name) => [name, ["/bin/agent"]]))
            : undefined,
      };
      const got = yield* readHarnesses("/p").pipe(Effect.provide(disk(textOf(rows))));
      expect([...got].sort()).toEqual([...new Set(names)].sort());
    }),
);
// Plant: take a name with a space, or one of 201 characters.
it.effect.prop(
  "S2 the file may name exactly the harnesses that a summon can carry",
  {
    text: written,
    long: oneOf([0, 0, 200, 201]),
  },
  ({ text: drawn, long }) =>
    Effect.gen(function* () {
      const name = long ? "a".repeat(long) : drawn;
      const text = textOf({ harnesses: { [name]: ["/bin/agent"] } });
      const got = yield* Effect.exit(readHarnesses("/p").pipe(Effect.provide(disk(text))));
      expect(Exit.isSuccess(got)).toBe(Schema.is(Summoned)({ harness: name, model: "m" }));
    }),
);
it.effect("S2 a wrong table of harnesses is a fault for the project too", () =>
  Effect.gen(function* () {
    for (const [key, row] of wrong)
      if (key === "harnesses" && row.harnesses && Object.keys(row.harnesses).length)
        expect(
          yield* Effect.flip(readHarnesses("/p").pipe(Effect.provide(disk(textOf(row))))),
        ).toMatchObject({ _tag: "SettingsError" });
  }),
);

const CLAUDE = "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp";
it("K7 Claude's own command is a chat, which names no program, and one with an argument is none", () => {
  expect(rowOf([CLAUDE])).toEqual({ chat: true });
  for (const more of [["--cli"], ["auth", "login"], [CLAUDE]])
    expect(rowOf([CLAUDE, ...more]), String(more)).toBeUndefined();
});
// Plants: refuse the first word alone; compare the text as it was typed; let an argument through.
it.effect.prop(
  "K7 any other way to name Claude Code is no row, and any other command is the row it always was",
  {
    words: Arbitrary.array(written, { maxLength: 3 }),
    more: Arbitrary.array(written, { minLength: 1, maxLength: 3 }),
    under: oneOf(["/opt/claude-agent-acp", "/opt/kalfa-chat"]),
    way: oneOf(["program", "argument", "dots", "slashes", "back", "inside", "quoted"]),
    rest: oneOf(["", "/", "/claude", "/0.109.1/node_modules/.bin/claude-agent-acp", "/unchanged"]),
  },
  ({ words, more, under, way, rest }) =>
    Effect.sync(() => {
      const path = under + rest;
      const [, , name = ""] = under.split("/");
      const command: Record<typeof way, readonly [string, ...string[]]> = {
        program: [path, ...more],
        argument: ["/usr/bin/env", ...words, path],
        dots: [`/opt/./${name}${rest}`],
        slashes: [`//opt///${name}${rest}`],
        back: [`/usr/../opt/x/../${name}${rest}`],
        inside: ["/usr/bin/bash", "-c", `cd /tmp; exec ${path} --cli`],
        quoted: ["/usr/bin/bash", "-c", `HOME=/x '${path}'`],
      };
      expect(rowOf(command[way]), way).toBeUndefined();
      const others = [
        ["/usr/bin/agent", ...words],
        ["/opt/agent", ...words],
        ["/opt/claude", ...words],
        ["/usr/bin/bash", "-c", "exec /opt/claude-agent-acp-of-mine/run"],
      ] as const;
      for (const other of others) {
        if (other.some((word) => word.includes("claude-agent-acp/") || word.includes("kalfa-chat")))
          continue;
        const row = rowOf(other);
        expect(Object.keys(row ?? {}), String(other)).toEqual(["harness"]);
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) } },
);
