/**
 * The driver. It runs one history against the program and against the model, and compares after every move and every
 * reopen: the reply, the events on the record (the whole list, so a second announcement shows), `active`, `nextUndo`,
 * `nextRedo`, the read `find`, outstanding work (`behind`), and that a resend adds no step.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Layer } from "effect";

import { Notes } from "../candidate2/pages.ts";
import { flat, open, rows, said } from "../test/kit.ts";
import * as Model from "./model.ts";

/** One move of a history, as plain text, so a history can be printed, saved and run again. */
export type Op =
  | "save milk"
  | "save tea"
  | "save milk tea"
  | "archive 1"
  | "archive 2"
  | "archive 3"
  /** Read the button now and use it. */
  | "undo"
  | "redo"
  /** A caller reads both buttons and keeps them. */
  | "hold A"
  | "hold B"
  /** A caller sends the undo button it kept, however old. */
  | "undoThe A"
  | "undoThe B"
  | "redoThe A"
  | "redoThe B"
  /** The last message, with the same id, again. */
  | "resend"
  | "reopen"
  /** Send, kill before the reply is seen, open again, send the same id again. */
  | "kill save tea"
  | "kill archive 1"
  | "kill undo"
  | "kill redo"
  /** A caller sends its kept redo button to undo, or its kept undo button to redo. */
  | "crossUndo A"
  | "crossRedo A"
  /** The last message id again, but as a save of other text. */
  | "resend other";

export const small: ReadonlyArray<Op> = [
  "save milk",
  "save tea",
  "archive 1",
  "undo",
  "redo",
  "hold A",
  "undoThe A",
  "redoThe A",
  "resend",
  "reopen",
];
export const all: ReadonlyArray<Op> = [
  ...small,
  "save milk tea",
  "archive 2",
  "archive 3",
  "hold B",
  "undoThe B",
  "redoThe B",
  "kill save tea",
  "kill archive 1",
  "kill undo",
  "kill redo",
];

/** The wider alphabet, kept apart so the seeds of runs over `all` stay the same. */
export const extra: ReadonlyArray<Op> = [...all, "crossUndo A", "crossRedo A", "resend other"];

export interface Miss {
  readonly at: number;
  readonly op: Op;
  readonly field: string;
  readonly program: string;
  readonly model: string;
}
export interface Options {
  /** Kill and open again after every move, and compare again. */
  readonly reopenEach?: boolean;
  readonly rules?: Model.Rules;
  readonly dir?: string;
}
interface Hand {
  undo?: { readonly token: string; readonly key: number };
  redo?: { readonly token: string; readonly key: number };
}
const base = process.env.JUDGE_TMP || tmpdir();
const answer = (how: string): Model.Reply => {
  const exit = JSON.parse(how);
  if (exit._tag === "Success") return Model.ok(exit.value);
  return Model.failed(exit.cause?.reasons?.[0]?.error?._tag ?? how.slice(0, 200));
};
const query = (p: Awaited<ReturnType<typeof open>>, word: string) =>
  p.run((p.p.view as any)("read:find", { word })) as Promise<ReadonlyArray<number>>;

