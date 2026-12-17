import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import * as fc from "fast-check";

import { runsFor } from "./Depth.ts";
import { Absolute } from "./Home.test-support.ts";
import { provided, RunFolderMissing } from "./RunFolder.ts";
import { SEED } from "./Seed.ts";

// A worker takes only the run folder main Vitest provided: an absolute path comes back unchanged, and anything else
// fails loudly, with no fallback to the temp folder. Plants are in the commit body.

/** A value that is not a run folder: each of the string check's misses, and strings that pass it but are not absolute. */
const NotARunFolder = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.double(),
  fc.boolean(),
  fc.constant(""),
  fc.string().filter((path) => !path.startsWith("/")),
);

it("RF5: a provided value that is not an absolute path throws RunFolderMissing and makes no folder; an absolute path comes back unchanged", () => {
  // The temp folder this law owns, so a folder `provided` made would show here and nowhere else.
  const temp = mkdtempSync(join(tmpdir(), "rf5-"));
  const before = process.env.TMPDIR;
  process.env.TMPDIR = temp;

  try {
    fc.assert(
      fc.property(
        fc.oneof(
          NotARunFolder.map((value) => ({ value, ok: false })),
          Absolute.map((value) => ({ value, ok: true })),
        ),
        ({ value, ok }) => {
          if (ok) {
            expect(provided(value)).toBe(value);
          } else {
            expect(() => provided(value)).toThrow(RunFolderMissing);
          }

          expect(readdirSync(temp)).toEqual([]);
        },
      ),
      {
        seed: SEED,
        numRuns: runsFor({ fast: 50, full: 200 }),
        examples: [
          // pinned: a config that lost the base's globalSetup, so inject gives undefined.
          [{ value: undefined, ok: false }],
          [{ value: "", ok: false }],
          [{ value: "tmp/vr-x", ok: false }],
        ],
      },
    );
  } finally {
    if (before === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = before;
    }

    rmSync(temp, { recursive: true, force: true });
  }
});
