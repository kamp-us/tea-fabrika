/**
 * Undo for the rival, as one `Use`: a slice, a pure fold, two inputs and two outputs. The author writes one line.
 * It keeps each edit as the kernel's own patches of the keys it is over, so the cost on record is the candidate's.
 */
import { Schema } from "effect";

import * as Patch from "../../../candidates/joined/kalfa/Patch.ts";
import type { Model, Use } from "./Machine.ts";

const Act = Schema.Struct({
  id: Schema.String,
  of: Schema.String,
  /** The step asked for outside work. Its state can go back and its ask cannot, so it does not go back. */
  asked: Schema.Boolean,
  changes: Schema.Record(Schema.String, Schema.Struct({ redo: Patch.Patch, undo: Patch.Patch })),
  /** A mark of each key right after the edit, and right after it was taken back. */
  marks: Schema.Record(Schema.String, Schema.String),
  back: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
type Act = typeof Act.Type;
const Slice = Schema.Struct({
  origin: Schema.optionalKey(Schema.String),
  n: Schema.Int,
  done: Schema.Array(Act),
  undone: Schema.Array(Act),
});
type Slice = typeof Slice.Type;
export const Choice = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("Blocked", { of: Schema.String, reason: Schema.String }),
  Schema.TaggedStruct("Ready", { of: Schema.String, edit: Schema.String }),
]);
type Choice = typeof Choice.Type;

const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};
const same = (model: Model, marks: Readonly<Record<string, string>>) =>
  Object.entries(marks).every(([key, kept]) => mark(model[key]) === kept);

export const use = (
  key: string,
  {
    over,
    names = {},
  }: {
    readonly over: ReadonlyArray<string>;
    readonly names?: {
      readonly undo?: string;
      readonly redo?: string;
      readonly nextUndo?: string;
      readonly nextRedo?: string;
    };
  },
): Use => {
  const [undo, redo] = [names.undo ?? "undo", names.redo ?? "redo"];
  const next = (model: Model): Choice => {
    const act = (model[key] as Slice).done.at(-1);
    if (act === undefined) return { _tag: "Empty" };
    if (act.asked) return { _tag: "Blocked", of: act.of, reason: "asked" };
    return same(model, act.marks)
      ? { _tag: "Ready", of: act.of, edit: act.id }
      : { _tag: "Blocked", of: act.of, reason: "moved" };
  };
  const again = (model: Model): Choice => {
    const act = (model[key] as Slice).undone.at(-1);
    if (act === undefined) return { _tag: "Empty" };
    return same(model, act.back ?? {})
      ? { _tag: "Ready", of: act.of, edit: act.id }
      : { _tag: "Blocked", of: act.of, reason: "moved" };
  };
  const put = (model: Model, act: Act, way: "redo" | "undo") =>
    Object.fromEntries(
      Object.entries(act.changes).map(([name, change]) => [
        name,
        Patch.apply(change[way], model[name] as Schema.Json),
      ]),
    );
  return {
    key,
    slice: Slice,
    init: (): Slice => ({ n: 0, done: [], undone: [] }),
    fold: (slice: Slice, before, after, step): Slice => {
      // Its own two inputs have already moved the edit. An answer of outside work is no edit: it only moves the marks.
      if (step.name === undo || step.name === redo || step.kind === "answer") return slice;
      const changed = over.filter((name) => mark(before[name]) !== mark(after[name]));
      if (changed.length === 0) return slice;
      const changes = Object.fromEntries(
        changed.map((name) => [
          name,
          {
            redo: Patch.between(before[name] as Schema.Json, after[name] as Schema.Json)!,
            undo: Patch.between(after[name] as Schema.Json, before[name] as Schema.Json)!,
          },
        ]),
      );
      const origin = slice.origin ?? step.nonce;
      const act: Act = {
        id: `${origin}.${slice.n + 1}.${mark(changes).split(".")[1]}`,
        of: step.name,
        asked: step.asked,
        changes,
        marks: Object.fromEntries(changed.map((name) => [name, mark(after[name])])),
      };
      return { origin, n: slice.n + 1, done: [...slice.done, act], undone: [] };
    },
    inputs: {
      [undo]: {
        payload: { edit: Schema.String },
        success: Schema.Literals(["undone", "changed", "blocked"]),
        run: (model: Model, { edit }: { edit: string }) => {
          const slice = model[key] as Slice;
          const [choice, act] = [next(model), slice.done.at(-1)];
          if (act?.id !== edit) return { answer: "changed" };
          if (choice._tag !== "Ready") return { answer: "blocked" };
          const values = put(model, act, "undo");
          const back = Object.fromEntries(
            Object.entries(values).map(([name, value]) => [name, mark(value)]),
          );
          return {
            model: {
              ...values,
              [key]: {
                ...slice,
                done: slice.done.slice(0, -1),
                undone: [...slice.undone, { ...act, back }],
              },
            },
            answer: "undone",
          };
        },
      },
      [redo]: {
        payload: { edit: Schema.String },
        success: Schema.Literals(["redone", "changed", "blocked"]),
        run: (model: Model, { edit }: { edit: string }) => {
          const slice = model[key] as Slice;
          const [choice, act] = [again(model), slice.undone.at(-1)];
          if (act?.id !== edit) return { answer: "changed" };
          if (choice._tag !== "Ready") return { answer: "blocked" };
          const { back: _, ...done } = act;
          return {
            model: {
              ...put(model, act, "redo"),
              [key]: { ...slice, done: [...slice.done, done], undone: slice.undone.slice(0, -1) },
            },
            answer: "redone",
          };
        },
      },
    },
    outputs: {
      [names.nextUndo ?? "nextUndo"]: { schema: Choice, read: next },
      [names.nextRedo ?? "nextRedo"]: { schema: Choice, read: again },
    },
  };
};
