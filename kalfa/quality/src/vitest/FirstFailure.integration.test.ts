import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";

// A real Vitest run through the base, on a law whose search for a smaller case holds the worker. What the law wrote
// must be out of the run while the worker is still held, since a run that is killed there says no more. It is about
// pipes between real processes, so no stand-in shows it. The laws never print the child's output: it holds a planted
// fault. Plants are in the commit body.

/** Vitest's own entry, run with this Node, so the kill reaches Vitest and not a `.bin` shim. */
const VITEST = join(dirname(fileURLToPath(import.meta.resolve("vitest"))), "..", "vitest.mjs");

const CONFIG = join(import.meta.dirname, "fixtures", "vitest.config.ts");

const PACKAGE = join(import.meta.dirname, "..", "..");

/** What the law must have written while its worker is held: its error and what replays it. */
const SAID = ["the original fault", "Replay: "];

const OVER = "the stall is over";

/**
 * Runs the fixture until the output holds all of `SAID`, the stall ends or the run ends, then kills the run and its
 * workers. Answers the output up to there.
 */
const runUntilSaid = async (engine: string, reporter: string): Promise<string> => {
  const temp = mkdtempSync(join(tmpdir(), "k1-"));
  // Its own process group, so the kill also ends the held worker.
  const child = spawn(
    process.execPath,
    [VITEST, "run", "--config", CONFIG, `--reporter=${reporter}`, "slow-search"],
    {
      cwd: PACKAGE,
      env: { ...process.env, TMPDIR: temp, K1_ENGINE: engine },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  const closed = new Promise<void>((resolve) => child.on("close", () => resolve()));
  let output = "";

  try {
    await Promise.race([
      closed,
      new Promise<void>((resolve) => {
        const read = (chunk: Buffer) => {
          output += chunk.toString();
          if (output.includes(OVER) || SAID.every((text) => output.includes(text))) resolve();
        };
        child.stdout.on("data", read);
        child.stderr.on("data", read);
      }),
    ]);

    return output;
  } finally {
    if (child.pid !== undefined && child.exitCode === null) process.kill(-child.pid, "SIGKILL");
    await closed;
    rmSync(temp, { recursive: true, force: true });
  }
};

const RUNS = ["effect", "fast-check"].flatMap((engine) =>
  ["default", "minimal", "github-actions"].map((reporter) => ({ engine, reporter })),
);

it.for(RUNS)(
  "K1: with $engine and the $reporter reporter, the first failure and its replay are out of the run while the search still holds the worker",
  async ({ engine, reporter }) => {
    const output = await runUntilSaid(engine, reporter);

    // Booleans, so a red law does not print the child's output.
    expect(SAID.filter((text) => !output.includes(text))).toEqual([]);
    expect(output.includes(OVER)).toBe(false);
  },
);
