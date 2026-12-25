/**
 * The judge's runs, steered by the environment so one file serves every run:
 *   JUDGE=enumerate LENGTH=3            every history up to LENGTH over the small alphabet
 *   JUDGE=random SEED=1 N=200 LENGTH=10 seeded random histories, history i uses seed SEED*1000003+i
 *   REOPEN=1                            kill and open again after every move (the real reopens)
 *   TARGET=<name>                       a broken copy from mutants/index.ts; default is the real program
 *   RULES=seen                         judge by the rules as the program was seen to read them (LOG, question 1)
 *   ALPHABET=extra                     three more moves: a redo button sent to undo and back, an id used again for another input
 *   STOP=1                              stop at the first disagreement (for the broken copies)
 * It writes results/<TARGET>-<JUDGE>-<SEED>[-reopen].json and never fails: the result file is the answer.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { it } from "vitest";

import { notesLayer } from "../candidate2/pages.ts";
import { all, draw, every, extra, type Miss, type Op, run, shrink, small } from "./driver.ts";
import * as Model from "./model.ts";

const env = process.env;
const mode = env.JUDGE;
const seed = Number(env.SEED ?? 1);
const count = Number(env.N ?? 200);
const length = Number(env.LENGTH ?? (mode === "enumerate" ? 3 : 10));
const reopenEach = env.REOPEN === "1";
const target = env.TARGET ?? "real";
const stop = env.STOP === "1";
const rules = env.RULES === "seen" ? Model.asSeen : Model.rules;
const options = { reopenEach, rules };

it.runIf(mode === "enumerate" || mode === "random")(
  `judge ${mode} ${target}`,
  async () => {
    const layer =
      target === "real"
        ? notesLayer()
        : (await import("./mutants/index.ts")).mutants[target]!.layer;
    const started = Date.now();
    let ran = 0;
    let moves = 0;
    const found: Array<{
      n: number;
      seed?: number;
      history: ReadonlyArray<Op>;
      misses: ReadonlyArray<Miss>;
    }> = [];
    const kinds = new Map<
      string,
      { n: number; seed?: number; history: ReadonlyArray<Op>; count: number }
    >();
    const one = async (history: ReadonlyArray<Op>, its?: number) => {
      ran += 1;
      moves += history.length;
      const misses = await run(history, layer, options);
      if (misses.length === 0) return false;
      if (found.length < 50)
        found.push({ n: ran, ...(its === undefined ? {} : { seed: its }), history, misses });
      const kind = misses[0]!.field;
      const seen = kinds.get(kind);
      if (seen === undefined)
        kinds.set(kind, { n: ran, ...(its === undefined ? {} : { seed: its }), history, count: 1 });
      else seen.count += 1;
      return true;
    };
    if (mode === "enumerate") {
      out: for (let size = 1; size <= length; size++)
        for (const history of every(size, small)) if ((await one(history)) && stop) break out;
    } else
      for (let i = 0; i < count; i++) {
        const its = seed * 1000003 + i;
        if ((await one(draw(its, length, env.ALPHABET === "extra" ? extra : all), its)) && stop)
          break;
      }
    const ms = Date.now() - started;
    // Each distinct kind of disagreement, shrunk.
    const shrunk = [];
    for (const [kind, first] of kinds) {
      const least = await shrink(first.history, layer, options);
      shrunk.push({
        kind,
        firstAt: first.n,
        seed: first.seed,
        count: first.count,
        from: first.history,
        ...least,
      });
    }
    const result = {
      target,
      mode,
      seed,
      length,
      reopenEach,
      rules: env.RULES === "seen" ? "seen" : "mine",
      histories: ran,
      moves,
      ms,
      disagreeing: [...kinds.values()].reduce((sum, each) => sum + each.count, 0),
      shrunk,
      first: found.slice(0, 5),
    };
    const dir = join(import.meta.dirname, "results");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(
        dir,
        `${target}-${mode}-${mode === "random" ? seed : `len${length}`}${reopenEach ? "-reopen" : ""}${env.RULES === "seen" ? "-seen" : ""}${env.ALPHABET === "extra" ? "-extra" : ""}.json`,
      ),
      `${JSON.stringify(result, undefined, 1)}\n`,
    );
    console.log(
      `${target} ${mode}: ${ran} histories, ${moves} moves, ${ms} ms, ${result.disagreeing} disagree, kinds: ${shrunk
        .map(
          (each) =>
            `[${each.kind} x${each.count} first at ${each.firstAt}: ${each.history.join(", ")}]`,
        )
        .join(" ")}`,
    );
  },
  3_600_000,
);
