import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as fc from "fast-check";

import { runsFor } from "./Depth.ts";
import { setup } from "./GlobalSetup.ts";
import { freshHome } from "./Home.ts";
import { RunFolder } from "./RunFolder.ts";
import { SEED } from "./Seed.ts";

// The run folder's setup, as main Vitest runs it once for each project, with a stub project. Several setups share one
// process, as the root config's projects do. RF2 (RunFolder.integration.test.ts) checks the `exit` listener in a real
// process. Plants are in the commit body.

/** A short folder or file name. */
const Segment = fc.stringMatching(/^[a-z]{1,6}$/);

/** What one test file leaves in its home: files, some in nested folders, so a removal that is not recursive fails. */
const HomeFiles = fc.array(fc.array(Segment, { minLength: 1, maxLength: 3 }), { maxLength: 4 });

/** One setup: the homes made in its run folder, and whether its teardown is called a second time. */
const OneSetup = fc.record({ homes: fc.array(HomeFiles, { maxLength: 3 }), twice: fc.boolean() });

/** One to four setups in one process, and the order their teardowns run in, which need not be the setups' order. */
const Setups = fc.array(OneSetup, { minLength: 1, maxLength: 4 }).chain((setups) =>
  fc
    .shuffledSubarray(
      setups.map((_, index) => index),
      { minLength: setups.length, maxLength: setups.length },
    )
    .map((order) => ({ setups, order })),
);

/** Writes each file under `home`, making the folders on its path. */
const fill = (home: string, files: ReadonlyArray<ReadonlyArray<string>>): void => {
  for (const path of files) {
    const file = join(home, ...path);
    mkdirSync(dirname(file), { recursive: true });

    if (!existsSync(file)) {
      writeFileSync(file, "x");
    }
  }
};

it("RF1: each setup provides a new empty folder in the temp folder, and its teardown removes that folder and every home in it, and nothing else", () => {
  const listeners = process.listenerCount("exit");
  const made: Array<string> = [];

  try {
    fc.assert(
      fc.property(Setups, ({ setups, order }) => {
        const runs = setups.map((drawn) => {
          const provides: Array<readonly [string, unknown]> = [];
          const teardown = setup({
            provide: (key: string, value: unknown) => provides.push([key, value]),
          });

          return { drawn, provides, teardown };
        });

        const folders = runs.map(({ provides }) => {
          expect(provides.map(([key]) => key)).toEqual(["runFolder"]);
          const folder = provides[0]?.[1];
          expect(typeof folder).toBe("string");

          return String(folder);
        });

        made.push(...folders);
        expect(new Set(folders).size).toBe(folders.length);

        for (const folder of folders) {
          expect(dirname(folder)).toBe(realpathSync.native(tmpdir()));
          expect(readdirSync(folder)).toEqual([]);
        }

        const homes = runs.map(({ drawn }, index) =>
          drawn.homes.map((files) => {
            const env: NodeJS.ProcessEnv = {};
            const folder = Schema.decodeUnknownSync(RunFolder)(folders[index]);
            freshHome(env, folder, { platform: "linux", homedir: "/h" });
            const home = env.HOME ?? "";
            expect(dirname(home)).toBe(folder);
            fill(home, files);

            return home;
          }),
        );

        const removed = new Set<number>();

        for (const index of order) {
          const run = runs[index];
          run?.teardown();
          removed.add(index);
          expect(existsSync(folders[index] ?? "")).toBe(false);

          if (run?.drawn.twice) {
            expect(() => run.teardown()).not.toThrow();
          }

          // Every folder not torn down yet is still there, with its homes.
          for (const [other, folder] of folders.entries()) {
            if (!removed.has(other)) {
              expect(existsSync(folder)).toBe(true);

              for (const home of homes[other] ?? []) {
                expect(existsSync(home)).toBe(true);
              }
            }
          }
        }

        expect(process.listenerCount("exit")).toBeLessThanOrEqual(listeners + 1);
      }),
      { seed: SEED, numRuns: runsFor({ fast: 50, full: 200 }) },
    );
  } finally {
    for (const folder of made) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

/** Where the link is on the way to the temp folder: the folder itself, or its parent, as `/var` is on a Mac. */
const Links = ["itself", "above"] as const;

it("RF7: with a temp folder reached through a link, each home is its own real path, and the teardown removes the run folder alone", () => {
  const before = process.env.TMPDIR;

  try {
    fc.assert(
      fc.property(
        fc.constantFrom(...Links),
        fc.array(HomeFiles, { minLength: 1, maxLength: 3 }),
        (where, homes) => {
          if (before === undefined) {
            delete process.env.TMPDIR;
          } else {
            process.env.TMPDIR = before;
          }

          const root = realpathSync.native(mkdtempSync(join(tmpdir(), "rf7-")));

          try {
            const target = join(root, "real", "temp");
            const link = join(root, "link");
            mkdirSync(target, { recursive: true });
            writeFileSync(join(target, "theirs"), "x");
            symlinkSync(where === "itself" ? target : dirname(target), link);
            process.env.TMPDIR = where === "itself" ? link : join(link, "temp");

            let provided: unknown;
            const teardown = setup({
              provide: (_key: string, value: unknown) => {
                provided = value;
              },
            });

            try {
              const folder = Schema.decodeUnknownSync(RunFolder)(provided);

              for (const files of homes) {
                const env: NodeJS.ProcessEnv = {};
                freshHome(env, folder, { platform: "linux", homedir: "/h" });
                const home = env.HOME ?? "";
                expect(home).toBe(realpathSync.native(home));
                expect(dirname(dirname(home))).toBe(target);
                fill(home, files);
              }
            } finally {
              teardown();
            }

            expect(readdirSync(target)).toEqual(["theirs"]);
            expect(lstatSync(link).isSymbolicLink()).toBe(true);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        },
      ),
      { seed: SEED, numRuns: runsFor({ fast: 50, full: 200 }) },
    );
  } finally {
    if (before === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = before;
    }
  }
});
