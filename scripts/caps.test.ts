import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  readdirSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, matchesGlob, resolve, relative, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { testConfig } from "../vitest.config.ts";

const root = resolve(import.meta.dirname, "..");
const options = { seed: 325, numRuns: 4 };
const configUrl = pathToFileURL(join(root, "vitest.config.ts")).href;
// A compiler name no process has, so the laptop wait in typecheck.ts never holds up a law whose
// subject is something else, even while a real tsgo runs on the machine.
const idle = "tc-idle-compiler";

const load = `
if (process.env.TEST_NODE_VERSION) {
  Object.defineProperty(process, 'version', {value: 'v' + process.env.TEST_NODE_VERSION});
  Object.defineProperty(process.versions, 'node', {value: process.env.TEST_NODE_VERSION});
}
process.argv = ['node', process.env.TEST_PROGRAMMATIC === '1' ? 'example.mjs' : 'vitest', ...JSON.parse(process.env.TEST_ARGS)];
const {default: config} = await import(process.env.TEST_CONFIG ?? ${JSON.stringify(configUrl)});
const {testConfig: shared} = await import(${JSON.stringify(configUrl)});
const {Shards} = await import(${JSON.stringify(pathToFileURL(join(root, "vitest.shards.ts")).href)});
const base = typeof config === 'function' ? await config({command: 'serve', mode: 'test'}) : config;
const {resolveConfig} = await import(${JSON.stringify(pathToFileURL(createRequire(import.meta.resolve("vitest/package.json")).resolve("vite")).href)});
if (process.env.TEST_NODE_MISSING === '1') Object.defineProperty(process.versions, 'node', {value: undefined});
const value = process.env.TEST_IMPORT_ONLY === '1' ? base : await resolveConfig({...base, configFile: false}, 'serve', 'test');
if (process.env.TEST_SETUP === '1') {
  // A setup path under the root (vitest.shared.ts gives an absolute one) is read from the stand-in root when one is given.
  for (const file of [value.test.setupFiles ?? []].flat()) await import(new URL(file.startsWith(${JSON.stringify(`${root}/`)}) ? file.slice(${JSON.stringify(`${root}/`)}.length) : file, process.env.TEST_SETUP_ROOT ?? ${JSON.stringify(pathToFileURL(`${root}/`).href)}));
}
console.log(JSON.stringify({workers: value.test.maxWorkers, home: process.env.FABRIKA_HOME ?? null,
  personHome: process.env.HOME ?? null,
  testTimeout: value.test.testTimeout, hookTimeout: value.test.hookTimeout,
  shared,
  sharedTimeouts: [shared?.test?.testTimeout, shared?.test?.hookTimeout],
  setupFiles: value.test.setupFiles, sequencer: value.test.sequence?.sequencer === Shards,
  forceRerunTriggers: value.test.forceRerunTriggers, include: value.test.include}));
`;

// The probe loads the whole config in a fresh node process, so each one pays for the import: one compile
// cache for the file keeps the second probe on from compiling it again.
const compileCache = mkdtempSync(join(tmpdir(), "caps-compile-"));

afterAll(() => {
  rmSync(compileCache, { recursive: true, force: true });
});

// The laptop's limits are what these laws probe, so a probe is no cloud box unless a law says so (the box that runs them sets CLAUDE_CODE_REMOTE).
const probeEnv = (args: string[], env: Record<string, string | undefined>) => ({
  ...process.env,
  CI: undefined,
  CLAUDE_CODE_REMOTE: undefined,
  TYPESAFE_API_KEY: undefined,
  NODE_COMPILE_CACHE: process.env.NODE_V8_COVERAGE ? undefined : compileCache,
  TEST_ARGS: JSON.stringify(args),
  ...env,
});

const probe = (cwd: string, args: string[], env: Record<string, string | undefined> = {}) =>
  spawnSync(process.execPath, ["--input-type=module", "-e", load], {
    cwd,
    encoding: "utf8",
    timeout: 5_000,
    env: probeEnv(args, env),
  });

interface Probed {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const probeAsync = (cwd: string, args: string[], env: Record<string, string | undefined>) =>
  new Promise<Probed>((done) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", load], {
      cwd,
      timeout: 5_000,
      env: probeEnv(args, env),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => done({ status, stdout, stderr }));
  });

/** The most probes alive at once: the same cap `FABRIKA_MAX_WORKERS` puts on test workers. */
const PARALLEL = 3;

/**
 * The probes of one law run side by side, `PARALLEL` at a time, and answer in the order they were asked.
 * Each probe is the same process `probe` starts, so a law that waits for many reads the same answers
 * in the time of a few.
 */
const probeAll = async (
  cwd: string,
  asked: readonly { readonly args: string[]; readonly env?: Record<string, string | undefined> }[],
) => {
  const answers: Probed[] = [];
  let next = 0;

  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, asked.length) }, async () => {
      while (next < asked.length) {
        const index = next++;
        const one = asked[index]!;
        answers[index] = await probeAsync(cwd, one.args, one.env ?? {});
      }
    }),
  );

  return answers;
};

const freshHomes = (stdout: string, temp: string, inherited: string[]) => {
  const got = JSON.parse(stdout);
  expect(got.home).not.toBe(got.personHome);

  for (const path of [got.home, got.personHome]) {
    expect(typeof path).toBe("string");
    const child = relative(temp, path);
    expect(child.length).toBeGreaterThan(0);
    expect(child.startsWith("..") || isAbsolute(child)).toBe(false);
    expect(inherited).not.toContain(path);
    expect(readdirSync(path)).toEqual([]);
  }

  expect(Buffer.byteLength(join(got.home, "host", "sock"))).toBeLessThan(103);
};

