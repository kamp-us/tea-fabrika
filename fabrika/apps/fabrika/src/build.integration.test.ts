// P12 and P16, fabrika/. Exercise the real build entry, with real Rolldown and temp folders, so this
// file runs on the schedule (0536); the entry's format law is the lint rule fabrika/one-page-runtime. A Compiler
// failure must preserve every last-good byte. P16: the app's build hands its selections to
// libfabrika's one-file build, so only brain.mjs is published, and every failure is BuildError
// with its `reason`.
import { NodeServices } from "@effect/platform-node";
import { runsFor } from "@kampus/vitest";
import {
  Effect,
  FileSystem,
  Layer,
  Path,
  PathFilter,
  PlatformError,
  Array as Arr,
  String as Str,
  Record as Rec,
} from "effect";
import { Digest } from "effect/crypto";
import { Base64 } from "effect/encoding";
import * as fc from "fast-check";
import { rolldown } from "rolldown";
import { afterEach, describe, expect, it } from "vitest";

const homes: Array<string> = [];

const runNode = <A, E>(work: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
  Effect.runPromise(work.pipe(Effect.provide(NodeServices.layer)));

// The real disk and paths, through Effect's FileSystem and Path. A law's own setup steps run through
// `disk`, so each is one awaited Effect.
const { fs, path } = await runNode(
  Effect.gen(function* () {
    return { fs: yield* FileSystem.FileSystem, path: yield* Path.Path };
  }),
);

const disk = <A>(step: Effect.Effect<A, PlatformError.PlatformError>) => Effect.runPromise(step);

const { join, relative, resolve } = path;

const discovery = (
  files: Array<string>,
  seen?: { calls: number; asked?: Array<PathFilter.Input> },
) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (fs) => ({
      ...fs,
      glob: (input: PathFilter.Input) =>
        Effect.sync(() => {
          if (seen !== undefined) {
            seen.calls++;
            seen.asked?.push(input);
          }

          return files;
        }),
    })),
  );

const refused = (reason: string) => ({ _tag: "Failure", failure: { _tag: "BuildError", reason } });

/** Removes each of these temp homes, one after another. */
const removeAll = (gone: ReadonlyArray<string>) =>
  disk(
    Effect.forEach(gone, (h) => fs.remove(h, { recursive: true, force: true }), {
      concurrency: 1,
      discard: true,
    }),
  );

afterEach(() => {
  const gone = homes.splice(0);

  return removeAll(gone);
});

const home = async () => {
  const h = await disk(fs.makeTempDirectory({ prefix: "p12-b-" }));
  homes.push(h);

  return h;
};

const generated = fc.record({
  name: fc.stringMatching(/^[a-z][a-z0-9]{0,12}$/),
  label: fc.string(),
});

const chosen = { name: "view", label: "view-built" };

type Input = ReturnType<typeof generated.generate>["value"];

/** A law whose setup does not depend on the generated input: it runs once, then each run checks against its answer. */
const lawAfter = <S>(
  name: string,
  setup: () => Promise<S>,
  check: (shared: S, input: Input) => Promise<void>,
) =>
  it(name, async () => {
    const shared = await setup();
    await fc.assert(
      fc.asyncProperty(generated, async (input) => {
        try {
          await check(shared, input);
        } finally {
          await removeAll(homes.splice(0));
        }
      }),
      { seed: 119120, numRuns: runsFor({ fast: 3, full: 3 }), examples: [[chosen]] },
    );
  });

const law = (name: string, check: (input: Input) => Promise<void>) =>
  lawAfter(
    name,
    async () => undefined,
    (_, input) => check(input),
  );

/** Every file under `dir`, by its path inside `dir`, with its bytes in base64, in path order. */
const snapshot = Effect.fnUntraced(function* (dir: string) {
  const files: Array<readonly [string, string]> = [];

  for (const name of yield* fs.readDirectory(dir, { recursive: true })) {
    const file = join(dir, name);

    if ((yield* fs.stat(file)).type === "File") {
      files.push([name, Base64.encode(yield* fs.readFile(file))] as const);
    }
  }

  return files.sort(([a], [b]) => Str.localeCompare(b)(a));
});

type Snapshot = Effect.Success<ReturnType<typeof snapshot>>;

/** What the app's build answers. */
type Built = Effect.Success<ReturnType<typeof import("./build.ts").build>>;

const clean = "export const Tip = (p: {text: string}) => <b>{p.text}</b>;";

