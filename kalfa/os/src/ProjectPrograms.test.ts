// The part that every host of a project uses to start its start file. L10 and L11 are ticket 4204, H1 and H2 ticket 4206.
import { builtinModules } from "node:module";
import * as path from "node:path";

import { expect, expectTypeOf, it } from "@effect/vitest";
import { EntryId, Ledger, type LedgerAdmission } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Layer, Result, Schema } from "effect";
import * as esbuild from "esbuild";

import * as config from "./fixtures/config.fab.ts";
import * as worker from "./fixtures/sample/worker.fab.ts";
import type { PayingHost, ProjectHost } from "./node.ts";
import { limits as limitsOf, native, script, source, version } from "./Pack.test-support.ts";
import type { PackRefused } from "./Pack.ts";
import type { TurnHosts } from "./PaidTurns.ts";
import {
  admitting,
  type Pack,
  prepare,
  type Prepared,
  type ProjectHosts,
  type ProjectPrograms,
  ProjectRefused,
} from "./Project.ts";
import { lines, unloaded } from "./ProjectLines.ts";
import { installedTree } from "./ProjectScripts.ts";
import type { Unloaded } from "./StartFile.ts";
import { Tree } from "./Tree.ts";

const root = path.dirname(import.meta.dirname);
/** Bundles an entry the way a Worker is bundled, and answers what it still imports and which files it carries. */
const bundled = async (code: string) => {
  const { metafile } = await esbuild.build({
    stdin: { contents: code, resolveDir: root, loader: "ts", sourcefile: "worker.ts" },
    absWorkingDir: root,
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    external: ["node:*", ...builtinModules],
    logLevel: "silent",
  });
  const [output] = Object.values(metafile.outputs);
  return {
    left: [...new Set(output!.imports.map((item) => item.path))].toSorted(),
    files: Object.keys(metafile.inputs),
  };
};

// Fixed: the input is the repo's real import graph, and there is one. A Node module is left outside the bundle so that
// the law names it, whichever file reached it.
it("L10 the shared part carries no Node module but node:crypto, and no compiler", async () => {
  const { left, files } = await bundled('export * from "./src/Project.ts";');
  expect(files).toContain("src/ProjectStart.ts");
  expect(left.filter((name) => name !== "node:crypto" && name !== "crypto")).toEqual([]);
  expect(files.filter((file) => /esbuild|\/typescript\/|src\/build-(?!pack)/u.test(file))).toEqual(
    [],
  );
  // The same look sees what a file two away brings in.
  const node = await bundled('export * from "./src/ProjectSetup.ts";');
  expect(node.left).toContain("node:fs/promises");
  const compiler = await bundled('export * from "./src/startup.ts";');
  expect(compiler.left.filter((name) => name.startsWith("node:")).length).toBeGreaterThan(1);
});

it("L11 H1 type: a project's packs, their hosts and the rules on what those save arrive as one value", () => {
  const packs = [{ name: "sample", files: [], documents: [] }];
  const install: ProjectHosts<string>["install"] = () => {
    throw new Error("unused");
  };
  const hosts: ProjectPrograms<string>["hosts"] = [{ admissions: [], install }];
  type Limits = Parameters<typeof prepare>[1];
  const limits = {} as Limits;
  expectTypeOf(prepare).parameters.toEqualTypeOf<[ProjectPrograms<unknown>, Limits]>();
  expectTypeOf(prepare<string>).toBeCallableWith({ packs, hosts }, limits);
  // @ts-expect-error the packs alone have no hosts
  const bare: ProjectPrograms<string> = { packs };
  // @ts-expect-error the hosts alone name no packs
  const lone: ProjectPrograms<string> = { hosts };
  // @ts-expect-error a pack says which documents it has, also when it has none
  const silent: ProjectPrograms<string> = { packs: [{ name: "sample", files: [] }], hosts };
  // @ts-expect-error a second list of program names has no place
  const named: ProjectPrograms<string> = { packs, hosts, programs: ["ci"] };
  // @ts-expect-error a host says which rules it has, also when it has none
  const loose: ProjectHosts<string> = { install };
  expect([bare, lone, silent, named, loose]).toHaveLength(5);
});