describe("T325 K9 machine caps, today's tooling", () => {
  // pinned: T377, string-only imports left testConfig without a real consumer.
  // Plant: import a different config in the child with one shared setting changed.
  it("pinned: T377 child loads the parent's shared config", () => {
    const ran = probe(root, ["run", "--maxWorkers=1", "scripts/caps.test.ts"]);
    expect(ran.status, ran.stderr).toBe(0);
    expect(JSON.parse(ran.stdout).shared).toEqual(JSON.parse(JSON.stringify(testConfig)));
  });

  // Vitest reads a config only from the folder it starts in (vitest 5.0.5's findConfigFile), so a
  // run started in `.agents/` got its 5 s default limit, not the 60 s above: 9 to 12 false
  // timeouts in catchup.test.ts on 2026-11-11. Plant: delete `.agents/vitest.config.ts`.
  it("scenario: a run started in .agents/ refuses before any test and names the root", () => {
    const ran = spawnSync(
      process.execPath,
      [
        join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs"),
        "run",
        "--maxWorkers=1",
        "skills/lead/scripts/botpush.test.ts",
      ],
      {
        cwd: join(root, ".agents"),
        encoding: "utf8",
        timeout: 30_000,
        env: { ...process.env, CI: undefined, CLAUDE_CODE_REMOTE: undefined },
      },
    );
    expect(ran.status).not.toBe(0);
    expect(ran.stderr).toContain("Run vitest from the repo root, not .agents/");
    expect(ran.stdout + ran.stderr).not.toMatch(/Test Files/);
  });

  // No domain Schema for runtime versions. Plant: omit the check or refuse CI too.
  it("R5 refuses mismatched or missing local Node versions and lets CI run", () => {
    const pinned = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).engines?.node;
    expect(pinned).toBe("26.13.0");
    const cache = mkdtempSync(join(tmpdir(), "caps-compile-"));

    try {
      fc.assert(
        fc.property(fc.tuple(fc.integer({ min: 20, max: 30 }), fc.nat({ max: 30 }), fc.nat({ max: 30 })), (parts) => {
          const different = parts.join(".") === pinned ? `${parts[0]}.0.99` : parts.join(".");

          for (const version of [pinned, different, undefined]) {
            for (const ci of [undefined, "1"]) {
              const ran = probe(root, ["run", "--maxWorkers=1", "scripts/caps.test.ts"], {
                CI: ci,
                NODE_COMPILE_CACHE: process.env.NODE_V8_COVERAGE ? undefined : cache,
                TEST_NODE_VERSION: version,
                TEST_NODE_MISSING: version === undefined ? "1" : undefined,
              });
              const refused = !ci && version !== pinned;
              expect(ran.status, ran.stderr).toBe(refused ? 1 : 0);

              if (refused) {
                const lines = ran.stderr.split("\n").filter((line) => line.includes("Local test run refused"));
                expect(lines).toHaveLength(1);
                expect(lines[0]).toContain(version === undefined ? process.version : `v${version}`);
                expect(lines[0]).toContain(`v${pinned}`);
                expect(lines[0]).toContain(`volta run --node ${pinned}`);
              }
            }
          }
        }),
        {
          ...options,
          seed: 119120,
          numRuns: 5,
          endOnFailure: true,
          examples: [[[26, 13, 1]], [[26, 0, 0]]],
        },
      );
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
    // Each run starts real child Vitest processes: 15.2 to 18.5 s of CI's 60 s limit at this count.
  }, 180_000);

  // Plant: apply the Node pin, the refusal of a broad run or the worker cap in a box, or read a marker that is not `true`.
  it("a cloud box keeps the Node pin, the refusal of a broad run and the worker cap off, and a stray marker keeps them", () => {
    const limited: ReadonlyArray<readonly [string[], Record<string, string | undefined>]> = [
      [["run", "--maxWorkers=1", "scripts/caps.test.ts"], { TEST_NODE_VERSION: "20.0.0" }],
      [["run", "--maxWorkers=1", "scripts"], {}],
      [["run", "--maxWorkers=64", "scripts/caps.test.ts"], {}],
    ];

    for (const [args, env] of limited) {
      const stray = probe(root, args, { ...env, CLAUDE_CODE_REMOTE: "1" });
      expect(stray.status, `${args.join(" ")}: ${stray.stderr}`).toBe(1);

      // The marker is read with the platform, so it is a cloud box only on Linux.
      if (process.platform === "linux") {
        const box = probe(root, args, { ...env, CLAUDE_CODE_REMOTE: "true" });
        expect(box.status, `${args.join(" ")}: ${box.stderr}`).toBe(0);
      }
    }
  }, 60_000);

  // R4 finding 4. With no lock named, every shell gets the same system file, whatever its TMPDIR.
  // The program runs here, in the test process, on its test layers: TMPDIR is set both in this
  // process's environment and in the config's, and the law reads the path the lock was handed.
  // Nothing takes the person's real lock or waits behind a real typecheck (ticket 1008). Ticket 766
  // changed this body from a stand-in python3 that printed the exported path; the lead checked by
  // hand that the change is no loosening (.kalfa/quests/port-typecheck-PLAN.md, "Laws").
  // Plant: default the lock to a file under os.tmpdir().
  it("R4 gives every shell one fixed lock file, whatever its TMPDIR", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[a-z]{2,8}$/), async (suffix) => {
        const dir = mkdtempSync(join(tmpdir(), "tc-r4-"));
        const before = process.env["TMPDIR"];

        try {
          const temp = join(dir, suffix);
          mkdirSync(temp);
          process.env["TMPDIR"] = temp;
          // Imported here, so the other caps laws in this file run while the port is missing.
          const { programOnTestLayers } = await import("./typecheck/test-helper.ts");
          const ran = await programOnTestLayers({ TMPDIR: temp, PATH: process.env["PATH"] ?? "" });
          expect(ran).toEqual({ code: 0, paths: ["/tmp/fabrika-typecheck.lock"] });
        } finally {
          if (before === undefined) {
            delete process.env["TMPDIR"];
          } else {
            process.env["TMPDIR"] = before;
          }

          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { ...options, seed: 119120, numRuns: 2 },
    );
  });

  // R4 findings 4 and 7. Process order and temp roots have no domain Schema. Each law names a lock
  // file of its own: on the machine's real one, a real typecheck that arrives mid-law takes the lock
  // when compiler a lets go, and b waits out the whole compile (ticket 1008).
  // Plants: put the lock under TMPDIR; never recover a lock after its owner is killed.
  for (const [ended, title] of [
    ["alive", "shares the typecheck lock across temp roots"],
    ["group", "recovers a killed typecheck holder"],
    ["wrapper", "keeps the compiler lock after its wrapper dies"],
  ] as const) {
    it(`R4 ${title}`, async () => {
      await fc.assert(
        fc.asyncProperty(fc.stringMatching(/^[a-z]{2,8}$/), async (suffix) => {
          const dir = mkdtempSync(join(tmpdir(), "tc-r4-"));
          const children: ChildProcess[] = [];

          try {
            const bin = join(dir, "bin"),
              events = join(dir, "events");
            mkdirSync(bin);
            writeFileSync(events, "");
            writeFileSync(
              join(dir, "compiler.mjs"),
              `import {appendFileSync, existsSync} from 'node:fs';
if (process.argv.includes('patch')) process.exit(0);
appendFileSync(process.env.TEST_EVENTS, 'start '+process.env.TEST_ID+'\\n');
setInterval(() => { if (existsSync(process.env.TEST_RELEASE)) process.exit(0); }, 10);
`,
            );

            for (const command of ["pnpm", "tsgo", "effect-tsgo"]) {
              writeFileSync(
                join(bin, command),
                `#!/bin/sh\nexec '${process.execPath}' '${join(dir, "compiler.mjs")}' "$@"\n`,
                { mode: 0o755 },
              );
            }

            const start = (id: string, temp: string) => {
              mkdirSync(temp, { recursive: true });
              const child = spawn(process.execPath, [join(root, "scripts/typecheck.ts")], {
                cwd: root,
                detached: true,
                stdio: ["ignore", "ignore", "pipe"],
                env: {
                  ...process.env,
                  PATH: `${bin}:${process.env.PATH}`,
                  TMPDIR: temp,
                  FABRIKA_TYPECHECK_LOCK: join(dir, "typecheck.lock"),
                  FABRIKA_TYPECHECK_COMPILER: idle,
                  TEST_EVENTS: events,
                  TEST_ID: id,
                  TEST_RELEASE: join(dir, `release-${id}`),
                  TYPESAFE_API_KEY: undefined,
                },
              });
              children.push(child);
              child.stderr!.on("data", (chunk: Buffer) => {
                said.set(id, (said.get(id) ?? "") + chunk.toString());
              });
              return child;
            };
            // What each wrapper wrote to stderr. The waiting line, 1419's, is the sign that a
            // wrapper has started and found the lock held (ticket 766, see below).
            const said = new Map<string, string>();
            const until = async (test: () => boolean) => {
              const end = Date.now() + 3_000;

              while (!test() && Date.now() < end) {
                await new Promise((r) => setTimeout(r, 20));
              }

              expect(test(), readFileSync(events, "utf8")).toBe(true);
            };
            const temp = join(dir, suffix),
              first = start("a", temp);
            await until(() => readFileSync(events, "utf8").includes("start a"));

            if (ended !== "alive") {
              process.kill(ended === "group" ? -first.pid! : first.pid!, "SIGKILL");
              await until(() => first.signalCode !== null);
            }

            const second = start("b", ended === "group" ? temp : join(dir, `${suffix}-other`));

            if (ended !== "group") {
              // Ticket 766: a fixed 250 ms pause here passed with no lock at all once the wrapper
              // became node, which reaches its first command about 600 ms after it starts (measured
              // in a Linux box, 2026-11-16). So the law waits until b says it waits, or its compiler
              // starts, whichever comes first.
              await until(
                () =>
                  (said.get("b") ?? "").startsWith("typecheck: waiting for ") ||
                  readFileSync(events, "utf8").includes("start b"),
              );
              expect(readFileSync(events, "utf8"), "two fake compilers overlapped").toBe("start a\n");
              writeFileSync(join(dir, "release-a"), "");

              if (ended === "alive") {
                await until(() => first.exitCode !== null);
              }
            }

            await until(() => readFileSync(events, "utf8").includes("start b"));
            writeFileSync(join(dir, "release-b"), "");
            await until(() => second.exitCode !== null);
            expect(second.exitCode).toBe(0);
          } finally {
            for (const child of children) {
              try {
                if (child.pid) {
                  process.kill(-child.pid, "SIGKILL");
                }
              } catch {
                /* Already reaped. */
              }
            }

            rmSync(dir, { recursive: true, force: true });
          }
        }),
        { ...options, seed: 119120, numRuns: 2, endOnFailure: true },
      );
    });
  }

  // R4 finding 8. Plant: inherit the whole temp-root length into a socket home.
  it("R4 bounds generated home bytes even under long temp roots", () => {
    fc.assert(
      fc.property(fc.integer({ min: 104, max: 180 }), (length) => {
        const dir = mkdtempSync(join(tmpdir(), "fh-r4-"));
        let generated: string | undefined;

        try {
          const temp = join(dir, "x".repeat(length));
          mkdirSync(temp);
          const ran = probe(root, ["run", "scripts/caps.test.ts"], {
            TMPDIR: temp,
            FABRIKA_HOME: undefined,
            TEST_SETUP: "1",
          });
          expect(ran.status, ran.stderr).toBe(0);
          generated = JSON.parse(ran.stdout).home;
          expect(typeof generated).toBe("string");
          expect(Buffer.byteLength(generated!)).toBeLessThan(103);
          expect(existsSync(generated!)).toBe(true);
        } finally {
          if (generated) {
            rmSync(generated, { recursive: true, force: true });
          }

          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { ...options, numRuns: 2 },
    );
  });

  // R4 finding 5. CLI spellings have no domain Schema. Plant: compare a percentage as a number.
  it("R4 enforces the cap on every maxWorkers spelling", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({ cap: fc.integer({ min: 1, max: 3 }), percent: fc.integer({ min: 1, max: 250 }) }),
        async ({ cap, percent }) => {
          const counts = spawnSync(process.execPath, ["-p", "require('node:os').availableParallelism()"], {
            encoding: "utf8",
          });
          const cpus = Number(counts.stdout);
          const resolved = Math.max(1, Math.min(cpus, Math.round((percent / 100) * cpus)));

          const asked = (
            [
              [`${percent}%`, resolved],
              [` ${percent}.5% `, resolved],
              ["100%", cpus],
              ["1%", Math.max(1, Math.round(cpus / 100))],
              [String(cap + 1), cap + 1],
              ["1", 1],
            ] as const
          ).flatMap(([value, count]) =>
            [
              [`--maxWorkers=${value}`],
              ["--maxWorkers", value],
              [`--max-workers=${value}`],
              ["--max-workers", value],
            ].map((args) => ({ args, count })),
          );

          const answers = await probeAll(
            root,
            asked.map(({ args }) => ({
              args: ["run", ...args, "scripts/caps.test.ts"],
              env: { FABRIKA_MAX_WORKERS: String(cap) },
            })),
          );

          for (const [index, { args, count }] of asked.entries()) {
            const ran = answers[index]!;
            expect(ran.status, `${args.join(" ")} resolved to ${count} with cap ${cap}: ${ran.stderr}`).toBe(
              count > cap ? 1 : 0,
            );

            if (count <= cap) {
              expect(JSON.parse(ran.stdout).workers).toBe(count);
            }
          }
        },
      ),
      { ...options, numRuns: 2 },
    );
    // Each run starts real child Vitest processes: 15.2 to 18.5 s of CI's 60 s limit at this count.
  }, 180_000);

  // R4 finding 6. Plants: trust any positional filter, omit untracked or staged files,
  // compare two endpoints, or use a matcher which skips hidden path segments.
  it("R4 covers broad filters and Vitest's changed-file classes", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{2,8}$/), (suffix) => {
        const dir = mkdtempSync(join(tmpdir(), "caps-git-"));

        try {
          const git = (...args: string[]) => {
            const ran = spawnSync("git", ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid", ...args], {
              cwd: dir,
              encoding: "utf8",
            });
            expect(ran.status, ran.stderr).toBe(0);
          };
          const put = (file: string, text: string) => {
            mkdirSync(dirname(join(dir, file)), { recursive: true });
            writeFileSync(join(dir, file), text);
          };
          git("init", "-q");
          put("pnpm-lock.yaml", "base");
          git("add", ".");
          git("commit", "-qm", "base");
          git("update-ref", "refs/remotes/origin/main", "HEAD");

          for (const filter of [".", "test", "./", dir]) {
            const ran = probe(dir, ["run", filter]);
            expect(ran.status, `broad filter ${filter}`).toBe(1);
            expect(ran.stderr).toContain(`'${filter}' is not one test file`);
            expect(ran.stderr).toContain("pnpm exec vitest run --maxWorkers=1 <test file>");
          }

          // T375: skill paths follow imports instead of forcing every test to rerun.
          for (const [path, refused] of [
            [`fixtures/.${suffix}/input.ts`, true],
            [`.agents/skills/${suffix}/SKILL.md`, false],
            [`.claude/skills/${suffix}/SKILL.md`, false],
          ] as const) {
            put(path, "untracked");
            expect(probe(dir, ["run", "--changed"]).status, `untracked ${path}`).toBe(refused ? 1 : 0);
            rmSync(join(dir, path));
          }

          put("pnpm-lock.yaml", "staged");
          git("add", "pnpm-lock.yaml");
          put("pnpm-lock.yaml", "base");
          expect(probe(dir, ["run", "--changed"]).status, "staged change canceled by working copy").toBe(1);
          git("restore", "--staged", "pnpm-lock.yaml");
          // Both branches independently write equal bytes. Three-dot still sees our commit.
          git("checkout", "-qb", "other");
          put("pnpm-lock.yaml", suffix);
          git("add", ".");
          git("commit", "-qm", "other");
          git("update-ref", "refs/remotes/origin/main", "HEAD");
          git("checkout", "--detach", "HEAD^");
          put("pnpm-lock.yaml", suffix);
          git("add", ".");
          git("commit", "-qm", "ours");
          expect(probe(dir, ["run", "--changed=origin/main"]).status, "equal divergent changes").toBe(1);
          // Main alone changed a trigger. Our branch only changes ordinary source.
          git("checkout", "--detach", "HEAD^");
          put("plain.ts", suffix);
          git("add", ".");
          git("commit", "-qm", "source");
          expect(probe(dir, ["run", "--changed=origin/main"]).status, "main-only trigger must not refuse").toBe(0);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { ...options, numRuns: 2 },
    );
  });

  // Plant: let a path after `--since-last-run` pass as the flag's value, which leaves no filter.
  it("R4 refuses a path put after --since-last-run, and takes the flag after the paths", () => {
    const after = probe(root, ["run", "--since-last-run", "scripts/caps.test.ts"]);
    expect(after.status, after.stderr).toBe(1);
    expect(after.stderr).toContain("put --since-last-run after the test files");

    const last = probe(root, ["run", "scripts/caps.test.ts", "--since-last-run"]);
    expect(last.status, last.stderr).toBe(0);

    const spelledOut = probe(root, ["run", "scripts/caps.test.ts", "--since-last-run=true"]);
    expect(spelledOut.status, spelledOut.stderr).toBe(0);

    // Vitest reads the string "false" as on, so it cannot pass as an off switch.
    const off = probe(root, ["run", "scripts/caps.test.ts", "--since-last-run=false"]);
    expect(off.status, off.stderr).toBe(1);
    expect(off.stderr).toContain("use --no-since-last-run to turn it off");
  });

  // R4 finding 9. Plant: export a callback, or run the person's guard while merely importing.
  it("R4 keeps the default config usable by mergeConfig and object spreads", () => {
    fc.assert(
      fc.property(fc.constantFrom("merge", "spread", "p10"), (form) => {
        const dir = mkdtempSync(join(tmpdir(), "caps-export-"));

        try {
          const wrapper = join(dir, "config.mjs");
          writeFileSync(
            wrapper,
            form === "p10"
              ? `export {default} from ${JSON.stringify(pathToFileURL(join(root, "fixtures/next/p10/vitest.config.ts")).href)};`
              : `import base from ${JSON.stringify(configUrl)};\nimport {mergeConfig} from ${JSON.stringify(import.meta.resolve("vitest/config"))};\nexport default ${form === "merge" ? "mergeConfig(base, {test: {includeTaskLocation: true}})" : '{...base, test: {...base.test, include: ["one.test.ts"]}}'};`,
          );

          for (const args of [[], ["run"]]) {
            const imported = probe(root, args, {
              TEST_CONFIG: pathToFileURL(wrapper).href,
              TEST_IMPORT_ONLY: "1",
            });
            expect(imported.status, imported.stderr).toBe(0);
            expect(JSON.parse(imported.stdout).testTimeout).toBe(60_000);
          }

          const programmatic = probe(root, [], {
            TEST_CONFIG: pathToFileURL(wrapper).href,
            TEST_PROGRAMMATIC: "1",
          });
          expect(programmatic.status, programmatic.stderr).toBe(0);
          const ran = probe(root, ["run", "scripts/caps.test.ts"], {
            TEST_CONFIG: pathToFileURL(wrapper).href,
          });
          expect(ran.status, ran.stderr).toBe(0);
          const got = JSON.parse(ran.stdout);
          expect(got.testTimeout).toBe(60_000);
          expect(got.setupFiles).toContain(join(root, "scripts/vitest.setup.ts"));
          expect(got.sequencer).toBe(true);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
        // pinned: T325 R4, the default callback broke all three existing caller shapes.
      }),
      { ...options, examples: [["merge"], ["spread"], ["p10"]] },
    );
  });

  // Plant: replace the env cap with 3.
  it("uses FABRIKA_MAX_WORKERS, defaults to three, and refuses invalid counts", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), (n) => {
        for (const [setting, count] of [
          [String(n), n],
          [undefined, 3],
        ] as const) {
          const ran = probe(root, ["run", "scripts/caps.test.ts"], { FABRIKA_MAX_WORKERS: setting });
          expect(ran.status, ran.stderr).toBe(0);
          expect(JSON.parse(ran.stdout).workers).toBe(count);
        }

        for (const requested of [1, n + 1]) {
          const ran = probe(root, ["run", `--maxWorkers=${requested}`, "scripts/caps.test.ts"], {
            FABRIKA_MAX_WORKERS: String(n),
          });
          expect(ran.status, ran.stderr).toBe(requested > n ? 1 : 0);
          expect(
            requested > n ? ran.stderr.includes("FABRIKA_MAX_WORKERS") : JSON.parse(ran.stdout).workers === requested,
          ).toBe(true);
        }

        for (const setting of ["0", "-1", "1.5", "garbage"]) {
          expect(probe(root, ["run", "scripts/caps.test.ts"], { FABRIKA_MAX_WORKERS: setting }).status).not.toBe(0);
        }
      }),
      options,
    );
    // Each run starts real child Vitest processes: 15.2 to 18.5 s of CI's 60 s limit at this count.
  }, 180_000);

  // Plant: allow a force trigger to turn local --changed into a full run. This loads the real
  // config only. It never starts a broad Vitest process, even if the guard is broken.
  it("refuses local broad runs after force triggers, names its reason and a narrow command, and leaves CI alone", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          trigger: fc.constantFrom("pnpm-lock.yaml", "tsconfig.base.json", "fixtures/toy/input.txt"),
          form: fc.constantFrom("--changed=origin/main", "--changed", "--changed", "--changed=origin/main"),
        }),
        async ({ trigger, form }) => {
          const dir = mkdtempSync(join(tmpdir(), "caps-"));

          try {
            const git = (...args: string[]) => {
              const ran = spawnSync(
                "git",
                ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid", ...args],
                { cwd: dir, encoding: "utf8" },
              );
              expect(ran.status, ran.stderr).toBe(0);
            };
            git("init", "-q");
            writeFileSync(join(dir, "base"), "base");
            git("add", "base");
            git("commit", "-qm", "base");
            git("update-ref", "refs/remotes/origin/main", "HEAD");
            mkdirSync(dirname(join(dir, trigger)), { recursive: true });
            writeFileSync(join(dir, trigger), "changed");
            git("add", trigger);

            // The probes of one staged state run side by side: each loads the whole config in a process of its own.
            const forms = [["run"], ["run", form], ["run", "--changed", "origin/main"]];

            const answers = await probeAll(dir, [
              ...forms.flatMap((args) => [{ args }, { args, env: { CI: "1" } }]),
              { args: ["run", "scripts/caps.test.ts"] },
            ]);

            for (const [index, args] of forms.entries()) {
              const ran = answers[index * 2]!;
              expect(ran.status).not.toBe(0);
              expect(ran.stderr).toContain("pnpm exec vitest run --maxWorkers=1 <test file>");
              expect(ran.stderr).toContain(
                args.length === 1 ? "no test file was given" : `would select every test, because ${trigger}`,
              );
              expect(answers[index * 2 + 1]!.status).toBe(0);
            }

            expect(answers[forms.length * 2]!.status).toBe(0);
            git("restore", "--staged", "--", trigger);
            rmSync(join(dir, trigger));

            // T375: source and skill changes alone must not force a broad run. Each path is staged, and
            // any one of them forcing a broad run would fail the two probes that see all three.
            const paths = ["plain.ts", ".agents/skills/lead/SKILL.md", ".claude/skills/lead/SKILL.md"];

            for (const path of paths) {
              mkdirSync(dirname(join(dir, path)), { recursive: true });
              writeFileSync(join(dir, path), "changed");
              git("add", path);
            }

            const quiet = await probeAll(dir, [{ args: ["run", form] }, { args: ["run", "--changed", "origin/main"] }]);

            for (const ran of quiet) {
              expect(ran.status, `${paths.join(", ")}: ${ran.stderr}`).toBe(0);
            }
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        },
      ),
      options,
    );
  });

  // Plants: export a function as testConfig; drop setupFiles; run the local guard on import.
  // fast-check supplies raw CLI and RELATED edge cases; there is no domain Schema for either.
  // Load the wrapper emitted by run.sh so its real imports and shared settings are checked.
  // The disposable setup only marks that it ran. The real home guard still has its laws below.
  it("preserves shared settings and configured setup in Stryker without the local CLI guard", () => {
    fc.assert(
      fc.property(
        fc.record({
          paths: fc.uniqueArray(fc.stringMatching(/^[a-z]{1,8}\.test\.ts$/), {
            minLength: 1,
            maxLength: 3,
          }),
          args: fc.constantFrom([], ["run"], ["run", "stryker.config.json"]),
          ci: fc.constantFrom(undefined, "1"),
          trigger: fc.constantFrom("pnpm-lock.yaml", "fixtures/toy/input.txt", ".oxfmtrc.json"),
        }),
        ({ paths, args, ci, trigger }) => {
          const dir = mkdtempSync(join(tmpdir(), "caps-config-"));

          try {
            mkdirSync(join(dir, "scripts"));
            writeFileSync(join(dir, "scripts/vitest.setup.ts"), "process.env.FABRIKA_HOME = process.env.TEST_HOME;\n");
            // The test base's own setup runs first (@kalfa/quality/vitest); the stand-in only has to exist.
            mkdirSync(join(dir, "kalfa/quality/src/vitest"), { recursive: true });
            writeFileSync(join(dir, "kalfa/quality/src/vitest/Setup.ts"), "export {};\n");
            const source = readFileSync(join(root, ".agents/skills/mutation/scripts/run.sh"), "utf8")
              .split("<<'TS'\n")[1]
              ?.split("\nTS\n")[0];

            if (!source) {
              throw new Error("run.sh did not emit a Vitest config");
            }

            const wrapper = join(dir, "vitest.mutation.config.mjs");
            writeFileSync(
              wrapper,
              source
                .replace('"./vitest.config.ts"', JSON.stringify(configUrl))
                .replace('"vitest/config"', JSON.stringify(import.meta.resolve("vitest/config"))),
            );

            for (const mutation of [true, false]) {
              const ran = probe(root, mutation ? args : ["run", "scripts/caps.test.ts"], {
                CI: ci,
                RELATED: ` , ${paths.join(" , ")} , `,
                TEST_CONFIG: mutation ? pathToFileURL(wrapper).href : undefined,
                TEST_SETUP: "1",
                TEST_SETUP_ROOT: pathToFileURL(`${dir}/`).href,
                TEST_HOME: join(dir, "marked-home"),
                FABRIKA_HOME: undefined,
              });
              expect(ran.status, ran.stderr).toBe(0);
              const got = JSON.parse(ran.stdout);
              expect(got.testTimeout).toBe(mutation ? 10_000 : 60_000);
              expect(got.hookTimeout).toBe(mutation ? 10_000 : 60_000);
              expect(got.home).toBe(join(dir, "marked-home"));
              expect(got.setupFiles).toContain(join(root, "scripts/vitest.setup.ts"));
              expect(got.setupFiles).toContain(join(root, "kalfa/quality/src/vitest/Setup.ts"));
              expect(got.sequencer).toBe(true);
              expect(got.sharedTimeouts).toEqual([60_000, 60_000]);

              // T375: Stryker keeps the remaining triggers and skill non-triggers. 0534: CI's own
              // files are no trigger; the tests that read them reach them as watched files.
              for (const [path, forced] of [
                [trigger, true],
                [".agents/skills/tests/SKILL.md", false],
                [".claude/skills/tests/SKILL.md", false],
                [".github/workflows/check.yaml", false],
              ] as const) {
                expect(
                  got.forceRerunTriggers.some((glob: string) => matchesGlob(path, glob)),
                  path,
                ).toBe(forced);
              }

              if (mutation) {
                expect(got.workers).toBe(1);
                expect(got.include).toEqual(paths);
              }
            }
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        },
      ),
      {
        ...options,
        // pinned: T325 round 2, Stryker loads the config without a Vitest path or CI.
        examples: [[{ paths: ["caps.test.ts"], args: [], ci: undefined, trigger: "pnpm-lock.yaml" }]],
      },
    );
  });

  // Plants: leave FABRIKA_HOME unset; compare the spelling without resolving a symlink.
  it("L2 replaces direct or linked real homes with fresh homes", () => {
    fc.assert(
      fc.property(fc.record({ link: fc.boolean(), suffix: fc.stringMatching(/^[a-z]{1,6}$/) }), ({ link, suffix }) => {
        const dir = mkdtempSync(join(tmpdir(), "fh-"));

        try {
          const home = join(dir, "person"),
            real = join(home, ".fabrika"),
            safe = join(dir, suffix);
          mkdirSync(real, { recursive: true });
          mkdirSync(safe);
          const alias = join(dir, "alias");
          symlinkSync(real, alias);
          const env = { HOME: home, TMPDIR: dir, TEST_SETUP: "1" };
          const unset = probe(root, ["run", "scripts/caps.test.ts"], {
            ...env,
            FABRIKA_HOME: undefined,
          });
          expect(unset.status, unset.stderr).toBe(0);
          const got = JSON.parse(unset.stdout).home;
          expect(typeof got, "test setup left FABRIKA_HOME unset").toBe("string");
          expect(got.startsWith(dir)).toBe(true);
          expect(Buffer.byteLength(got)).toBeLessThan(103);
          expect(existsSync(got)).toBe(true);
          expect(probe(root, ["run", "scripts/caps.test.ts"], { ...env, FABRIKA_HOME: safe }).status).toBe(0);
          const bad = probe(root, ["run", "scripts/caps.test.ts"], {
            ...env,
            FABRIKA_HOME: link ? alias : real,
          });
          expect(bad.status, bad.stderr).toBe(0);
          freshHomes(bad.stdout, dir, [home, real, alias]);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { seed: 119120, numRuns: 4 },
    );
  });

  // Plant: compare only the supplied spelling and accept a symlink into the real home.
  it("L2 replaces every spelling and explicit temp homes", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{2,8}$/), (suffix) => {
        const dir = mkdtempSync(join(tmpdir(), "fh-link-"));

        try {
          const home = join(dir, "person"),
            real = join(home, ".fabrika"),
            safe = join(dir, suffix);
          mkdirSync(real, { recursive: true });
          mkdirSync(safe);
          const alias = join(dir, "alias");
          symlinkSync(real, alias);
          const env = { HOME: home, TMPDIR: dir, TEST_SETUP: "1" };
          const accepted = probe(root, ["run", "scripts/caps.test.ts"], {
            ...env,
            FABRIKA_HOME: safe,
          });
          expect(accepted.status, accepted.stderr).toBe(0);
          freshHomes(accepted.stdout, dir, [home, safe]);

          for (const path of [real, alias, `${real}/../.fabrika`]) {
            const refused = probe(root, ["run", "scripts/caps.test.ts"], {
              ...env,
              FABRIKA_HOME: path,
            });
            expect(refused.status, refused.stderr).toBe(0);
            freshHomes(refused.stdout, dir, [home, path]);
          }
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { seed: 119120, numRuns: 4 },
    );
  });

  // L1 plant: keep an inherited folder, including its old state.
  it("L1 replaces arbitrary inherited homes with empty short temp homes", () => {
    fc.assert(
      fc.property(
        fc.record({
          home: fc.option(fc.constantFrom("dirty", "alias", "dot", "outside"), { nil: undefined }),
          app: fc.option(fc.constantFrom("dirty", "alias", "dot", "outside"), { nil: undefined }),
          length: fc.integer({ min: 1, max: 120 }),
        }),
        ({ home, app, length }) => {
          const dir = mkdtempSync(join(tmpdir(), "law-"));

          try {
            const dirty = join(dir, ".fabrika");
            mkdirSync(dirty);
            writeFileSync(join(dirty, "old"), "old state");
            mkdirSync(join(dir, "real"));
            symlinkSync(dirty, join(dir, "alias"));
            const paths = {
              dirty,
              alias: join(dir, "alias"),
              dot: `${dir}/real/../.fabrika`,
              outside: join(dir, "outside"),
            };
            const temp = join(dir, "t".repeat(length));
            mkdirSync(temp);
            const ran = probe(root, ["run", "scripts/caps.test.ts"], {
              TEST_SETUP: "1",
              TMPDIR: temp,
              HOME: home === undefined ? undefined : paths[home],
              FABRIKA_HOME: app === undefined ? undefined : paths[app],
            });
            expect(ran.status, ran.stderr).toBe(0);
            freshHomes(
              ran.stdout,
              Buffer.byteLength(join(temp, "fh-XXXXXX", "host", "sock")) < 103 ? temp : "/tmp",
              Object.values(paths),
            );
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        },
      ),
      { seed: 119120, numRuns: 12 },
    );
  });

  // scenario: the locked home from ticket 574. Plant: read homedir()/.fabrika.
  it("scenario: L3 ignores a locked inherited home", () => {
    const dir = mkdtempSync(join(tmpdir(), "locked-"));
    const home = join(dir, "person");
    mkdirSync(join(home, ".fabrika"), { recursive: true });
    chmodSync(home, 0);

    try {
      const ran = probe(root, ["run", "scripts/caps.test.ts"], {
        TEST_SETUP: "1",
        HOME: home,
        FABRIKA_HOME: undefined,
        TMPDIR: dir,
      });
      expect(ran.status, ran.stderr).toBe(0);
      freshHomes(ran.stdout, dir, [home]);
    } finally {
      chmodSync(home, 0o700);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // scenario: a worktree that links node_modules to another checkout's. pnpm -r refuses a link
  // (ERR_PNPM_UNSAFE_TASK_RUN_STATE_PATH), and the patch or an install would write through it into
  // the other checkout. So the wrapper removes only the link, installs this worktree's own modules
  // offline, then runs; what the link pointed at is never written. A plain file is not ours to
  // remove: it is refused with one line before pnpm starts. A failed install ends the run there.
  // Plant: patch or install before the link goes, remove the link's target, or go on after a
  // failed install.
  for (const [shape, outcome] of [
    ["link", "installed"],
    ["broken link", "installed"],
    ["link, install fails", "install failed"],
    ["file", "refused"],
    ["folder", "ran"],
    ["missing", "ran"],
  ] as const) {
    it(`scenario: a ${shape} node_modules ends as ${outcome}`, () => {
      const dir = mkdtempSync(join(tmpdir(), "tc-nm-"));

      try {
        const bin = join(dir, "bin"),
          work = join(dir, "work"),
          real = join(dir, "real"),
          events = join(dir, "events");
        mkdirSync(bin);
        mkdirSync(work);
        mkdirSync(real);
        writeFileSync(events, "");
        // The stand-in pnpm writes each call and where node_modules pointed when it ran. Its install
        // makes the folder, as a real one does, or fails when the scenario says so.
        writeFileSync(
          join(bin, "pnpm"),
          `#!/bin/sh
echo "pnpm $*" >> '${events}'
[ -L node_modules ] && echo "through a link" >> '${events}'
if [ "$1" = install ]; then
  [ -n "\${INSTALL_FAILS:-}" ] && exit 7
  mkdir node_modules
fi
exit 0
`,
          { mode: 0o755 },
        );
        const modules = join(work, "node_modules");

        if (shape === "link" || shape === "link, install fails") {
          symlinkSync(real, modules);
        }

        if (shape === "broken link") {
          symlinkSync(join(dir, "gone"), modules);
        }

        if (shape === "file") {
          writeFileSync(modules, "");
        }

        if (shape === "folder") {
          mkdirSync(modules);
        }

        const result = spawnSync(process.execPath, [join(root, "scripts/typecheck.ts")], {
          cwd: work,
          encoding: "utf8",
          timeout: 10_000,
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            FABRIKA_TYPECHECK_LOCK: join(dir, "typecheck.lock"),
            FABRIKA_TYPECHECK_COMPILER: idle,
            TYPESAFE_API_KEY: undefined,
            INSTALL_FAILS: outcome === "install failed" ? "1" : undefined,
          },
        });
        const install = "pnpm install --offline --frozen-lockfile\n";
        const run =
          "pnpm exec effect-tsgo patch --typescript\n" +
          "pnpm -r typecheck --incremental --tsBuildInfoFile node_modules/.cache/tsc/typecheck.tsbuildinfo\n";
        const shapeNow = !existsSync(modules) ? "missing" : lstatSync(modules).isDirectory() ? "folder" : "other";

        expect({
          status: result.status,
          stderr: result.stderr,
          ran: readFileSync(events, "utf8"),
          modules: shapeNow,
          target: readdirSync(real),
        }).toEqual(
          {
            installed: { status: 0, stderr: "", ran: install + run, modules: "folder", target: [] },
            "install failed": {
              status: 7,
              stderr:
                "typecheck: node_modules was a link and is removed, but the offline install failed; run pnpm install --frozen-lockfile\n",
              ran: install,
              modules: "missing",
              target: [],
            },
            refused: {
              status: 1,
              stderr:
                "typecheck: node_modules is no folder; remove it and run pnpm install --offline --frozen-lockfile\n",
              ran: "",
              modules: "other",
              target: [],
            },
            ran: { status: 0, stderr: "", ran: run, modules: shape === "folder" ? "folder" : "missing", target: [] },
          }[outcome],
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  // Plant: release the lock while the compiler is still alive. The compiler and pnpm below are
  // controlled stand-ins. No real typecheck runs; overlapping wrappers must serialize their work.
  it("holds one typecheck lock through success, failure and an interrupted waiter", async () => {
    expect(
      existsSync(join(root, "scripts/typecheck.ts")),
      "typecheck.ts is absent, so typechecks have no shared lock",
    ).toBe(true);
    await fc.assert(
      fc.asyncProperty(
        fc.record({ code: fc.constantFrom(0, 1, 2), cancel: fc.boolean() }),
        async ({ code, cancel }) => {
          const dir = mkdtempSync(join(tmpdir(), "tc-"));
          const children: ChildProcess[] = [];

          try {
            const bin = join(dir, "bin");
            mkdirSync(bin);
            writeFileSync(
              join(dir, "compiler.mjs"),
              `import {appendFileSync, existsSync} from 'node:fs';\nconst id = process.env.TEST_ID;\nif (process.argv.includes('patch')) process.exit(0);\nappendFileSync(process.env.TEST_EVENTS, 'start '+id+'\\n');\nconst timer = setInterval(() => {if (existsSync(process.env.TEST_RELEASE)) {clearInterval(timer); appendFileSync(process.env.TEST_EVENTS, 'end '+id+'\\n'); process.exit(Number(process.env.TEST_EXIT));}}, 10);\n`,
            );

            for (const command of ["pnpm", "tsgo", "effect-tsgo"]) {
              writeFileSync(
                join(bin, command),
                `#!/bin/sh\nexec '${process.execPath}' '${join(dir, "compiler.mjs")}' "$@"\n`,
                { mode: 0o755 },
              );
            }

            const events = join(dir, "events");
            writeFileSync(events, "");
            const start = (id: string, code: number) => {
              const child = spawn(process.execPath, [join(root, "scripts/typecheck.ts")], {
                cwd: root,
                detached: true,
                env: {
                  ...process.env,
                  PATH: `${bin}:${process.env.PATH}`,
                  TMPDIR: dir,
                  FABRIKA_TYPECHECK_LOCK: join(dir, "typecheck.lock"),
                  FABRIKA_TYPECHECK_COMPILER: idle,
                  TEST_ID: id,
                  TEST_EXIT: String(code),
                  TEST_EVENTS: events,
                  TEST_RELEASE: join(dir, `release-${id}`),
                  TYPESAFE_API_KEY: undefined,
                },
                stdio: ["ignore", "ignore", "pipe"],
              });
              children.push(child);
              child.stderr!.on("data", (chunk: Buffer) => {
                said.set(id, (said.get(id) ?? "") + chunk.toString());
              });
              return child;
            };
            // What each wrapper wrote to stderr; its waiting line, 1419's, says it found the lock held.
            const said = new Map<string, string>();
            const until = async (test: () => boolean) => {
              const end = Date.now() + 3_000;

              while (!test() && Date.now() < end) {
                await new Promise((r) => setTimeout(r, 15));
              }

              expect(test(), readFileSync(events, "utf8")).toBe(true);
            };
            const first = start("a", code);
            await until(() => readFileSync(events, "utf8").includes("start a"));
            const second = start("b", 0);
            // Ticket 766: a fixed 100 ms pause passed with no lock at all once the wrapper became
            // node, which reaches its first command about 600 ms after it starts, and a cancel then
            // stopped a wrapper that had not yet reached the lock. So the law waits until b says it
            // waits, or its compiler starts.
            await until(
              () =>
                (said.get("b") ?? "").startsWith("typecheck: waiting for ") ||
                readFileSync(events, "utf8").includes("start b"),
            );
            expect(readFileSync(events, "utf8")).toBe("start a\n");

            if (cancel) {
              second.kill("SIGTERM");
              await until(() => second.signalCode !== null);
            }

            writeFileSync(join(dir, "release-a"), "");
            await until(() => first.exitCode !== null);
            expect(first.exitCode).toBe(code);

            if (!cancel) {
              await until(() => readFileSync(events, "utf8").includes("start b"));
              writeFileSync(join(dir, "release-b"), "");
              await until(() => second.exitCode !== null);
              expect(second.exitCode).toBe(0);
            }

            const last = start("c", 0);
            await until(() => readFileSync(events, "utf8").includes("start c"));
            writeFileSync(join(dir, "release-c"), "");
            await until(() => last.exitCode !== null);
            expect(last.exitCode).toBe(0);
          } finally {
            for (const child of children) {
              try {
                if (child.pid) {
                  process.kill(-child.pid, "SIGKILL");
                }
              } catch {
                /* Already reaped. */
              }
            }

            rmSync(dir, { recursive: true, force: true });
          }
        },
      ),
      options,
    );
  });
});

// Decision 0178: a real-resource or visual law never starts on the laptop by accident. Each law
// below asks Vitest only for its file list (`list --filesOnly`), which imports no test file, so a
// broken guard still runs nothing.
describe("host-only laws stay off the laptop", () => {
  const vitest = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
  const integration = "next/apps/fabrika/src/start-child.laws.integration.test.ts";
  const visual = "next/apps/fabrika/e2e/electron-launchd.visual.test.ts";
  const list = (cwd: string, args: string[], env: Record<string, string | undefined> = {}) =>
    spawnSync(process.execPath, [vitest, "list", "--filesOnly", "--config", join(root, "vitest.config.ts"), ...args], {
      cwd,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        CI: undefined,
        CLAUDE_CODE_REMOTE: undefined,
        FABRIKA_HOST_RUN_OWNER_APPROVED: undefined,
        TYPESAFE_API_KEY: undefined,
        ...env,
      },
    });
  const refused = (ran: ReturnType<typeof list>, path: string) => {
    expect(ran.status, ran.stdout).not.toBe(0);
    expect(ran.stderr).toContain(
      "Local host-only test run refused (a law that needs the real machine runs on disposable CI)",
    );
    expect(ran.stderr).toContain(`  ${path}\n`);
    expect(ran.stderr).toContain(
      "Use eligible disposable CI for the selected laws (safe checks run directly, and launchd, Electron and process-signal laws use disposable CI).",
    );
    expect(ran.stderr).toContain("Portable signal laws may use Linux; Mac-specific laws need macOS.");
    expect(ran.stderr).not.toContain("FABRIKA_HOST_RUN_OWNER_APPROVED=1");
    expect(ran.stdout).not.toContain(path);
  };

  // Plants: drop the guard from the config's plugins; leave it off the next-visual project, which
  // extends nothing from the root. The first two paths are the ones run by name on 2026-11-15.
  it("scenario: a local list of an integration or a visual path is refused", () => {
    for (const args of [
      [integration],
      ["next/programs/pipeline/src/node/queue.laws.integration.test.ts"],
      ["--project", "next-integration", integration],
      ["--project", "next-visual", visual],
    ]) {
      refused(list(root, args), args.at(-1) ?? "");
    }
  });

  // Plant: judge the run by its path filters, not by the files Vitest resolves.
  it("scenario: a local --changed that reaches an integration file is refused, and one that does not runs", () => {
    const dir = mkdtempSync(join(tmpdir(), "caps-host-"));

    try {
      const git = (...args: string[]) => {
        const ran = spawnSync("git", ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid", ...args], {
          cwd: dir,
          encoding: "utf8",
        });
        expect(ran.status, ran.stderr).toBe(0);
      };
      const put = (file: string, text: string) => {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      };
      const src = "next/apps/toy/src";
      put(`${src}/lib.ts`, "export const a = 1;\n");
      put(`${src}/other.ts`, "export const b = 1;\n");
      put(`${src}/lib.integration.test.ts`, 'import { a } from "./lib.ts";\nvoid a;\n');
      put(`${src}/other.test.ts`, 'import { b } from "./other.ts";\nvoid b;\n');
      git("init", "-q");
      git("add", ".");
      git("commit", "-qm", "base");
      git("update-ref", "refs/remotes/origin/main", "HEAD");

      put(`${src}/lib.ts`, "export const a = 2;\n");

      for (const form of ["--changed", "--changed=origin/main"]) {
        refused(list(dir, [form]), `${src}/lib.integration.test.ts`);
        expect(list(dir, [form], { CI: "1" }).stdout).toContain(`${src}/lib.integration.test.ts`);
      }

      git("checkout", "-q", "--", ".");
      put(`${src}/other.ts`, "export const b = 2;\n");
      const plain = list(dir, ["--changed"]);
      expect(plain.status, plain.stderr).toBe(0);
      expect(plain.stdout).toContain(`${src}/other.test.ts`);
      expect(plain.stdout).not.toContain("integration");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Plant: refuse every local run, not only one that reaches a host-only file.
  it("scenario: a local list of a plain unit file still runs", () => {
    const plain = "vitest.hostrun.test.ts";
    const ran = list(root, [plain]);
    expect(ran.status, ran.stderr).toBe(0);
    expect(ran.stdout).toContain(plain);

    // These plain names contain real signal calls. Listing them never executes their laws.
    for (const path of ["scripts/caps.test.ts", ".agents/skills/mutation/scripts/run.test.ts"]) {
      refused(list(root, [path]), path);
      refused(list(root, [path], { FABRIKA_HOST_RUN_OWNER_APPROVED: "1" }), path);
    }
  });

  // Plants: refuse when CI is set; ignore the owner's named way in.
  it("scenario: CI, or the owner's named yes, still reaches the integration and visual files", () => {
    for (const env of [{ CI: "1" }, { FABRIKA_HOST_RUN_OWNER_APPROVED: "1" }]) {
      for (const args of [[integration], ["--project", "next-visual", visual]]) {
        const ran = list(root, args, env);
        expect(ran.status, ran.stderr).toBe(0);
        expect(ran.stdout).toContain(args.at(-1));
      }
    }
  });
});
