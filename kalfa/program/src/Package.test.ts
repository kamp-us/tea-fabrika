// P1 to P5, K13 and L15: what the package's own files say. P1 reads the manifest at head, P2 the source and the root entry point, P3 the workspace file,
// L15 the ledger entry point's imports. They run in memory on every pull request. The core stands alone (decision 0047): it names no other package
// of this repository. Its dependencies are the engine under it, held at the catalog's version, and the Ledger, which only the ledger entry point
// imports; each patch of the engine names its upstream issue (decision 0046). The words P2 looks for are written in pieces, so this file does not
// hold them whole.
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
  scripts: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// The one package of this repository the package depends on: the Ledger, which the ledger entry point imports.
const LEDGER = part("@kal", "fa/ledger");

// P1. Plant: pin `@demlik/tea` to `0.31.0`; add `@kalfa/identity` to the dependencies; drop the `./ledger` export; drop the `./memory` export; drop
// the `./test` export; drop the `./view` export; make the package public; make `vitest` a required peer; make `effect` optional; point `./ledger`
// at `JournalLedger.ts`.
it("P1 scenario: the manifest is a private package with the engine and the Ledger as its dependencies, effect its one required peer and the two test packages its optional peers, every outside version from the catalog and the Ledger from the workspace, no other package of this repository in any list, and the root, test, memory, ledger, view, cloudflare and manifest exports, each to a file that exists", () => {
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
  expect(Object.keys(found.dependencies ?? {}).toSorted(), "the engine and the Ledger are the dependencies").toEqual([
    part("@dem", "lik/tea"),
    LEDGER,
  ]);
  expect(found.dependencies?.[LEDGER], "the Ledger from the workspace").toBe("workspace:*");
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
    for (const [name, version] of Object.entries(list).filter(([name]) => name !== LEDGER)) {
      expect(version, `${name} takes its version from the catalog`).toBe("catalog:");
    }
  }

  expect(
    lists.flatMap((list) =>
      Object.keys(list).filter(
        (name) =>
          name !== LEDGER && [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope)),
      ),
    ),
    "no other package of this repository, in any list",
  ).toEqual([]);
  expect(
    lists.slice(1).flatMap((list) => Object.keys(list).filter((name) => name === LEDGER)),
    "the Ledger in no other list",
  ).toEqual([]);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./test": "./src/ProgramTest.ts",
    "./memory": "./src/SupervisorMemory.ts",
    "./ledger": "./src/ledger.ts",
    "./view": "./src/view.ts",
    "./cloudflare": "./src/cloudflare/index.ts",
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
  part("Store", "ConflictError"),
];

// P2. Plant: drop the `init` export from Program; drop `link` from Process; drop the `Step` export from Program; export `isDelivery` from Program; export the machine
// factory from the root; name `Cmd` in a doc comment of `Program.ts`; name `LoggedStore` in `ProgramTest.ts`; export a name beside the five
// from the root; leave `Journal` or `Supervisor` out of the root; add a `reset` to `State`'s exports; name `dispatch` in `Supervisor.ts`; name
// `StoreConflictError` in `JournalLedger.ts`; export `toLayer` from Tool; name `Cmd` in `Tool.ts`; export `Process` from the root under another name;
// leave `send` or `Down` off `Process`.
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
      "JournalLedger.ts",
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
  expect(
    Object.keys(Program.Journal),
    "Journal has its memory layer, its TakenOver error and the service's own members",
  ).toEqual(expect.arrayContaining(["layerMemory", "TakenOver"]));
  expect(Object.keys(Program.Supervisor), "Supervisor carries its record schemas").toEqual(
    expect.arrayContaining(["Defect", "Entry", "Restart", "Stop", "TakenOver"]),
  );
  expect(Object.keys(Program.Process), "Process carries its schemas, its in-step calls and its memory layer").toEqual(
    expect.arrayContaining([
      "Down",
      "ExitReason",
      "Name",
      "NoProc",
      "NoProcess",
      "NotChild",
      "Pid",
      "Place",
      "Ref",
      "StartAnswer",
      "Where",
      "demonitor",
      "layerMemory",
      "monitor",
      "send",
      "startChild",
      "terminateChild",
      "whereis",
      "Exit",
      "ExitReason",
      "ExitSignal",
      "LinkAnswer",
      "NoProc",
      "link",
      "unlink",
      "exit",
    ]),
  );
});

