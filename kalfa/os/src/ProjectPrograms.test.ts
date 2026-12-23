// Ticket 4204: the part that every host of a project uses to start its start file. L10 and L11.
import { builtinModules } from "node:module";
import * as path from "node:path";

import { expect, expectTypeOf, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect } from "effect";
import * as esbuild from "esbuild";

import type { ProjectHost } from "./node.ts";
import { native, script } from "./Pack.test-support.ts";
import type { TurnHosts } from "./PaidTurns.ts";
import { prepare, type ProjectPrograms } from "./Project.ts";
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

it("type: an installer reaches the paid turns of its project, and one that asks for less still fits", () => {
  type Install = ProjectPrograms<string>["install"];
  const paying: Install = (_place, host) => {
    expectTypeOf(host.turns).toBeCallableWith({} as TurnHosts);
    return Effect.succeed(Context.empty());
  };
  const plain: Install = (_place: string, _host: ProjectHost) => Effect.succeed(Context.empty());
  expect([paying, plain]).toHaveLength(2);
});

// Fixed: one pack per way a program can fail to load, and every one gives the same line.
it.effect.each([
  { why: "text that is no program", file: script("broken", "))") },
  { why: "a module without a program", file: native("broken", {}) },
  {
    why: "a module that does not start",
    file: native("broken", Effect.die("absent"), undefined, Effect.die("absent")),
  },
])("a pack with $why is refused with what to do next", ({ file }) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      prepare(
        { packs: [{ name: "sample", files: [file] }], install: () => Effect.die("unused") },
        { restart: ProcessLedger.restartAfter([0]) },
      ),
    );
    expect(error).toMatchObject({ _tag: "ProjectRefused", reason: lines.notLoaded });
  }),
);