const plants = [
  [
    "skipped function",
    'import {useRef} from "react"; export const Tip = () => {const r = useRef(1); return <b>{r.current}</b>;}',
  ],
  ["purity error", "export const Tip = () => <b>{Date.now()}</b>;"],
  [
    "directive over a finding",
    'import {useRef} from "react"; export const Tip = () => {"use no memo"; const r = useRef(1); return <b>{r.current}</b>;}',
  ],
] as const;

describe("P12 Rolldown build", () => {
  for (const [plant, source] of plants) {
    law(`every reachable TSX input passes the Compiler check: ${plant}`, async ({ name }) => {
      const { build } = await import("./build.ts");

      const folder = await home(),
        file = join(folder, `${name}.tsx`),
        program = join(folder, "program.ts"),
        out = join(folder, "dist");

      await disk(
        Effect.gen(function* () {
          yield* fs.makeDirectory(join(folder, "node_modules"));
          yield* fs.symlink(
            resolve(
              import.meta.dirname,
              "../../../../node_modules/.pnpm/react@19.3.1/node_modules/react",
            ),
            join(folder, "node_modules/react"),
          );
          yield* fs.writeFileString(file, clean);
          yield* fs.writeFileString(
            program,
            `import {Tip} from "./${name}.tsx"; import {counter} from ${JSON.stringify(resolve(import.meta.dirname, "../../../programs/counter/src/program.ts"))}; export const program = {...counter, fixture: Tip};`,
          );
        }),
      );
      const options = { out, files: [], programs: { "fabrika/counter": program } };
      await runNode(build(options));
      const before = await disk(snapshot(out));
      await disk(fs.writeFileString(file, source));
      const failed = await runNode(Effect.result(build(options)));
      expect(failed, "reachable input is checked even with files: []").toMatchObject(
        refused("compiler"),
      );
      expect(await disk(snapshot(out))).toEqual(before);
    });
  }

  law(
    "default discovery checks a view without publishing siblings and custom modules export program",
    async ({ name, label }) => {
      const { build } = await import("./build.ts");

      const parent = await home(),
        folder = join(parent, "owned"),
        view = join(folder, `${name}.tsx`),
        program = join(folder, "program.ts"),
        out = join(folder, "dist");

      await disk(
        Effect.gen(function* () {
          yield* fs.makeDirectory(folder);
          yield* fs.writeFileString(view, `export const label = ${JSON.stringify(label)};`);
          yield* fs.writeFileString(
            program,
            `export {counter as program} from ${JSON.stringify(resolve(import.meta.dirname, "../../../programs/counter/src/program.ts"))};`,
          );
          yield* fs.chmod(parent, 0o500);
        }),
      );

      try {
        const built = await runNode(
          build({ out, programs: { "fabrika/counter": program } }).pipe(
            Effect.provide(
              discovery([relative(resolve(import.meta.dirname, "../../../.."), view)]),
            ),
          ),
        );

        expect(built.programs["fabrika/counter"]?.hash).toMatch(/^[a-f0-9]{64}$/);
        // P16 replaces P12's loose view files: the one published file is the brain.
        expect(await disk(fs.readDirectory(out))).toEqual(["brain.mjs"]);
        // Discovery must still reach the real Compiler.
        const before = await disk(snapshot(out));
        await disk(fs.writeFileString(view, plants[1][1]));

        const failed = await runNode(
          Effect.result(build({ out, programs: { "fabrika/counter": program } })).pipe(
            Effect.provide(
              discovery([relative(resolve(import.meta.dirname, "../../../.."), view)]),
            ),
          ),
        );

        expect(failed, "default discovery must check its TSX inputs").toMatchObject(
          refused("compiler"),
        );
        expect(await disk(snapshot(out))).toEqual(before);
      } finally {
        await disk(fs.chmod(parent, 0o700));
      }
    },
  );
  law(
    "Compiler plant: calling compile without check publishes a skipped or impure rebuild",
    async ({ name }) => {
      const { build } = await import("./build.ts");

      const h = await home(),
        file = join(h, `${name}.tsx`),
        out = join(h, "dist");

      await disk(fs.writeFileString(file, clean));
      const options = { out, files: [file] };
      const good = await runNode(build(options));
      expect(good).toMatchObject({ build: expect.any(String) });
      const before = await disk(snapshot(out));
      expect(before.length).toBeGreaterThan(0);

      for (const [name, source] of plants) {
        await disk(fs.writeFileString(file, source));
        const failed = await runNode(Effect.result(build(options)));
        expect(failed, name).toMatchObject(refused("compiler"));
        expect(await disk(snapshot(out)), name).toEqual(before);
      }
    },
  );
  it('L5: the build refuses a view the Compiler reports on and publishes nothing, with or without "use no memo", and builds a clean one', async () => {
    const { build } = await import("./build.ts");

    const views = fc.record({
      // A component name: a capital, then the hex of a uuid.
      component: fc.uuid().map((id) => `V${id.replaceAll("-", "")}`),
      finding: fc.boolean(),
      directive: fc.boolean(),
    });

    await fc.assert(
      fc.asyncProperty(views, async ({ component, finding, directive }) => {
        try {
          const h = await home(),
            file = join(h, `${component}.tsx`),
            out = join(h, "dist");

          await disk(fs.writeFileString(file, clean));
          await runNode(build({ out, files: [file] }));
          const before = await disk(snapshot(out));

          const body = finding
            ? "const r = useRef(1); return <b>{r.current}</b>;"
            : "return <b>{p.text}</b>;";
          const view = `import {useRef} from "react"; export const ${component} = (p: {text: string}) => {${directive ? '"use no memo"; ' : ""}${body}}`;
          await disk(fs.writeFileString(file, view));
          const result = await runNode(Effect.result(build({ out, files: [file] })));

          if (finding) {
            expect(result, view).toMatchObject(refused("compiler"));
            expect(await disk(snapshot(out)), view).toEqual(before);
          } else {
            expect(result, view).toMatchObject({ _tag: "Success" });
          }
        } finally {
          await removeAll(homes.splice(0));
        }
      }),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 4, full: 8 }),
        examples: [
          [{ component: "Tip", finding: false, directive: true }],
          [{ component: "Tip", finding: true, directive: true }],
        ],
      },
    );
  });
  lawAfter(
    "sealed program plant: generated source must execute without host imports or ambient bindings",
    // The build takes nothing from the generated input, so it runs once; each run bundles its own copy.
    () =>
      runNode(
        Effect.scoped(
          Effect.gen(function* () {
            const { build } = yield* Effect.promise(() => import("./build.ts"));
            const built = yield* build({
              out: join(yield* fs.makeTempDirectoryScoped({ prefix: "p12-sealed-" }), "dist"),
            });
            expect(built.brain).toEqual(expect.any(String));
            // P40: the app's own selections build under qualified names, the core counter as `fabrika/counter`.
            expect(Rec.keys(built.programs).length).toBeGreaterThan(0);

            for (const key of Rec.keys(built.programs)) {
              expect(key, "one pack and one program segment").toMatch(
                /^[A-Za-z_][\w-]*\/[A-Za-z_][\w-]*$/,
              );
            }

            expect(built.programs["fabrika/counter"]).toMatchObject({
              hash: expect.any(String),
              source: expect.any(String),
            });
            expect(built.build.length).toBeGreaterThan(0);

            return built;
          }),
        ),
      ),
    async (built, { name }) => {
      // The native Worker entry may import cloudflare:workers. Its execution is checked on workerd.
      const file = join(await home(), `${name}.mjs`);
      await disk(fs.writeFileString(file, built.programs["fabrika/counter"]!.source));

      const bundle = await rolldown({
        input: file,
        platform: "browser",
        external: ["cloudflare:workers"],
      });

      try {
        const generated = await bundle.generate({ format: "esm" });
        expect(
          Arr.some(generated.output, (o) => o.type === "chunk" && o.exports.includes("default")),
        ).toBe(true);
      } finally {
        await bundle.close();
      }
    },
  );
  law(
    "discovery keeps program TSX and leaves out test files and installed dependencies",
    async ({ name }) => {
      const { build } = await import("./build.ts");

      const folder = await home(),
        out = join(folder, "dist"),
        root = resolve(import.meta.dirname, "../../../.."),
        good = join(folder, `${name}.tsx`),
        test = join(folder, `${name}.test.tsx`),
        dependency = join(folder, "node_modules", `${name}.tsx`);

      await disk(
        Effect.gen(function* () {
          yield* fs.makeDirectory(join(folder, "node_modules"));
          yield* fs.writeFileString(good, clean);
          yield* fs.writeFileString(test, "this is invalid TSX");
          yield* fs.writeFileString(dependency, "this is invalid TSX");
        }),
      );
      const seen = { calls: 0 };

      const built = await runNode(
        build({ out }).pipe(
          Effect.provide(
            discovery(
              Arr.map([good, test, dependency], (file) => relative(root, file)),
              seen,
            ),
          ),
        ),
      );

      expect(seen.calls, "default discovery ran").toBeGreaterThan(0);
      expect(built.brain).toBe(join(out, "brain.mjs"));
      expect((await disk(fs.readFileString(built.brain))).length).toBeGreaterThan(0);
      // Plant: the same good file, refused, still fails through discovery.
      await disk(fs.writeFileString(good, plants[0][1]));

      const failed = await runNode(
        Effect.result(build({ out })).pipe(Effect.provide(discovery([relative(root, good)]))),
      );

      expect(failed).toMatchObject(refused("compiler"));
    },
  );
  law(
    "discovery asks for the files sources.ts names, so the build and its filter never name different folders",
    async () => {
      const { build } = await import("./build.ts");
      const { sourceFiles } = await import("./sources.ts");

      const folder = await home(),
        seen: { calls: number; asked: Array<PathFilter.Input> } = { calls: 0, asked: [] };

      await runNode(build({ out: join(folder, "dist") }).pipe(Effect.provide(discovery([], seen))));

      expect(seen.asked, "default discovery asked once").toHaveLength(1);

      const asked = PathFilter.fromInput(seen.asked[0] ?? []);
      // Folders of this repo, its look-alikes, the old name, and the two kinds of folder the lint skips.
      const folderName = fc.constantFrom(
        "fabrika",
        "kalfa",
        "next",
        "fabrikalfa",
        "fabrikas",
        "node_modules",
        ".hidden",
        "src",
      );
      const file = fc.constantFrom("a.tsx", "a.ts", ".a.tsx", "a.test.tsx", "a.tsx.map");
      const drawn = fc.tuple(folderName, fc.array(folderName, { maxLength: 3 }), file);

      fc.assert(
        fc.property(drawn, ([top, below, name]) => {
          const path = [top, ...below, name].join("/");

          expect(PathFilter.excludes(asked, path), path).toBe(
            PathFilter.excludes(sourceFiles, path),
          );
        }),
        { seed: 3503, numRuns: runsFor({ fast: 300, full: 1500 }) },
      );
    },
  );
  law(
    "discovery plant: a disk failure is a typed BuildError and preserves the last good file",
    async ({ label }) => {
      const { build } = await import("./build.ts");

      const folder = await home(),
        out = join(folder, "dist");

      await disk(
        Effect.gen(function* () {
          yield* fs.makeDirectory(out);
          yield* fs.writeFileString(join(out, "brain.mjs"), label);
        }),
      );
      const before = await disk(snapshot(out));
      let calls = 0;

      const failing = Layer.effect(
        FileSystem.FileSystem,
        Effect.map(FileSystem.FileSystem, (fs) => ({
          ...fs,
          glob: () => {
            calls++;

            return Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "glob",
                description: "planted discovery disk failure",
              }),
            );
          },
        })),
      );

      // Effect.result catches typed failures only. A defect escapes this law.
      const result = await runNode(Effect.result(build({ out })).pipe(Effect.provide(failing)));
      expect(calls).toBeGreaterThan(0);
      expect(result).toMatchObject(refused("read"));
      expect(await disk(snapshot(out))).toEqual(before);
    },
  );
});

