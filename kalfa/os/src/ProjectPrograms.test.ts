// Ticket 4204: the part that every host of a project uses to start its start file. L10 and L11.
import { builtinModules } from "node:module";
import * as path from "node:path";

import { expect, expectTypeOf, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Schema } from "effect";
import * as esbuild from "esbuild";

import * as config from "./fixtures/config.fab.ts";
import * as review from "./fixtures/sample/review.fab.ts";
import { native, script, version } from "./Pack.test-support.ts";
import type { PackRefused } from "./Pack.ts";
import { type Pack, prepare, type ProjectPrograms } from "./Project.ts";
import { lines } from "./ProjectLines.ts";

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

it("L11 a project's packs and the hosts they need arrive as one value", () => {
  const packs = [{ name: "sample", files: [] }];
  const install: ProjectPrograms<string>["install"] = () => {
    throw new Error("unused");
  };
  type Limits = Parameters<typeof prepare>[1];
  const limits = {} as Limits;
  expectTypeOf(prepare).parameters.toEqualTypeOf<[ProjectPrograms<unknown>, Limits]>();
  expectTypeOf(prepare<string>).toBeCallableWith({ packs, install }, limits);
  // @ts-expect-error the packs alone have no hosts
  const bare: ProjectPrograms<string> = { packs };
  // @ts-expect-error the hosts alone name no packs
  const hosts: ProjectPrograms<string> = { install };
  // @ts-expect-error a second list of program names has no place
  const named: ProjectPrograms<string> = { packs, install, programs: ["ci"] };
  expect([bare, hosts, named]).toHaveLength(3);
});

const limits = { restart: ProcessLedger.restartAfter([0]) };
const install = () => Effect.die("unused");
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
            install,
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
          install,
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