it("T0 type: a host in the list has the project's paid turns and cannot name a budget, and one that asks for less still fits", () => {
  type Install = ProjectHosts<string>["install"];
  const paying: Install = (_place, host) => {
    expectTypeOf(host.turns).not.toBeFunction();
    expectTypeOf(host.turns).toExtend<ReturnType<PayingHost["turns"]>>();
    expectTypeOf(host.turns.own.admit).toBeFunction();
    return Effect.succeed(Context.empty());
  };
  const plain: Install = (_place: string, _host: ProjectHost) => Effect.succeed(Context.empty());
  expect([paying, plain]).toHaveLength(2);
});

const limits = limitsOf([0]);
const sha = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 })));
// C2. Plant: hand over a fixed version.
it.effect.prop(
  "C2 property: a project's settings are read for the version of /etc/config that it installed, and the host's place",
  {
    first: sha,
    apart: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 }))),
  },
  ({ first, apart }) =>
    Effect.gen(function* () {
      for (const own of [version(first), version(first + apart)]) {
        const { answers, changes, installation } = yield* prepare<string>(
          {
            packs: [{ name: "sample", files: [native("worker", worker)], documents: [] }],
            hosts: [],
            config: {
              file: { version: own, load: Effect.succeed({ ...config, version: own }) },
              answers: (place, version) =>
                Effect.succeed([
                  {
                    program: "/etc/config",
                    operation: "reviewMaxAge",
                    version,
                    answer: place,
                    source: "project file",
                  },
                ]),
            },
          },
          limits,
        );
        expect(installation.entries.get("/etc/config")!.version).toBe(own);
        // The project's tree lists the same version, so that a start file may name it.
        expect(changes[0]).toMatchObject({
          parent: "etc",
          entry: { kind: "program", name: "config", id: own },
        });
        // The pack comes with it, unchanged.
        expect(installation.entries.has("/packs/sample/worker")).toBe(true);
        expect(yield* answers("here")).toMatchObject([{ version: own, answer: "here" }]);
      }
    }),
);

const wrong = version(1);
// Fixed: one pack or config per way a program can fail to load, and every one gives the same line.
it.effect.each<{
  why: string;
  file?: Pack["files"][number];
  own?: Effect.Effect<unknown, PackRefused>;
}>([
  { why: "a pack with a module without a program", file: native("broken", {}) },
  {
    why: "a pack with a module that does not start",
    file: native("broken", Effect.die("absent"), undefined, Effect.die("absent")),
  },
  { why: "a config without a program", own: Effect.succeed({ version: wrong }) },
  { why: "a config of another version", own: Effect.succeed({ ...config, version: version(2) }) },
  { why: "a config that does not start", own: Effect.die("absent") },
])("$why is refused with what to do next", ({ file, own }) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      prepare(
        {
          packs: [{ name: "sample", files: file ? [file] : [], documents: [] }],
          hosts: [],
          ...(own && {
            config: { file: { version: wrong, load: own }, answers: () => Effect.succeed([]) },
          }),
        },
        limits,
      ),
    );
    expect(error).toMatchObject({ _tag: "ProjectRefused", reason: lines.notLoaded });
  }),
);

const names = ["a", "b", "c", "d"] as const;
const Rule = Schema.Struct({
  key: Schema.Literals(names),
  refuses: Schema.Array(Schema.Literals(names)),
});
/** Each host brings up to three rules. A key says who refused, so the drawn ones often meet. */
const hosted = Arbitrary.schema(
  Schema.Array(Schema.Array(Rule).check(Schema.isMaxLength(3))).check(Schema.isMaxLength(4)),
);
const depth = { arbitrary: { runs: runsFor({ fast: 60, full: 1_000 }) } };
/** A rule that knows the streams it refuses and lets every other one through, as each host's own rule must. */
const admissionOf = ({ key, refuses }: typeof Rule.Type) => ({
  tag: Context.Service<typeof key, LedgerAdmission.LedgerAdmission>(key),
  admission: {
    admit: ({ stream }: LedgerAdmission.Incoming) =>
      refuses.some((name) => name === stream) ? Result.fail("not mine") : Result.void,
  },
});
const hostOf = (rules: readonly (typeof Rule.Type)[]): ProjectHosts<string> => ({
  admissions: rules.map(admissionOf),
  install: () => Effect.succeed(Context.empty()),
});

