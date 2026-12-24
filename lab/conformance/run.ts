/**
 * Runs a list of operations against a driver and the reference side by side, with the kills and repeats a plan asks
 * for, and returns the first place where the two part.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Change, Driver, Host, Input, Running, Said } from "./driver.ts";
import { apply, empty, type Expected, type Op } from "./model.ts";

export interface Plan {
  /** Kill and start again after the operation at each of these positions. */
  readonly killAfter?: ReadonlySet<number>;
  /** Deliver the operation at a position this many times in all, under one id. */
  readonly repeat?: ReadonlyMap<number, number>;
  /** Deliver the operation at the first position once more, under its old id, after the one at the second. */
  readonly late?: ReadonlyArray<readonly [number, number]>;
  /** Before the operation at a position, arm a kill at this storage call. Then start again and send it again. */
  readonly killInside?: ReadonlyMap<number, number>;
}

export interface Outcome {
  readonly ok: boolean;
  /** Where the driver and the reference part, in plain words, or what the driver threw. */
  readonly parted: string | undefined;
  /** How many times the host was asked, and how many `poll` and `scan` operations asked it. */
  readonly hostCalls: number;
  readonly hostAsks: number;
  /** Every note id the driver gave, in the order of the saves, for each process. */
  readonly ids: Record<string, ReadonlyArray<unknown>>;
}

const processes = ["notes-a", "notes-b", "watch", "brief"] as const;

const show = (value: unknown): string => JSON.stringify(value);

export const run = async (driver: Driver, ops: ReadonlyArray<Op>, plan: Plan = {}): Promise<Outcome> => {
  const dir = mkdtempSync(join(tmpdir(), `conformance-${driver.name}-`));
  let answer: ReadonlyArray<Change> = [];
  let hostCalls = 0;
  const host: Host = {
    changes: async () => {
      hostCalls += 1;
      return answer;
    },
  };
  const world = empty();
  /** The id the driver gave to each save, by process and save order. */
  const ids: Record<string, Array<unknown>> = { "notes-a": [], "notes-b": [] };
  /** How many canonical events of each process were already checked. */
  const checked: Record<string, number> = { "notes-a": 0, "notes-b": 0, watch: 0, brief: 0 };
  let hostAsks = 0;
  let running: Running | undefined;

  const input = (op: Op, at: number): Input => {
    const id = `op-${at}`;
    switch (op.tag) {
      case "save":
        return { id, tag: "save", data: { text: op.text } };
      case "find":
        return { id, tag: "find", data: { text: op.text } };
      case "archive":
        // A note that was never saved here has no id to name: the generator never draws one.
        return { id, tag: "archive", data: { id: ids[op.on]![op.note] } };
      case "undo":
      case "redo":
        return { id, tag: op.tag, data: {} };
      case "scan":
      case "poll":
        return { id, tag: op.tag, data: {} };
      case "changed":
        return { id, tag: "changed", data: { path: op.path, change: op.change } };
    }
  };

  const matches = (process: string, want: Expected, got: Said): boolean => {
    if (want.tag !== got.tag) return false;
    const data = got.data as Record<string, any>;
    const bound = ids[process === "brief" ? "notes-a" : process] ?? [];
    const sameNotes = (refs: ReadonlyArray<{ ref: number; text: string }>, notes: unknown): boolean =>
      Array.isArray(notes) &&
      notes.length === refs.length &&
      refs.every((ref, i) => show(notes[i]?.id) === show(bound[ref.ref]) && notes[i]?.text === ref.text);
    switch (want.tag) {
      case "saved": {
        if (data["text"] !== want.note.text) return false;
        // The first sight of a save binds its id. A later sight must show the same one.
        if (bound.length === want.note.ref) bound.push(data["id"]);
        return show(bound[want.note.ref]) === show(data["id"]);
      }
      case "found":
        return data["text"] === want.text && sameNotes(want.notes, data["notes"]);
      case "archived":
      case "missing":
        return show(data["id"]) === show(bound[want.ref]);
      case "scanned":
        return show(data["changes"]) === show(want.changes);
      case "changed":
        return data["path"] === want.path && data["change"] === want.change;
      case "matched":
        return data["path"] === want.path && sameNotes(want.notes, data["notes"]);
      case "unmatched":
      case "repeated":
        return data["path"] === want.path;
    }
  };

  const compare = async (where: string): Promise<string | undefined> => {
    await running!.settle();
    for (const process of processes) {
      const want = world.said[process]!;
      const got = await running!.said(process);
      for (let i = checked[process]!; i < Math.max(want.length, got.length); i++) {
        const w = want[i];
        const g = got[i];
        if (w === undefined) return `${where}: ${process} said one event too many, #${i}: ${show(g)}`;
        if (g === undefined) return `${where}: ${process} did not say event #${i}: ${show(w)}`;
        if (!matches(process, w, g)) return `${where}: ${process} event #${i}: wanted ${show(w)}, got ${show(g)}`;
      }
      checked[process] = want.length;
    }
    return undefined;
  };

  try {
    running = await driver.start(dir, host);
    for (let at = 0; at < ops.length; at++) {
      const op = ops[at]!;
      if (op.on === "watch") {
        answer = op.host;
        hostAsks += 1;
      }
      const message = input(op, at);
      const inside = plan.killInside?.get(at);
      if (inside !== undefined && running.killAtStorageCall !== undefined) {
        running.killAtStorageCall(inside);
        const died = await running.send(op.on, message).then(
          () => false,
          () => true,
        );
        // The step may have ended before the armed call, and a delivery after it may still hit the kill.
        if (!died) await running.settle().catch(() => undefined);
        const alive = await running.said(op.on).then(
          () => true,
          () => false,
        );
        if (alive) running.killAtStorageCall(Number.POSITIVE_INFINITY);
        else running = await driver.start(dir, host);
        // The sender never saw the step confirmed for sure, so it sends again under the same id.
        await running.send(op.on, message);
      } else {
        const times = plan.repeat?.get(at) ?? 1;
        for (let n = 0; n < times; n++) await running.send(op.on, message);
      }
      apply(world, op);
      for (const [old, after] of plan.late ?? []) {
        if (after === at && old <= at) await running.send(ops[old]!.on, input(ops[old]!, old));
      }
      const parted = await compare(`after operation ${at} ${show(op)}`);
      if (parted !== undefined) return { ok: false, parted, hostCalls, hostAsks, ids };
      if (plan.killAfter?.has(at) === true) {
        await running.kill();
        running = await driver.start(dir, host);
        // A restart must neither lose nor add an event.
        for (const process of processes) checked[process] = 0;
        const again = await compare(`after the restart that followed operation ${at}`);
        if (again !== undefined) return { ok: false, parted: again, hostCalls, hostAsks, ids };
      }
    }
    return { ok: true, parted: undefined, hostCalls, hostAsks, ids };
  } catch (error) {
    return { ok: false, parted: `the driver threw: ${String(error)}`, hostCalls, hostAsks, ids };
  } finally {
    await running?.kill().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
};
