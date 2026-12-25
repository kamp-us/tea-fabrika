/** Plays the script through the port. Imports no implementation. Moves are numbered from 1. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { App, Open, Reply } from "../../port.ts";
import { script, type Move } from "./script.ts";

export interface Step {
  readonly n: number;
  readonly move: Move;
  readonly expected: unknown;
  readonly came: unknown;
  readonly same: boolean;
}
export interface Outcome {
  readonly steps: ReadonlyArray<Step>;
  /** The number of the first move that differs, or `null`. */
  readonly first: number | null;
}

const tagOf = (reply: unknown): unknown =>
  (reply as { failed?: { tag?: unknown } } | null)?.failed?.tag;

const session = () => {
  const firsts = new Map<string, Reply>();
  const steps: Step[] = [];
  const one = async (app: App, move: Move, n: number): Promise<void> => {
    let expected: unknown = undefined;
    let came: unknown = undefined;
    let same = true;
    try {
      if (move.do === "send") {
        expected = move.expect;
        const reply = await app.send(move.id, move.input, move.payload);
        firsts.set(move.id, reply);
        came = reply;
        same =
          move.only === "tag"
            ? "failed" in reply && tagOf(reply) === tagOf(expected)
            : isDeepStrictEqual(reply, expected);
      } else if (move.do === "resend") {
        const earlier = script.find((m) => m.do === "send" && m.id === move.id);
        if (earlier === undefined || earlier.do !== "send")
          throw new Error(`no earlier send ${move.id}`);
        expected = firsts.get(move.id);
        came = await app.send(move.id, earlier.input, earlier.payload);
        same = expected !== undefined && isDeepStrictEqual(came, expected);
      } else if (move.do === "read") {
        expected = move.expect;
        came = await app.read(move.name, move.argument);
        same = isDeepStrictEqual(came, expected);
      } else if (move.do === "events") {
        expected = move.expect;
        came = await app.events();
        same = isDeepStrictEqual(came, expected);
      } else {
        await app.reopen();
      }
    } catch (error) {
      came = { threw: String(error) };
      same = false;
    }
    steps.push({ n, move, expected, came, same });
  };
  const outcome = (): Outcome => ({ steps, first: steps.find((s) => !s.same)?.n ?? null });
  return { one, outcome };
};

const newDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "study-"));

export const play = async (open: Open): Promise<Outcome> => playAcross(open, open, script.length);

/** Plays the first `at` moves on `before`, closes, opens the same folder with `after` and plays the rest. */
export const playAcross = async (before: Open, after: Open, at: number): Promise<Outcome> => {
  const dir = newDir();
  const s = session();
  let app = await before(dir);
  try {
    for (let i = 0; i < script.length; i++) {
      if (i === at) {
        await app.close();
        app = await after(dir);
      }
      await s.one(app, script[i]!, i + 1);
    }
  } finally {
    await app.close();
  }
  return s.outcome();
};