// Expected: the plain list of all rules, host after host.
it.effect.prop(
  "H2 property: an entry is saved only when the rule of every host lets it in, and the first that does not is named",
  { rules: hosted, sent: Arbitrary.schema(Schema.NonEmptyArray(Schema.Literals(names))) },
  ({ rules, sent }) =>
    Effect.gen(function* () {
      // Here every key is its own. Two of the same are the next law.
      const own = rules.map((list, host) =>
        list.map((rule, at) => ({ ...rule, key: `${host}-${at}` as (typeof names)[number] })),
      );
      const { admissions } = yield* prepare({ packs: [], hosts: own.map(hostOf) }, limits);
      const { list, layer } = admitting(admissions);
      const ledger = yield* Ledger.pipe(
        Effect.provide(Memory.layer(undefined, list).pipe(Layer.provide(layer))),
      );
      for (const [at, stream] of sent.entries()) {
        const answer = yield* Effect.result(
          ledger.append(stream, EntryId.make("e" + at), { type: "said", body: at }),
        );
        const first = own.flat().find(({ refuses }) => refuses.includes(stream));
        if (first)
          expect(answer).toMatchObject({
            failure: { _tag: "AdmissionRefused", admission: first.key, reason: "not mine" },
          });
        else expect(Result.isSuccess(answer)).toBe(true);
      }
    }),
  depth,
);

it.effect.prop(
  "H2 property: a project whose hosts bring the same rule twice is refused before it opens",
  { rules: hosted },
  ({ rules }) =>
    Effect.gen(function* () {
      const keys = rules.flat().map(({ key }) => key);
      const ready = yield* Effect.result(prepare({ packs: [], hosts: rules.map(hostOf) }, limits));
      if (new Set(keys).size === keys.length)
        expect(Result.getOrThrow(ready).admissions.map(({ tag }) => tag.key)).toEqual(keys);
      else
        expect(ready).toMatchObject({
          failure: { _tag: "ProjectRefused", reason: lines.notLoaded },
        });
    }),
  depth,
);

/** The project's host, as far as the list reads it. It makes a new value each time it is asked for turns. */
const payingHost = (key = true) => {
  const made: TurnHosts[] = [];
  const turns = (hosts: TurnHosts) => {
    made.push(hosts);
    return { own: key ? { admit: () => Effect.void } : undefined };
  };
  // SAFETY: the list reads nothing else of it.
  return { made, host: { turns } as unknown as PayingHost };
};

// Plants: make the turns for each host; ask the project after the first host; go on without a key.
it.effect.prop(
  "T0 property: the project is asked once about its turns, before any host, and every host gets the same ones",
  {
    count: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
    how: Arbitrary.schema(Schema.Literals(["answers", "is silent", "refuses", "has no key"])),
    reason: Arbitrary.schema(Schema.NonEmptyString),
  },
  ({ count, how, reason }) =>
    Effect.gen(function* () {
      const said: TurnHosts = {
        budget: () => Result.succeed(1),
        current: () => Result.fail("unread"),
      };
      const order: unknown[] = [];
      const given: unknown[] = [];
      const hosts = Array.from({ length: count }, (_, at): ProjectHosts<string> => ({
        admissions: [],
        install: (_place, host) =>
          Effect.sync(() => {
            order.push(at);
            given.push(host.turns);
            return Context.empty();
          }),
      }));
      const turns = (place: string) =>
        Effect.suspend(() => {
          order.push(place);
          return how === "refuses"
            ? Effect.fail(new ProjectRefused({ reason }))
            : Effect.succeed(said);
        });
      const { made, host } = payingHost(how !== "has no key");
      const { install } = yield* prepare(
        { packs: [], hosts, ...(how === "is silent" ? {} : { turns }) },
        limits,
      );
      const answer = yield* Effect.result(install("here", host));
      const asked = how === "is silent" ? [] : ["here"];
      if (how === "refuses" || how === "has no key") {
        expect(answer).toMatchObject({
          failure: { _tag: "ProjectRefused", reason: how === "refuses" ? reason : lines.noKey },
        });
        expect(order).toEqual(asked);
        return;
      }
      expect(Result.isSuccess(answer)).toBe(true);
      expect(order).toEqual([...asked, ...hosts.keys()]);
      expect(made).toHaveLength(1);
      if (how === "answers") expect(made[0]).toBe(said);
      expect(given).toHaveLength(count);
      expect(new Set(given).size).toBe(Math.min(count, 1));
    }).pipe(Effect.scoped),
  depth,
);