// K13. Plant: add a `trapExits` static to `Process`, and it is red; export a `trap` helper from Program, and it is red.
it("K13 scenario: there is no trap flag: no name the root exports, and no member of what it exports, names a trap; listing the exit message is the trap", () => {
  // scenario: the root entry point at head; no generated input says what a file exports.
  const names = Object.entries(Program).flatMap(([name, value]) => [
    name,
    ...(typeof value === "object" || typeof value === "function" ? Object.keys(value) : []),
  ]);

  expect(names, "the root's names and their members").toEqual(expect.arrayContaining(["Process", "Exit", "link"]));
  expect(
    names.filter((name) => /trap/iu.test(name)),
    "none names a trap",
  ).toEqual([]);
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

// P6. Plant: export the timer code from `./memory`, and the other-entry line is red; move `startTimer` off `Process`, and the root line is red.
// The ledger entry's half is in JournalLedger.timers.test.ts, since this package's layer may not import the ledger.
it.effect(
  "P6 scenario: the root entry point's `Process` carries startTimer, cancelTimer and Timeout, a timer's ref is the one `Process.Ref` a monitor's is, with no TimerRef of its own, and no other entry point exports a timer: the memory and test entries name nothing with timer or timeout in it, at their top or one level down",
  () =>
    // scenario: the entry points at head; no generated input says what a file exports.
    Effect.gen(function* () {
      expect(Object.keys(Program.Process), "Process carries the timer calls and schemas").toEqual(
        expect.arrayContaining(["Ref", "Timeout", "cancelTimer", "startTimer"]),
      );
      expect(Object.keys(Program.Process), "one ref schema for monitors and timers").not.toContain("TimerRef");

      const entries = yield* Effect.promise(() =>
        Promise.all([import("./SupervisorMemory.ts"), import("./ProgramTest.ts")]),
      );
      const names = entries.flatMap((entry) =>
        Object.entries(entry).flatMap(([name, value]) => [
          name,
          ...(typeof value === "object" || typeof value === "function" ? Object.keys(value) : []),
        ]),
      );

      expect(
        names.filter((name) => /timer|timeout/iu.test(name)),
        "no other entry point exports a timer",
      ).toEqual([]);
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

/** The modules a source file names, `import x from "y"`, a bare `import "y"` and a re-export `export * as x from "y"` alike. */
const importsOf = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/^(?:import|export)\s+(?:[^;]*?\s+from\s+)?"([^"]+)";$/gms)].flatMap((found) =>
    found[1] === undefined ? [] : [found[1]],
  );

const LayerRules = Schema.Struct({
  layers: Schema.Array(Schema.Struct({ name: Schema.String, paths: Schema.Array(Schema.String) })),
});

/** The product files of the ledger entry point: every file the `kalfa-program-ledger` layer rule names, but tests and test support. */
const ledgerFiles = (): ReadonlyArray<string> => {
  const rules = Schema.decodeUnknownSync(Schema.fromJsonString(LayerRules))(
    readFileSync(join(root, "..", "..", "layer-rules.json"), "utf8"),
  );
  const rule = rules.layers.find((layer) => layer.name === part("kalfa-program", "-ledger"));

  return (rule?.paths ?? []).flatMap((path) => {
    const folder = path.slice(0, path.lastIndexOf("/"));
    const name = new RegExp(
      `^${path
        .slice(path.lastIndexOf("/") + 1)
        .replaceAll(".", "\\.")
        .replaceAll("*", ".*")}$`,
    );

    return readdirSync(join(root, "..", "..", folder))
      .filter((file) => name.test(file) && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"))
      .map((file) => join(folder, file));
  });
};

// P1's ledger line. Plant: export `JournalLedger`'s members at the top of the entry, and it is red; leave `SupervisorLedger` out, and it is red.
it("P1 scenario: the ledger entry point is `./src/ledger.ts`, and it exports exactly `InboxLedger`, `JournalLedger`, `ProcessLedger` and `SupervisorLedger`, each its own module whole", () => {
  // scenario: the entry point's source at head, read as text, since the core's laws import none of the ledger entry point.
  const text = readFileSync(join(root, "src", "ledger.ts"), "utf8");
  const exported = [...text.matchAll(/^export\s+(.+?)\s+from\s+"([^"]+)";$/gms)].map((found) => [found[1], found[2]]);

  expect(manifest().exports["./ledger"], "the manifest points at the index").toBe("./src/ledger.ts");
  expect(exported, "its four namespaces, each a module whole").toEqual([
    ["* as InboxLedger", "./InboxLedger.ts"],
    ["* as JournalLedger", "./JournalLedger.ts"],
    ["* as ProcessLedger", "./ProcessLedger.ts"],
    ["* as SupervisorLedger", "./SupervisorLedger.ts"],
  ]);
  expect(text.match(/^export\s+(?:const|class|function|type|interface|let)\b/m), "nothing else").toBeNull();
});

// L15. Plant: import `@kalfa/ledger/memory` in `JournalLedger.ts`, and it is red; import it in `internal/ledger.ts`, and it is red; import it in
// `ProcessLedger.ts`, and it is red.
it("L15 scenario: the ledger entry point names no Ledger layer: no product file of the kalfa-program-ledger rule imports a subpath of the Ledger, and InboxLedger.ts, JournalLedger.ts, ProcessLedger.ts and SupervisorLedger.ts import only effect, the Ledger's root and files of this package", () => {
  // scenario: the entry point's sources at head; no generated input says what a file imports.
  const files = ledgerFiles();

  expect(files.toSorted(), "the rule's product files").toEqual([
    "kalfa/program/src/InboxLedger.ts",
    "kalfa/program/src/JournalLedger.ts",
    "kalfa/program/src/ProcessLedger.ts",
    "kalfa/program/src/SupervisorLedger.ts",
    "kalfa/program/src/internal/ledger.ts",
    "kalfa/program/src/internal/ledgerFacts.ts",
    "kalfa/program/src/internal/ledgerInbox.ts",
    "kalfa/program/src/ledger.ts",
  ]);

  for (const file of files) {
    const imported = importsOf(readFileSync(join(root, "..", "..", file), "utf8"));

    expect(imported.length, `${file}'s imports are read`).toBeGreaterThan(0);
    expect(
      imported.filter((from) => from.startsWith(`${LEDGER}/`)),
      `${file} imports no subpath of the Ledger`,
    ).toEqual([]);
  }

  for (const file of ["InboxLedger.ts", "JournalLedger.ts", "ProcessLedger.ts", "SupervisorLedger.ts"]) {
    const entry = importsOf(readFileSync(join(root, "src", file), "utf8"));

    expect(
      entry.filter((from) => from !== "effect" && from !== LEDGER && !from.startsWith("./")),
      `${file} imports only effect, the Ledger's root and this package's files`,
    ).toEqual([]);
    expect(entry, `${file} imports the Ledger's root`).toContain(LEDGER);
  }
});

/** Every product file under `src/cloudflare/`, by its path from `src/`: no test, no test support. */
const cloudflareFiles = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src", "cloudflare"), { encoding: "utf8", recursive: true })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"))
    .map((file) => join("cloudflare", file))
    .toSorted();

// The platform's packages, written in pieces like the engine's words.
const PLATFORM_TYPES = part("@cloud", "flare/workers-types");

const PLATFORM_MODULE = part("cloud", "flare:workers");

const DEPLOYER = part("alch", "emy");

// P1's cloudflare line (ticket 2146). Plant: export `makeRunner` from the cloudflare entry; make the platform's types a dependency; drop
// `test:integration`.
it.effect(
  "P1 scenario: the cloudflare entry point is `./src/cloudflare/index.ts`, the platform's types and the deployer are dev dependencies only, the manifest has `test:integration`, and the entry's values are exactly RunnerObject, start, Settings and defaults",
  () =>
    // scenario: the manifest and the entry at head; no generated input says what a file exports.
    Effect.gen(function* () {
      const found = manifest();
      const entry = yield* Effect.promise(() => import("./cloudflare/index.ts"));
      const elsewhere = [found.dependencies ?? {}, found.peerDependencies, found.optionalDependencies ?? {}];

      expect(found.exports["./cloudflare"], "the entry").toBe("./src/cloudflare/index.ts");
      expect(found.scripts["test:integration"], "the integration script").toBeDefined();

      for (const name of [PLATFORM_TYPES, DEPLOYER, part("@", DEPLOYER, ".run/cloudflare")]) {
        expect(found.devDependencies[name], `${name} is a dev dependency`).toBe("catalog:");
        expect(
          elsewhere.some((list) => name in list),
          `${name} is in no other list`,
        ).toBe(false);
      }

      expect(Object.keys(entry).toSorted(), "its values").toEqual(["RunnerObject", "Settings", "defaults", "start"]);
    }),
);

// P2's cloudflare line (ticket 2146). Plant: import `@kalfa/transport` in `RunnerObject.ts`; import the platform's module in `internal/runner.ts`.
it("P2 scenario: the cloudflare files import only effect, this package's files, the Ledger's root and its cloudflare entry, and the platform's types; the platform's module only from `internal/object.ts`; none imports the deployer or another package of this repository", () => {
  // scenario: the sources at head; no generated input says what a file imports.
  const files = cloudflareFiles();

  expect(files, "the product files").toEqual(
    expect.arrayContaining(["cloudflare/RunnerObject.ts", "cloudflare/index.ts", "cloudflare/internal/object.ts"]),
  );

  for (const file of files) {
    const imported = importsOf(readFileSync(join(root, "src", file), "utf8"));
    const allowed = (from: string) =>
      from === "effect" ||
      from.startsWith("effect/") ||
      from.startsWith("./") ||
      from.startsWith("../") ||
      from === LEDGER ||
      from === `${LEDGER}/cloudflare` ||
      from === PLATFORM_TYPES ||
      (from === PLATFORM_MODULE && file === join("cloudflare", "internal", "object.ts"));

    expect(
      imported.filter((from) => !allowed(from)),
      `${file} imports only what the entry may`,
    ).toEqual([]);
  }

  expect(
    importsOf(readFileSync(join(root, "src", "cloudflare", "internal", "object.ts"), "utf8")),
    "the platform's module, from one file",
  ).toContain(PLATFORM_MODULE);
});

// The calls that keep something alive past a wake, written in pieces.
const OUTLIVING = [
  part("set", "Timeout"),
  part("set", "Interval"),
  part("Effect", ".sleep"),
  part("Fiber", "Handle"),
  part("fork", "Detach"),
  part("fork", "In"),
  part("fork", "Scoped"),
  part("run", "Fork"),
  part("Sched", "ule"),
];

// R5b (ticket 2146). Plant: add `Effect.sleep(retry)` in `internal/runner.ts`.
it("R5b scenario: no product file of the runner names a timer, a sleep, a fiber kept past its caller or a schedule", () => {
  // scenario: the sources at head; no generated input says what a file names.
  const files = cloudflareFiles();

  expect(files, "the runner's own files are read").toContain(join("cloudflare", "internal", "runner.ts"));

  for (const file of files) {
    const text = readFileSync(join(root, "src", file), "utf8");

    expect(
      OUTLIVING.filter((word) => text.includes(word)),
      `${file} names none of them`,
    ).toEqual([]);
  }
});
