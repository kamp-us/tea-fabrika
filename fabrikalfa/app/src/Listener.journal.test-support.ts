// What a process's journal holds, read from its own Ledger rows for the laws of size: each engine record in order, and what a checkpoint
// would hold on every applied one, worked out from the rows before it. The engine writes a checkpoint on about every hundredth applied record
// only, so a law compares the real ones with these and then holds every record to the same limits. Nothing here asks the engine.
// The rows are taken in the shape the engine writes today: a journal of another shape fails the law, which is then to be read again.
import type { Schema } from "effect";

/** One owed piece of work, by the engine's own number. */
interface Owed {
  readonly id: number;
  readonly effect: Schema.Json;
}

/** A record as its row holds it. `opened` is no record of the engine's: it counts the opens of the journal. */
type Entry =
  | { readonly _tag: "opened" }
  | { readonly _tag: "birth"; readonly owed: ReadonlyArray<Owed> }
  | {
      readonly _tag: "message";
      readonly id: string;
      readonly msg: Schema.JsonObject & { readonly _tag: string };
      readonly answerTo?: number;
    }
  | {
      readonly _tag: "applied";
      readonly sourceId: string;
      readonly state: Schema.JsonObject;
      readonly owed: ReadonlyArray<Owed>;
    }
  | { readonly _tag: "receipt" }
  | { readonly _tag: "confirmed"; readonly event: { readonly id: number } };

/** One row's body: the record, and a checkpoint when the engine wrote one into it. */
export interface Frame {
  readonly record: Entry;
  readonly snapshot?: { readonly state: Schema.Json } | null;
  readonly anchor?: {
    readonly pending: ReadonlyArray<Schema.Json>;
    readonly owed: ReadonlyArray<Schema.Json>;
  };
}

/** What a checkpoint holds: the state after its record, every message not applied before it, and every piece of work owed before it. */
interface Checkpoint {
  readonly state: Schema.Json;
  readonly pending: ReadonlyArray<unknown>;
  readonly owed: ReadonlyArray<unknown>;
}

/** One applied record: the message it applied, the checkpoint it would hold, and the one it does hold. */
interface Applied {
  readonly msg: Schema.JsonObject & { readonly _tag: string };
  readonly record: Extract<Entry, { _tag: "applied" }>;
  readonly would: Checkpoint;
  readonly real: Checkpoint | undefined;
}

/** Every applied record of a journal, in order, and how many messages and pieces of work are left at its end. */
export const appliedIn = (rows: ReadonlyArray<Frame>) => {
  const pending: Array<{
    readonly seq: number;
    readonly record: Extract<Entry, { _tag: "message" }>;
  }> = [];
  const owed = new Map<number, Owed>();
  const applied: Array<Applied> = [];
  let seq = 0;
  const owe = (all: ReadonlyArray<Owed>) => {
    for (const one of all) owed.set(one.id, one);
  };
  for (const { record, snapshot, anchor } of rows) {
    if (record._tag === "opened") continue;
    seq += 1;
    switch (record._tag) {
      case "birth":
        owe(record.owed);
        break;
      case "message":
        if (record.answerTo !== undefined) owed.delete(record.answerTo);
        pending.push({ seq, record });
        break;
      case "confirmed":
        owed.delete(record.event.id);
        break;
      case "receipt":
        pending.shift();
        break;
      case "applied": {
        const [source] = pending;
        if (source?.record.id !== record.sourceId) throw new Error("a record out of order");
        applied.push({
          msg: source.record.msg,
          record,
          would: { state: record.state, pending: [...pending], owed: [...owed.values()] },
          real:
            snapshot && anchor
              ? { state: snapshot.state, pending: anchor.pending, owed: anchor.owed }
              : undefined,
        });
        pending.shift();
        owe(record.owed);
      }
    }
  }
  return { applied, pending: pending.length, owed: [...owed.values()] };
};

/** The parts of an entry that have a size of their own. */
type Part = "state" | "message" | "event" | "request" | "joint" | "return" | "timer";

const partOf = (value: Schema.JsonObject): Part | undefined => {
  if ("watches" in value && "ended" in value && "catchUp" in value) return "state";
  if (value["_tag"] === "tool_answer") return "message";
  if (value["name"] === "answered" && "data" in value) return "event";
  // (a joint read's request holds one for each watch, so it has a size of its own)
  if (value["_tag"] === "requested")
    return JSON.stringify(value).includes('"listener.readAll"') ? "joint" : "request";
  if (value["_tag"] === "returned") return "return";
  return typeof value["ref"] === "string" && typeof value["at"] === "number" ? "timer" : undefined;
};

type Parts = Readonly<
  Record<Part, { readonly count: number; readonly bytes: number; readonly total: number }>
>;

/** How often each part is in a value, the most bytes one of them has, and the bytes of them all. A part is not looked into, so what it holds is counted once. */
export const partsIn = (value: unknown): Parts => {
  const none = () => ({ count: 0, bytes: 0, total: 0 });
  const parts = {
    state: none(),
    message: none(),
    event: none(),
    request: none(),
    joint: none(),
    return: none(),
    timer: none(),
  };
  const walk = (one: unknown): void => {
    if (one === null || typeof one !== "object") return;
    if (!Array.isArray(one)) {
      // SAFETY: a row's body is JSON, so an object in it that is no array is a JSON object.
      const part = partOf(one as Schema.JsonObject);
      if (part !== undefined) {
        parts[part].count += 1;
        const size = Buffer.byteLength(JSON.stringify(one));
        parts[part].bytes = Math.max(parts[part].bytes, size);
        parts[part].total += size;
        return;
      }
    }
    for (const each of Object.values(one)) walk(each);
  };
  walk(value);
  return parts;
};