// The value of a service is its host's own number, so a lost or a replaced one shows.
it.effect.prop(
  "H2 property: the project has the services of all its hosts, and two hosts with the same one are refused",
  {
    given: Arbitrary.schema(
      Schema.Array(Schema.Array(Schema.Literals(names)).check(Schema.isMaxLength(2))).check(
        Schema.isMaxLength(4),
      ),
    ),
  },
  ({ given }) =>
    Effect.gen(function* () {
      const places: string[] = [];
      const services = given.map((list) => [...new Set(list)]);
      const hosts = services.map((list, at): ProjectHosts<string> => ({
        admissions: [],
        install: (place) =>
          Effect.sync(() => {
            places.push(place);
            return Context.makeUnsafe<never>(new Map(list.map((name) => [name, at])));
          }),
      }));
      const { install } = yield* prepare({ packs: [], hosts }, limits);
      const answer = yield* Effect.result(install("here", payingHost().host));
      const all = services.flat();
      if (new Set(all).size < all.length)
        expect(answer).toMatchObject({
          failure: { _tag: "ProjectRefused", reason: lines.notLoaded },
        });
      else {
        expect(Object.fromEntries(Result.getOrThrow(answer).mapUnsafe)).toEqual(
          Object.fromEntries(services.flatMap((list, at) => list.map((name) => [name, at]))),
        );
        expect(places).toEqual(hosts.map(() => "here"));
      }
    }).pipe(Effect.scoped),
  depth,
);

/** The operation that a drawn step needs. The small config offers it, and so does the pack's own `offer`. */
const asked = "reviewMaxAge";
class Age extends Program.Service<Age, Program.Provider<typeof ageOf>>()("test/project/Age") {}
const ageOf = { ...config.reviewMaxAge, role: "age", path: [] };
const asker = Program.make("asker", {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Age, contract: ageOf }],
});
const natives = [
  native("task", source("task", "task", []), version(1)),
  native(
    "asker",
    { declaration: asker, implementation: Program.implement(asker, { inputs: {} }) },
    version(2),
  ),
];
const offer = native("offer", source("offer", "offer", [], [config.reviewMaxAge]), version(3));
const ownConfig = {
  file: { version: version(4), load: Effect.succeed({ ...config, version: version(4) }) },
  answers: () => Effect.succeed([]),
};
const Drawn = Schema.Struct({
  kind: Schema.Literals(["clean", "clean", "clean", "role", "typo", "asks", "syntax", "bytes"]),
  /** Which of the scripts before it are its steps, in this order. */
  calls: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))).check(
    Schema.isMaxLength(2),
  ),
});
const at = (name: string) => "/packs/sample/" + name;

/** The programs that the project saves in its rooms. */
const namesIn = (changes: Prepared<string>["changes"]) =>
  changes.flatMap(({ entry }) => (entry.kind === "program" ? [entry.name] : [])).toSorted();
/** A script whose bytes are no UTF-8 text: a letter of Latin-1. */
const latin = (name: string) => ({ path: name + ".fab", bytes: Uint8Array.of(0x2f, 0x2f, 0xe9) });