/** Runs one history. It stops at the first move that disagrees and gives every field that differs there. */
export const run = async (
  history: ReadonlyArray<Op>,
  layer: Layer.Layer<any, never, never>,
  { reopenEach = false, rules = Model.rules, dir: given }: Options = {},
): Promise<ReadonlyArray<Miss>> => {
  const dir = given ?? mkdtempSync(join(base, "judge-"));
  let p = await open(dir, Notes, layer);
  let world = Model.empty;
  let events: ReadonlyArray<Model.Event> = [];
  const hands: Record<string, Hand> = { A: {}, B: {} };
  let last: { tag: string; data: unknown; move: Model.Move } | undefined;
  let n = 0;
  const misses: Array<Miss> = [];
  try {
    const again = async () => {
      await p.kill();
      p = await open(dir, Notes, layer);
    };
    const look = async (at: number, op: Op, when: string) => {
      const differ = (field: string, program: unknown, model: unknown) => {
        if (flat(program) !== flat(model))
          misses.push({
            at,
            op,
            field: `${field}${when}`,
            program: flat(program),
            model: flat(model),
          });
      };
      differ("events", said(dir, "p"), events);
      differ("active", await p.read("active"), Model.active(world));
      for (const [name, want] of [
        ["nextUndo", Model.nextUndo(world)],
        ["nextRedo", Model.nextRedo(world)],
      ] as const) {
        const got = await p.read(name);
        differ(
          name,
          { _tag: got._tag, of: got.of },
          { _tag: want._tag, of: want._tag === "Ready" ? want.of : undefined },
        );
        // A caller's kept button is the same text as the one shown now exactly when the model says it is the same edit.
        for (const [who, hand] of Object.entries(hands)) {
          const kept = name === "nextUndo" ? hand.undo : hand.redo;
          if (kept === undefined || want._tag !== "Ready" || got._tag !== "Ready") continue;
          differ(`${name} is ${who}'s kept button`, got.edit === kept.token, want.key === kept.key);
        }
      }
      differ("find milk", await query(p, "milk"), Model.find(world, "milk"));
      differ("find tea", await query(p, "tea"), Model.find(world, "tea"));
      differ("behind", await p.read("behind"), []);
    };
    const send = async (
      at: number,
      op: Op,
      tag: string,
      data: unknown,
      move: Model.Move,
      kill: boolean,
    ) => {
      let how: string;
      if (kill) {
        // The reply is never seen. The step may or may not have been kept: the resend must give one result either way.
        p.how(tag, data, move.msg).catch(() => undefined);
        await again();
        how = await p.how(tag, data, move.msg);
      } else how = await p.how(tag, data, move.msg);
      const next = Model.step(world, move, rules);
      world = next.world;
      events = [...events, ...next.events];
      last = { tag, data, move };
      if (answer(how) !== next.reply)
        misses.push({ at, op, field: "reply", program: answer(how), model: next.reply });
    };
    for (const [at, op] of history.entries()) {
      const kill = op.startsWith("kill ");
      const [verb, arg] = (kill ? op.slice(5) : op).split(/ (.*)/) as [string, string | undefined];
      const msg = `m${n++}`;
      if (verb === "save")
        await send(at, op, "save", { text: arg }, { t: "save", text: arg!, msg }, kill);
      else if (verb === "archive")
        await send(
          at,
          op,
          "archive",
          { id: Number(arg) },
          { t: "archive", id: Number(arg), msg },
          kill,
        );
      else if (verb === "undo" || verb === "redo") {
        const got = await p.read(verb === "undo" ? "nextUndo" : "nextRedo");
        const want = verb === "undo" ? Model.nextUndo(world) : Model.nextRedo(world);
        await send(
          at,
          op,
          verb,
          { edit: got._tag === "Ready" ? got.edit : "never-given" },
          {
            t: verb,
            key: want._tag === "Ready" && got._tag === "Ready" ? want.key : undefined,
            msg,
          },
          kill,
        );
      } else if (verb === "hold") {
        const [undo, redo] = [await p.read("nextUndo"), await p.read("nextRedo")];
        const [wantUndo, wantRedo] = [Model.nextUndo(world), Model.nextRedo(world)];
        hands[arg!] = {
          ...(undo._tag === "Ready" && wantUndo._tag === "Ready"
            ? { undo: { token: undo.edit, key: wantUndo.key } }
            : {}),
          ...(redo._tag === "Ready" && wantRedo._tag === "Ready"
            ? { redo: { token: redo.edit, key: wantRedo.key } }
            : {}),
        };
      } else if (verb === "undoThe" || verb === "redoThe") {
        const kept = verb === "undoThe" ? hands[arg!]!.undo : hands[arg!]!.redo;
        const tag = verb === "undoThe" ? "undo" : "redo";
        await send(
          at,
          op,
          tag,
          { edit: kept?.token ?? "never-given" },
          { t: tag, key: kept?.key, msg },
          false,
        );
      } else if (verb === "crossUndo" || verb === "crossRedo") {
        // MY RULE was: a redo button is no undo button, so the answer is `changed`. The program reads a button as the
        // name of its edit, good for whichever list the edit is on top of (LOG, question 3). `CROSS=mine` keeps my rule.
        const kept = verb === "crossUndo" ? hands[arg!]!.redo : hands[arg!]!.undo;
        const tag = verb === "crossUndo" ? "undo" : "redo";
        const key = process.env.CROSS === "mine" ? undefined : kept?.key;
        await send(
          at,
          op,
          tag,
          { edit: kept?.token ?? "never-given" },
          { t: tag, key, msg },
          false,
        );
      } else if (verb === "resend") {
        if (last !== undefined) {
          const before = rows(dir, "steps/p").length;
          const move = last.move;
          if (arg === "other" && flat([last.tag, last.data]) !== flat(["save", { text: "tea" }])) {
            // MY RULE was: the saved answer whatever is sent with the id. WRONG: the stand-in's `Process.ts` says "the
            // same id with another content is a defect". So the rule here is: a defect, and nothing changes.
            const how = await p.how("save", { text: "tea" }, move.msg);
            if (!how.includes('"_tag":"Die"'))
              misses.push({
                at,
                op,
                field: "reply",
                program: how.slice(0, 200),
                model: "a defect",
              });
          } else await send(at, op, last.tag, last.data, move, false);
          const added = rows(dir, "steps/p").length - before;
          if (added !== 0)
            misses.push({
              at,
              op,
              field: "steps added by a resend",
              program: String(added),
              model: "0",
            });
        }
      } else if (verb === "reopen") await again();
      await look(at, op, "");
      if (reopenEach && misses.length === 0) {
        await again();
        await look(at, op, " after a reopen");
      }
      if (misses.length > 0) break;
    }
  } finally {
    await p.kill();
    if (given === undefined) rmSync(dir, { recursive: true, force: true });
  }
  return misses;
};

/** A small seeded generator (mulberry32), so a run is the same from its printed seed. */
export const random = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
export const draw = (
  seed: number,
  length: number,
  from: ReadonlyArray<Op> = all,
): ReadonlyArray<Op> => {
  const next = random(seed);
  return Array.from({ length }, () => from[Math.floor(next() * from.length)]!);
};
/** Every history of exactly `length` moves over `from`. */
export function* every(length: number, from: ReadonlyArray<Op>): Generator<ReadonlyArray<Op>> {
  if (length === 0) return yield [];
  for (const head of every(length - 1, from)) for (const op of from) yield [...head, op];
}

/** Takes moves away, one at a time, while the same field still disagrees. */
export const shrink = async (
  history: ReadonlyArray<Op>,
  layer: Layer.Layer<any, never, never>,
  options: Options = {},
) => {
  const kind = (misses: ReadonlyArray<Miss>) => misses[0]?.field;
  let best = history;
  let misses = await run(best, layer, options);
  const want = kind(misses);
  best = best.slice(0, (misses[0]?.at ?? best.length - 1) + 1);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = best.length - 1; i >= 0; i--) {
      const shorter = best.filter((_, at) => at !== i);
      const found = await run(shorter, layer, options);
      if (found.length > 0 && kind(found) === want) {
        best = shorter;
        misses = found;
        changed = true;
      }
    }
  }
  return { history: best, misses };
};
