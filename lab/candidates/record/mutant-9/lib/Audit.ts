/**
 * Who changed what, and when: a view of a process's records. It keeps nothing of its own, wraps nothing, and a program
 * does not have to opt in. It also shows the messages of connections that the program refused.
 */
import { Stream } from "effect";
import type { Process } from "../program/index.ts";
import type { Step } from "../state/index.ts";

export interface Line {
  readonly step: number;
  readonly at: number;
  /** The input, or the command whose answer was taken. */
  readonly name: string | undefined;
  readonly id: string | undefined;
  /** The step that set this one off. */
  readonly root: number | undefined;
  /** The states it changed, one entry for each member of a family. */
  readonly changed: ReadonlyArray<string>;
  readonly said: ReadonlyArray<string>;
  readonly refused: unknown;
}

const lineOf = (record: Step.Record): Line => {
  const note = (record.note ?? {}) as typeof Process.Note.Type;
  return {
    step: record.seq,
    at: record.at,
    name: record.name,
    id: record.id,
    root: record.root,
    changed: record.writes.filter(({ state }) => !state.startsWith("Kalfa/")).map(({ key, state }) => (key === undefined ? state : `${state}(${JSON.stringify(key)})`)),
    said: (note.events ?? []).map((event) => (event as { readonly _tag: string })._tag),
    refused: note.refused,
  };
};

/** Every line so far. */
export const trail = (process: Process.Any) => Stream.map(process.journal.records(), lineOf);
/** Every line so far, and then each new one. */
export const follow = (process: Process.Any) => Stream.map(process.journal.follow(), lineOf);