// S1. Plants: load a script that names a role; load one whose step a running process could serve; keep no reason; stop at the first script
// that does not load; refuse the pack for a script that cannot be read; take such a script for a whole one.
it.effect.prop(
  "S1 property: a pack with a bad script still loads the others, and every program that did not load is named once with its reason",
  {
    drawn: Arbitrary.schema(Schema.NonEmptyArray(Drawn).check(Schema.isMaxLength(6))),
    offered: Arbitrary.schema(Schema.Literals(["nobody", "a program", "the config"])),
    /** The pack may list a script before the ones it calls. */
    turned: Arbitrary.schema(Schema.Boolean),
  },
  ({ drawn, offered, turned }) =>
    Effect.gen(function* () {
      const bad = new Map<string, Unloaded>();
      const files = drawn.map(({ kind, calls }, n) => {
        const name = "s" + n;
        const called = [...new Set(calls.filter((call) => call < n))].map((call) => "s" + call);
        const step = kind === "asks" ? "asker" : "task";
        const text = [
          `from . use ${[...called, step].join(", ")}`,
          ...(kind === "role" ? ["use @helper"] : []),
          ...called.map((call) => `${call} as ${call}step`),
          step + " as own",
          ...(kind === "typo" ? ["", "@own: nowhere -> @own.accept"] : []),
          ...(kind === "syntax" ? ["", "))"] : []),
        ];
        const lost = called.find((call) => bad.has(at(call)));
        // What cannot be read says nothing of its calls.
        if (kind === "bytes") {
          bad.set(at(name), { _tag: "text" });
          return latin(name);
        }
        if (kind === "syntax")
          bad.set(at(name), { _tag: "fault", line: text.length, problem: expect.any(String) });
        else if (kind === "role") bad.set(at(name), { _tag: "role", role: "helper" });
        else if (lost) bad.set(at(name), { _tag: "calls", program: at(lost) });
        else if (kind === "typo")
          bad.set(at(name), { _tag: "fault", line: text.length, problem: expect.any(String) });
        else if (kind === "asks" && offered !== "nobody")
          bad.set(at(name), { _tag: "borrows", operation: asked });
        return script(name, text.join("\n"));
      });
      const { installation, changes } = yield* prepare(
        {
          packs: [
            {
              name: "sample",
              files: [
                ...(turned ? files.toReversed() : files),
                ...natives,
                ...(offered === "a program" ? [offer] : []),
              ],
              documents: [],
            },
          ],
          hosts: [],
          ...(offered === "the config" ? { config: ownConfig } : {}),
        },
        limits,
      );
      const { entries, unloaded } = installation;
      expect(Object.fromEntries(unloaded)).toEqual(Object.fromEntries(bad));
      const programs = [
        ...drawn.map((_, n) => at("s" + n)),
        at("task"),
        at("asker"),
        ...(offered === "a program" ? [at("offer")] : []),
        ...(offered === "the config" ? ["/etc/config"] : []),
      ];
      expect([...entries.keys()].toSorted()).toEqual(
        programs.filter((path) => !bad.has(path)).toSorted(),
      );
      // The rooms list all of them that a later kalfa may load. A script that has to be corrected first gets its name with its next version.
      const mended = new Set(["fault", "text"]);
      expect(namesIn(changes)).toEqual(
        programs
          .filter((path) => !mended.has(bad.get(path)?._tag ?? ""))
          .map((path) => path.slice(path.lastIndexOf("/") + 1))
          .toSorted(),
      );
    }),
  depth,
);

// Fixed: the two ways a script cannot be read. Plants: refuse the pack for one; let `inspect` answer with what was read of it.
it.effect.each([
  {
    why: "a syntax fault",
    file: script("broken", "from . use task\n))"),
    said: /^Line 2: .+ Correct the script, then build this kalfa again\.$/u,
  },
  {
    why: "bytes that are no text",
    file: latin("broken"),
    said: /^It is not UTF-8 text\. Correct the script, then build this kalfa again\.$/u,
  },
])(
  "S1 scenario: a script with $why is left out with its reason, the project opens, and nobody is handed what was read of it",
  ({ file, said }) =>
    Effect.gen(function* () {
      const { installation } = yield* prepare(
        {
          packs: [
            {
              name: "sample",
              files: [
                file,
                script("caller", "from . use broken\nbroken as step"),
                script("fine", "from . use task\ntask as step"),
                ...natives,
              ],
              documents: [],
            },
          ],
          hosts: [],
        },
        limits,
      );
      const { entries, packs, tree, unloaded: left } = installation;
      expect([...left.keys()].toSorted()).toEqual([at("broken"), at("caller")]);
      expect(unloaded(left.get(at("broken"))!)).toMatch(said);
      expect(left.get(at("caller"))).toEqual({ _tag: "calls", program: at("broken") });
      expect(entries.has(at("fine"))).toBe(true);
      const sample = packs.get("sample")!;
      const asked = (name: string) =>
        Effect.result(sample.inspect("/packs/sample", name)).pipe(
          Effect.provideService(Tree, installedTree(tree, limits.scripts)),
        );
      expect(yield* asked("fine")).toMatchObject({ success: { _tag: "script" } });
      expect(yield* asked("broken")).toMatchObject({
        failure: { _tag: "PackRefused", reason: "invalid" },
      });
    }),
);

