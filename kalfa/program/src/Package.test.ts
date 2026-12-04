// P1, P2 and P3: what the package's own files say. P1 reads the manifest at head, P2 the source and the root entry point, P3 the workspace file. They
// run in memory on every pull request. The core stands alone in this slice (decision 0047): it names no other package of this repository, its one
// dependency is the engine under it, held at the catalog's version, and each patch of the engine names its upstream issue (decision 0046). The words P2 looks for are written in pieces, so this file does not hold them whole.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";
import * as Program from "./index.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 0098 and 0047).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optionalKey(Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean }))),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: pin `@demlik/tea` to `0.31.0`; add `@kalfa/ledger` to the dependencies; drop the `./memory` export; drop the `./test` export; make the
// package public; make `vitest` a required peer; make `effect` optional.
it("P1 scenario: the manifest is a private package with the engine as its one dependency, effect its one required peer and the two test packages its optional peers, every version from the catalog, no package of this repository in any list, and the root, test, memory and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const lists = [
    found.dependencies ?? {},
    devOnly(found.devDependencies),
    found.peerDependencies,
    found.optionalDependencies ?? {},
  ];

  expect(found.name).toBe(part("@kal", "fa/program"));
  expect(found.private, "private").toBe(true);
  expect(Object.keys(found.dependencies ?? {}), "the engine is the one dependency").toEqual([part("@dem", "lik/tea")]);
  expect(Object.keys(found.peerDependencies).toSorted(), "effect and the two test packages are the peers").toEqual([
    part("@eff", "ect/vitest"),
    "effect",
    "vitest",
  ]);
  expect(found.peerDependenciesMeta, "the test packages are optional, and effect is not").toEqual({
    [part("@eff", "ect/vitest")]: { optional: true },
    vitest: { optional: true },
  });

  for (const list of lists) {
    for (const [name, version] of Object.entries(list)) {
      expect(version, `${name} takes its version from the catalog`).toBe("catalog:");
    }
  }

  expect(
    lists.flatMap((list) =>
      Object.keys(list).filter((name) =>
        [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope)),
      ),
    ),
    "no other package of this repository, in any list",
  ).toEqual([]);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./test": "./src/ProgramTest.ts",
    "./memory": "./src/SupervisorMemory.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

