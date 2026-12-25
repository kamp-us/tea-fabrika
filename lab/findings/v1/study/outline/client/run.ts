/**
 * Plays `script.ts` on any implementation of the port. It imports the port and the script, and no implementation.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { App, Open } from "../../port.ts";
import { type Move, script } from "./script.ts";

export type Step = {
  readonly index: number;
  readonly move: Move;
  /** Every answer that would have been right. Empty for `reopen`. */
  readonly expected: ReadonlyArray<unknown>;
  readonly came: unknown;
  readonly same: boolean;
};
export type Outcome = {
  readonly steps: ReadonlyArray<Step>;
  /** The index of the first move that differs, or `null` when none does. */
  readonly first: number | null;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Deep equality. The order of an object's keys does not count. The order of a list does. */
export const equal = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => equal(x, b[i]))
    );
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a).filter((k) => a[k] !== undefined);
    const other = Object.keys(b).filter((k) => b[k] !== undefined);
    return keys.length === other.length && keys.every((k) => equal(a[k], b[k]));
  }
  return a === b;
};

/** An expected `failed` with no `data` asks for the tag only. Everything else is exact. */
export const matches = (expected: unknown, came: unknown): boolean => {
  if (isObject(expected) && isObject(expected["failed"]) && !("data" in expected["failed"])) {
    return (
      isObject(came) &&
      isObject(came["failed"]) &&
      came["failed"]["tag"] === expected["failed"]["tag"]
    );
  }
  return equal(expected, came);
};

type Sent = { readonly input: string; readonly payload: unknown; readonly first: unknown };

const attempt = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await work();
  } catch (error) {
    return { threw: String(error) };
  }
};

const playMove = async (
  app: App,
  move: Move,
  sent: Map<string, Sent>,
): Promise<Omit<Step, "index" | "move">> => {
  switch (move.do) {
    case "send": {
      const came = await attempt(() => app.send(move.id, move.input, move.payload));
      sent.set(move.id, { input: move.input, payload: move.payload, first: came });
      return { expected: [move.expect], came, same: matches(move.expect, came) };
    }
    case "read": {
      const came = await attempt(() => app.read(move.name, move.argument));
      return { expected: move.oneOf, came, same: move.oneOf.some((e) => matches(e, came)) };
    }
    case "events": {
      const came = await attempt(() => app.events());
      return { expected: move.oneOf, came, same: move.oneOf.some((e) => equal(e, came)) };
    }
    case "reopen": {
      const came = await attempt(async () => {
        await app.reopen();
        return "reopened";
      });
      return { expected: ["reopened"], came, same: came === "reopened" };
    }
    case "resend": {
      const before = sent.get(move.id);
      if (before === undefined) throw new Error(`The script resends ${move.id} before sending it.`);
      const came = await attempt(() => app.send(move.id, before.input, before.payload));
      return { expected: [before.first], came, same: equal(before.first, came) };
    }
    case "race": {
      const came = await Promise.all(
        move.sends.map((s) => attempt(() => app.send(s.id, s.input, s.payload))),
      );
      move.sends.forEach((s, i) =>
        sent.set(s.id, { input: s.input, payload: s.payload, first: came[i] }),
      );
      return {
        expected: move.oneOf,
        came,
        same: move.oneOf.some((pair) => pair.every((e, i) => matches(e, came[i]))),
      };
    }
  }
};

const run = async (before: Open, after: Open, at: number): Promise<Outcome> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
  const sent = new Map<string, Sent>();
  const steps: Array<Step> = [];
  let app = await before(dir);
  try {
    for (const [index, move] of script.entries()) {
      if (index === at) {
        await app.close();
        app = await after(dir);
      }
      steps.push({ index, move, ...(await playMove(app, move, sent)) });
    }
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const first = steps.find((step) => !step.same);
  return { steps, first: first === undefined ? null : first.index };
};

/** Plays the whole script on a new empty folder. */
export const play = (open: Open): Promise<Outcome> => run(open, open, -1);

/**
 * Plays the moves before index `at` on `before`, closes it, opens the same folder with `after` and plays the rest.
 * `at` runs from 0 (all on `after`, on a folder `before` only opened) to the count of moves (all on `before`).
 */
export const playAcross = (before: Open, after: Open, at: number): Promise<Outcome> =>
  run(before, after, at);

/** One line for each move that differs, for a person to read. */
export const report = (outcome: Outcome): string =>
  outcome.steps
    .filter((step) => !step.same)
    .map(
      (step) =>
        `move ${step.index} (${step.move.do}): expected ${JSON.stringify(step.expected)}, came ${JSON.stringify(step.came)}`,
    )
    .join("\n");