// Fixed: each names one way a script can name what is not there.
it.effect.each([
  {
    why: "itself",
    files: { one: "from . use one\none as step" },
    saves: [],
    said: { one: { _tag: "circle", program: at("one") } },
  },
  {
    why: "one that calls it",
    // Each of the two may be the one that a person corrects.
    files: { one: "from . use two\ntwo as step", two: "from . use one\none as step" },
    saves: [],
    said: {
      one: { _tag: "calls", program: at("two") },
      two: { _tag: "circle", program: at("one") },
    },
  },
  {
    why: "a name that is not there",
    files: { one: "from .. use task\ntask as step" },
    saves: [],
    said: { one: { _tag: "missing", program: "/packs/task" } },
  },
  {
    why: "a program of another pack",
    files: { one: "from ../other use task\ntask as step", two: "from . use one\none as step" },
    // The caller itself may be right.
    saves: ["two"],
    said: {
      one: { _tag: "missing", program: "/packs/other/task" },
      two: { _tag: "calls", program: at("one") },
    },
  },
])(
  "S1 scenario: a script that calls $why is named, and the project opens",
  ({ files, said, saves }) =>
    Effect.gen(function* () {
      const scripts = Object.entries(files).map(([name, text]) => script(name, text));
      const { installation, changes } = yield* prepare(
        {
          packs: [
            { name: "sample", files: [...scripts, ...natives], documents: [] },
            { name: "other", files: natives, documents: [] },
          ],
          hosts: [],
        },
        limits,
      );
      expect(Object.fromEntries(installation.unloaded)).toEqual(
        Object.fromEntries(Object.entries(said).map(([name, why]) => [at(name), why])),
      );
      expect(installation.entries.has(at("task"))).toBe(true);
      const own = natives.map(({ path }) => path.replace(".fab.ts", ""));
      expect(namesIn(changes)).toEqual([...own, ...own, ...saves].toSorted());
    }),
);

// Fixed: these are the words a person reads, one for each reason. Each ends with what would load the program.
it("S1 format: each reason says what is wrong and what would load the program", () => {
  const later = "This kalfa cannot start such a script. It needs a later kalfa.";
  const mend = "Correct the script, then build this kalfa again.";
  const said: readonly (readonly [Unloaded, string])[] = [
    [{ _tag: "role", role: "helper" }, `It names a role with "use @helper". ${later}`],
    [
      { _tag: "borrows", operation: "watch" },
      `Its step needs "watch" from another process. ${later}`,
    ],
    [{ _tag: "fault", line: 8, problem: "No such word." }, `Line 8: No such word. ${mend}`],
    [
      { _tag: "calls", program: at("x") },
      `It uses ${at("x")}, which did not load. It loads once ${at("x")} does.`,
    ],
    [{ _tag: "circle", program: at("x") }, `It uses ${at("x")}, which uses it too. ${mend}`],
    [
      { _tag: "missing", program: at("x") },
      `It uses ${at("x")}, which its pack does not have. ${mend}`,
    ],
    [{ _tag: "text" }, `It is not UTF-8 text. ${mend}`],
    [{ _tag: "code" }, "Its code could not be loaded. Install this kalfa again."],
  ];
  for (const [why, words] of said) expect(unloaded(why)).toBe(words);
});