// P14 slice 2, fabrika/ (ticket 828): law L18 of the approved plan, on the app's real entry. The shape it
// holds `build.ts` to: the app's build passes libfabrika's `tab` option, `src/entry/browser.tsx` with
// three stylesheets in order (Manti's styles, the design package's tokens, Tuval's own), so the built
// tables carry `/index.html` as text/html and `/window.js` as text/javascript, each with the SHA-256 of
// its body, and the tab's script names no Node module. A failed build keeps the last good output.
//
// The walk: each attempt is chosen from the current output. With nothing published yet it builds; after
// a good build it builds again or plants one disk failure (discovery, or the publication's write), and
// the law reads the result against the last good bytes.
describe("P14 slice 2, L18: the app's build carries the tab", () => {
  const sha = (text: string) =>
    Digest.Digest.use((digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(text)),
    ).pipe(Effect.provide(Digest.layerWebCrypto));

  const failing = (method: "glob" | "writeFileString") =>
    Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (fs) => ({
        ...fs,
        [method]: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method,
              description: `planted ${method} failure`,
            }),
          ),
      })),
    );

  it(
    "generated build attempts: the page and the script ride in the tables with their hashes and types, and a failure keeps the last good output",
    { timeout: 900_000 },
    () =>
      runNode(
        Effect.scoped(
          Effect.gen(function* () {
            const { build } = yield* Effect.promise(() => import("./build.ts"));

            // A custom property the design package's own token sheet declares.
            const token = /(--[a-z][a-z0-9-]*)\s*:/.exec(
              yield* fs.readFileString(
                resolve(import.meta.dirname, "../../../packages/fabrika-design/src/tokens.css"),
              ),
            )![1]!;

            /** The tab's checks, held by every real build. */
            const holdsTheTab = Effect.fnUntraced(function* (built: Built) {
              const page = built.assets["/index.html"];
              const script = built.assets["/window.js"];
              expect(page, "/ serves the page").toBeDefined();
              expect(script, "/window.js serves the script").toBeDefined();
              expect(page!.type).toBe("text/html; charset=utf-8");
              expect(script!.type).toBe("text/javascript; charset=utf-8");
              expect(page!.hash).toBe(yield* sha(page!.body));
              expect(script!.hash).toBe(yield* sha(script!.body));
              expect(page!.body, "the page loads the script").toContain("/window.js");
              expect(script!.body, "the tab bundle names no Node module").not.toMatch(
                /["'`]node:[a-z]/,
              );
              // Manti's defaults precede our token mapping (tier-1-detail.md, Styling).
              const styles = Arr.map(
                [...Str.matchAll(/<style>([\s\S]*?)<\/style>/g)(page!.body)],
                (m) => m[1]!,
              );
              expect(styles, "the tab's three stylesheets").toHaveLength(3);
              expect(styles[1], "the design package's tokens follow Manti's styles").toContain(
                token,
              );
            });

            // Every run's first build has the same input and the same bytes, so it is built once, for real, into a
            // fresh folder with no output yet, and each run's first pick copies it.
            const first = yield* fs.makeTempDirectoryScoped({ prefix: "p14-first-" });
            const shared = join(first, "dist");
            const original = yield* build({ out: shared });
            yield* holdsTheTab(original);
            // So the copy is the whole publication: nothing is left beside the output.
            expect(yield* fs.readDirectory(first), "the build leaves nothing beside out").toEqual([
              "dist",
            ]);
            const published = yield* snapshot(shared);

            const seen = { built: 0, failed: 0 };
            yield* Effect.promise(() =>
              fc.assert(
                fc.asyncProperty(fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), (picks) =>
                  runNode(
                    Effect.scoped(
                      Effect.gen(function* () {
                        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "p14-build-" });

                        const out = join(folder, "dist");
                        let good: Snapshot | null = null;

                        for (const pick of picks) {
                          const moves =
                            good === null
                              ? (["build"] as const)
                              : (["build", "glob", "writeFileString", "compiler"] as const);

                          const move = moves[pick % moves.length]!;

                          if (good === null) {
                            // The first build, played with the shared build's bytes.
                            yield* fs.copy(shared, out);
                            seen.built++;
                            good = yield* snapshot(out);
                            expect(good, "the copy is the first build's whole publication").toEqual(
                              published,
                            );
                            expect(
                              yield* sha(yield* fs.readFileString(join(out, "brain.mjs"))),
                            ).toBe(original.build);
                            continue;
                          }

                          if (move !== "build") {
                            const source = join(folder, "view.tsx");

                            if (move === "compiler") {
                              yield* fs.writeFileString(
                                source,
                                `export const View = () => <p>{Date.now() + ${pick}}</p>;`,
                              );
                            }

                            const attempt =
                              move === "compiler"
                                ? build({ out, files: [source] })
                                : build({ out }).pipe(Effect.provide(failing(move)));

                            const result = yield* Effect.result(attempt);
                            seen.failed++;
                            expect(result).toMatchObject({
                              _tag: "Failure",
                              failure: { _tag: "BuildError" },
                            });

                            if (move === "compiler") {
                              expect(result).toMatchObject(refused("compiler"));
                            }

                            expect(
                              yield* snapshot(out),
                              `a ${move} failure changed the published output`,
                            ).toEqual(good);
                            continue;
                          }

                          yield* holdsTheTab(yield* build({ out }));
                          seen.built++;
                          good = yield* snapshot(out);
                        }
                      }),
                    ),
                  ),
                ),
                { seed: 119120, numRuns: runsFor({ fast: 3, full: 30 }) },
              ),
            );
            expect(seen.built).toBeGreaterThan(0);
            expect(seen.failed).toBeGreaterThan(0);
          }),
        ),
      ),
  );
});