/** The package's source files that are public: beside the root, not tests, not test support, not the files under `internal/`. */
const publicSources = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src"), { encoding: "utf8", withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => entry.name)
    .filter((file) => !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"));

const ENGINE_WORDS = [
  part("Mach", "ine"),
  part("C", "md"),
  part("M", "sg"),
  part("dis", "patch"),
  part("t", "ea"),
  part("run", "ner"),
  part("Logged", "Store"),
  part("eventSourced", "Store"),
  part("memory", "Journal"),
];

// P2. Plant: drop the `init` export from Program; drop the `Step` export from Program; export `isDelivery` from Program; export the machine
// factory from the root; name `Cmd` in a doc comment of `Program.ts`; name `LoggedStore` in `ProgramTest.ts`; export a name beside the five
// from the root; leave `Journal` or `Supervisor` out of the root; add a `reset` to `State`'s exports; name `dispatch` in `Supervisor.ts`;
// export `toLayer` from Tool; name `Cmd` in `Tool.ts`; export `Process` from the root under another name.
it("P2 scenario: the package shows none of the engine under it: the root exports exactly Program, State, Journal, Supervisor, Tool and Process, each with exactly its names, and the public source files hold none of the engine's words", () => {
  // scenario: the package's source at head; no generated input says what a file says.
  const files = publicSources();
  const words = new RegExp(`\\b(${ENGINE_WORDS.join("|")})s?\\b`, "i");

  expect(files, "the public files the plan names").toEqual(
    expect.arrayContaining([
      "index.ts",
      "Program.ts",
      "State.ts",
      "Journal.ts",
      "Step.ts",
      "ProgramTest.ts",
      "Supervisor.ts",
      "SupervisorMemory.ts",
      "Tool.ts",
      "Process.ts",
    ]),
  );

  for (const file of files) {
    const text = readFileSync(join(root, "src", file), "utf8");

    expect(text.match(words)?.[0], `${file} names none of the engine's words`).toBeUndefined();
  }

  expect(Object.keys(Program).toSorted(), "the root exports its six names and no other").toEqual([
    "Journal",
    "Process",
    "Program",
    "State",
    "Supervisor",
    "Tool",
  ]);
  expect(
    Object.keys(Program.Program).toSorted(),
    "Program has init, make, inputs, outputs and supervise, and a step's delivery: DeliveryId, Metadata, Step and deliver",
  ).toEqual(["DeliveryId", "Metadata", "Step", "deliver", "init", "inputs", "make", "outputs", "supervise"]);
  expect(Object.keys(Program.State).toSorted(), "State has make").toEqual(["make"]);
  expect(Object.keys(Program.Tool).toSorted(), "Tool has Key and make").toEqual(["Key", "make"]);
  expect(Object.keys(Program.Journal), "Journal has its memory layer and the service's own members").toContain(
    "layerMemory",
  );
  expect(Object.keys(Program.Supervisor), "Supervisor carries its record schemas").toEqual(
    expect.arrayContaining(["Defect", "Entry", "Restart", "Stop"]),
  );
  expect(Object.keys(Program.Process), "Process carries its schemas, its in-step calls and its memory layer").toEqual(
    expect.arrayContaining([
      "Name",
      "NotChild",
      "Pid",
      "Place",
      "StartAnswer",
      "Where",
      "layerMemory",
      "startChild",
      "terminateChild",
      "whereis",
    ]),
  );
});

// P5. Plant: move `layerMemory` from `Process` to `./memory`, and the root line is red.
it.effect(
  "P5 scenario: a program that starts a child needs only the root entry point: with the root's `Journal.layerMemory` and `Process.layerMemory`, a start of a program made from the root answers `started`",
  () =>
    // scenario: the root entry point at head; no generated input says what a file exports.
    Effect.gen(function* () {
      const child = Program.Program.make("child").pipe(Program.Program.inputs(Schema.Finite, () => Effect.void));
      const answer = yield* Effect.flatMap(Program.Process, (process) =>
        process.startChild({ name: Program.Process.Name.make("child:1"), program: child }, { id: "start" }),
      ).pipe(Effect.provide(Layer.mergeAll(Program.Journal.layerMemory, Program.Process.layerMemory())));

      expect(answer._tag, "the child started").toBe("started");
    }),
);

// P4. Plant: export a memory journal layer from `SupervisorMemory.ts` too; export the record schemas from it.
it.effect(
  "P4 scenario: the memory entry point holds only the Supervisor's records: its exports are exactly SupervisorMemory, and its layer gives the Supervisor and its records and no Journal",
  () =>
    // scenario: the entry point at head; no generated input says what a file exports.
    Effect.gen(function* () {
      const memory = yield* Effect.promise(() => import("./SupervisorMemory.ts"));

      expect(Object.keys(memory), "exactly SupervisorMemory").toEqual(["SupervisorMemory"]);

      const [journal, supervisor, records] = yield* Effect.all([
        Effect.serviceOption(Program.Journal),
        Effect.serviceOption(Program.Supervisor),
        Effect.serviceOption(memory.SupervisorMemory),
      ]).pipe(Effect.provide(memory.SupervisorMemory.layer));

      expect(
        [Option.isSome(journal), Option.isSome(supervisor), Option.isSome(records)],
        "no Journal; the Supervisor and its records",
      ).toEqual([false, true, true]);
    }),
);

/** The keys under one top-level key of the workspace file, and the one value the default catalog gives a package. */
const workspace = () => {
  const lines = readFileSync(join(root, "..", "..", "pnpm-workspace.yaml"), "utf8").split("\n");
  const sections = new Map<string, Array<string>>();
  let current = "";

  for (const line of lines) {
    const top = /^([A-Za-z][\w-]*):\s*$/.exec(line);

    if (top?.[1] !== undefined) {
      current = top[1];
      sections.set(current, []);
    } else if (/^\S/.test(line)) {
      current = "";
    } else {
      sections.get(current)?.push(line);
    }
  }

  return sections;
};

// P3. Plant: drop the issue link from the comment above the engine's patch entry; put the entry first under its key, with no comment above it.
it("P3 scenario: every patch of the engine names its upstream issue: each entry for the engine in the workspace file's patched dependencies has, in the comment lines right above it, a link to a kamp-us/demlik issue", () => {
  // scenario: the workspace file at head; no generated input says what a file says.
  const lines = workspace().get("patchedDependencies") ?? [];
  const tea = part("@dem", "lik/tea");
  const entries = lines.flatMap((line, index) => {
    const key = /^\s+'?([^':\s]+)'?:/.exec(line)?.[1];

    return key === undefined ? [] : [{ key, index }];
  });

  expect(entries.length, "the patched dependencies are read").toBeGreaterThan(0);

  const engine = entries.filter((entry) => entry.key.startsWith(`${tea}@`));

  expect(engine.length, "the engine has a patch").toBeGreaterThan(0);

  for (const entry of engine) {
    const above: Array<string> = [];

    for (let index = entry.index - 1; index >= 0 && /^\s+#/.test(lines[index] ?? ""); index -= 1) {
      above.unshift(lines[index] ?? "");
    }

    expect(
      /(https:\/\/github\.com\/kamp-us\/demlik\/issues\/\d+|\bdemlik#\d+)/.test(above.join("\n")),
      `${entry.key}: the comment above it links a kamp-us/demlik issue`,
    ).toBe(true);
  }
});
