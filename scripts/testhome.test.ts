import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { expect, it } from "vitest";
import { fabrikaHome } from "./testhome.ts";

// L6 plants: retain an inherited fabrika home, or use <= at 103 bytes. A fresh HOME and the XDG folders are the shared
// base's (@kalfa/quality/vitest), and its own law holds them.
it("L6 fabrikaHome isolates the fabrika home at the socket boundary and leaves every other variable", () => {
  const optional = fc.option(fc.string(), { nil: undefined });
  fc.assert(
    fc.property(
      fc.record({
        home: optional,
        app: optional,
        volta: optional,
        pnpm: optional,
        length: fc.integer({ min: 60, max: 110 }),
      }),
      ({ home, app, volta, pnpm, length }) => {
        const base = mkdtempSync("/tmp/l6-");
        const temp = join(base, "t".repeat(length - base.length - 1));
        mkdirSync(temp);
        const env: NodeJS.ProcessEnv = { HOME: home, FABRIKA_HOME: app, VOLTA_HOME: volta, PNPM_HOME: pnpm };
        const keys = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

        for (const key of keys) {
          env[key] = home ?? "inherited";
        }

        const made: string[] = [];

        try {
          const root = length + Buffer.byteLength("/fh-XXXXXX/host/sock") < 103 ? temp : "/tmp";

          for (let call = 0; call < 2; call++) {
            fabrikaHome(env, temp);
            const folder = env.FABRIKA_HOME!;
            expect(dirname(folder)).toBe(root);
            expect(folder).not.toBe(app);
            expect(made).not.toContain(folder);
            made.push(folder);
            expect(readdirSync(folder)).toEqual([]);
            expect(Buffer.byteLength(join(folder, "host", "sock"))).toBeLessThan(103);
            expect(env.HOME).toBe(home);

            for (const key of keys) {
              expect(env[key]).toBe(home ?? "inherited");
            }

            expect(env.VOLTA_HOME).toBe(volta);
            expect(env.PNPM_HOME).toBe(pnpm);
          }
        } finally {
          for (const folder of made) {
            rmSync(folder, { recursive: true, force: true });
          }

          rmSync(base, { recursive: true, force: true });
        }
      },
    ),
    {
      seed: 119120,
      numRuns: 100,
      // pinned: always exercise the named 103-byte boundary cases; `<=` for `<` must die.
      examples: [82, 83, 84].map((length) => [
        { home: undefined, app: undefined, volta: undefined, pnpm: undefined, length },
      ]),
    },
  );
});

// scenario: one real worker under the repository's configured pool.
// L4 plant: change only a copied environment, leaving the worker HOME untouched.
it("scenario: L4 worker sees an isolated home and no XDG folders", () => {
  if (process.env.TEST_HOME_WORKER === "1") {
    expect(homedir()).toBe(process.env.HOME);
    const child = relative(tmpdir(), homedir());
    expect(child.length).toBeGreaterThan(0);
    expect(child.startsWith("..") || isAbsolute(child)).toBe(false);

    for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"]) {
      expect(process.env[key]).toBeUndefined();
    }

    expect(process.env.VOLTA_HOME).toBe(process.env.TEST_VOLTA_HOME);
    expect(process.env.PNPM_HOME).toBe(process.env.TEST_PNPM_HOME);
    return;
  }

  const ran = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("vitest.mjs", import.meta.resolve("vitest/package.json"))),
      "run",
      "--maxWorkers=1",
      "testhome.test.ts",
    ],
    {
      // From this folder, so the worker runs under this package's own config (vitest.shared.ts's setup), whichever
      // folder the outer run started in.
      cwd: import.meta.dirname,
      encoding: "utf8",
      env: {
        ...process.env,
        TYPESAFE_API_KEY: undefined,
        TEST_HOME_WORKER: "1",
        TMPDIR: "/tmp",
        TEST_VOLTA_HOME: process.env.VOLTA_HOME,
        TEST_PNPM_HOME: process.env.PNPM_HOME,
        XDG_CONFIG_HOME: "/inherited/config",
        XDG_DATA_HOME: "/inherited/data",
        XDG_CACHE_HOME: "/inherited/cache",
        XDG_STATE_HOME: "/inherited/state",
      },
    },
  );
  expect(ran.status, ran.stderr + ran.stdout).toBe(0);
});
