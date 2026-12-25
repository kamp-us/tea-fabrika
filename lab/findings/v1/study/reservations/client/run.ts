import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { App, Open } from "../../port.ts";
import { script } from "./script.ts";
import type { Move, Reply } from "./script.ts";

export interface Step {
  readonly at: number;
  readonly move: Move;
  readonly expected: unknown;
  readonly came: unknown;
  readonly same: boolean;
}
export interface Outcome {
  readonly steps: ReadonlyArray<Step>;
  /** The first move that differs, or null. */
  readonly first: Step | null;
}

/** Equal by value. The order of an object's keys does not count. The order of a list does. */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  return ka.every(
    (k, i) =>
      k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
};

const tagOf = (r: unknown): unknown =>
  typeof r === "object" && r !== null && "failed" in r
    ? (r as { failed: { tag?: unknown } }).failed?.tag
    : r;

const firstSend = (id: string): Extract<Move, { do: "send" }> => {
  const m = script.find((x) => x.do === "send" && x.id === id);
  if (m === undefined || m.do !== "send") throw new Error(`no send with id ${id}`);
  return m;
};

const one = async (app: App, move: Move, at: number): Promise<Step> => {
  const step = (expected: unknown, came: unknown, ok: boolean): Step => ({
    at,
    move,
    expected,
    came,
    same: ok,
  });
  try {
    if (move.do === "reopen") {
      await app.reopen();
      return step(null, null, true);
    }
    if (move.do === "events") {
      const came = await app.events();
      return step(move.expect, came, same(move.expect, came));
    }
    if (move.do === "read") {
      const came = await app.read(move.name, move.argument);
      return step(move.expect, came, same(move.expect, came));
    }
    const first = move.do === "resend" ? firstSend(move.id) : move;
    const came: Reply = await app.send(first.id, first.input, first.payload);
    const ok = first.tagOnly ? same(tagOf(first.expect), tagOf(came)) : same(first.expect, came);
    return step(first.expect, came, ok);
  } catch (error) {
    return step("expect" in move ? move.expect : null, { threw: String(error) }, false);
  }
};

/** Plays moves 0..at-1 on `before`, closes, opens the same folder with `after`, and plays the rest. */
export const playAcross = async (before: Open, after: Open, at: number): Promise<Outcome> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
  const steps: Array<Step> = [];
  let app = await before(dir);
  try {
    for (let i = 0; i < script.length; i++) {
      if (i === at) {
        await app.close();
        app = await after(dir);
      }
      steps.push(await one(app, script[i]!, i));
    }
  } finally {
    await app.close();
  }
  return { steps, first: steps.find((s) => !s.same) ?? null };
};

export const play = (open: Open): Promise<Outcome> => playAcross(open, open, -1);
