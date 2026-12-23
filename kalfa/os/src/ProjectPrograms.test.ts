// The part that every host of a project uses to start its start file. L10 and L11 are ticket 4204, H1 and H2 ticket 4206.
import { builtinModules } from "node:module";
import * as path from "node:path";

import { expect, expectTypeOf, it } from "@effect/vitest";
import { TreeRefused } from "@kalfa/kernel";
import { EntryId, Ledger, type LedgerAdmission } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Layer, Result, Schema } from "effect";
import * as esbuild from "esbuild";

import * as config from "./fixtures/config.fab.ts";
import * as review from "./fixtures/sample/review.fab.ts";
import { interpreter } from "./InstalledBindings.ts";
import type { ProjectHost } from "./node.ts";
import { native, script, version } from "./Pack.test-support.ts";
import type { PackRefused } from "./Pack.ts";
import type { TurnHosts } from "./PaidTurns.ts";
import {
  admitting,
  type Pack,
  prepare,
  type ProjectHosts,
  type ProjectPrograms,
} from "./Project.ts";
import { lines } from "./ProjectLines.ts";
import { draws, fixture } from "./Tree.test-support.ts";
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
  // The part that turns a pack's scripts into programs too. A host brings the runner that it installs.
  expect(files).toContain("src/Script.ts");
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
  const packs = [{ name: "sample", files: [] }];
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
  // @ts-expect-error a second list of program names has no place
  const named: ProjectPrograms<string> = { packs, hosts, programs: ["ci"] };
  // @ts-expect-error a host says which rules it has, also when it has none
  const loose: ProjectHosts<string> = { install };
  expect([bare, lone, named, loose]).toHaveLength(4);
});

it("type: an installer reaches the paid turns of its project, and one that asks for less still fits", () => {
  type Install = ProjectHosts<string>["install"];
  const paying: Install = (_place, host) => {
    expectTypeOf(host.turns).toBeCallableWith({} as TurnHosts);
    return Effect.succeed(Context.empty());
  };
  const plain: Install = (_place: string, _host: ProjectHost) => Effect.succeed(Context.empty());
  expect([paying, plain]).toHaveLength(2);
});

const limits = { restart: ProcessLedger.restartAfter([0]) };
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
            packs: [{ name: "sample", files: [native("review", review)] }],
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
        expect(installation.entries.has("/packs/sample/review")).toBe(true);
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
  { why: "a pack with text that is no program", file: script("broken", "))") },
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
          packs: [{ name: "sample", files: file ? [file] : [] }],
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

// C12. Every read of the rooms may be the one that fails. Plant: leave out a script for any failure.
it.effect.prop(
  "C12 property: a storage failure while the scripts load stops the open as a storage failure, and a script that cannot be read is only left out",
  {
    ...draws,
    at: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }))),
  },
  ({ at, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const own = version(7);
      const project = yield* prepare(
        {
          packs: [
            {
              name: "sample",
              files: [
                native("review", review),
                script(
                  "land",
                  "use @config\nfrom . use review\nargs --reviewMaxAge = @config.reviewMaxAge\nreview --age $reviewMaxAge as step",
                ),
                script("bad", "from . use absent\nabsent as step"),
              ],
            },
          ],
          hosts: [],
          config: {
            file: { version: own, load: Effect.succeed({ ...config, version: own }) },
            answers: () => Effect.succeed([]),
          },
        },
        limits,
      );
      for (const change of project.changes) yield* f.change(change);
      const tree = yield* f.browser();
      const source = "from . use config\nsummon config as config";
      /** Loads the scripts over the project's rooms, where the read with this number fails. */
      const load = Effect.fnUntraced(function* (failing?: number, ledger = f.ledger) {
        let reads = 0;
        const read = <A>(ask: Effect.Effect<A, TreeRefused>) =>
          Effect.suspend(() =>
            reads++ === failing ? Effect.fail(new TreeRefused({ reason: "unavailable" })) : ask,
          );
        const loaded = project.withScripts({ interpreter: yield* interpreter, source }).pipe(
          Effect.provideService(Ledger, ledger),
          Effect.provideService(
            Tree,
            Tree.of({
              open: (path) => read(tree.open(path)),
              resume: (from) => read(tree.resume(from)),
              check: (room, access) => read(tree.check(room, access)),
            }),
          ),
        );
        return { loaded: yield* Effect.result(loaded), reads };
      });
      const { loaded, reads } = yield* load();
      const names = Result.map(loaded, ({ entries }) =>
        [...entries.keys()].filter((name) => name.startsWith("/packs/")).toSorted(),
      );
      expect(names).toEqual(Result.succeed(["/packs/sample/land", "/packs/sample/review"]));
      const storage = Result.fail(
        expect.objectContaining({ _tag: "OpenFailed", reason: "storage" }),
      );
      expect((yield* load(at % reads)).loaded).toMatchObject(storage);
      const broken = Ledger.of({ ...f.ledger, transaction: () => Effect.die(new Error("disk")) });
      expect((yield* load(undefined, broken)).loaded).toMatchObject(storage);
    }).pipe(Effect.scoped),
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
      const answer = yield* Effect.result(install("here", {} as Parameters<typeof install>[1]));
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
