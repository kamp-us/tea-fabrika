/**
 * A reference driver in plain TypeScript, with no Effect at all. It exists to prove that the suite can pass, and its
 * broken variants prove that the suite can fail. It is a test fixture, not a contender, though its size is a fair
 * measure of how small "one atomic write per step, with an outbox" can be.
 *
 * Each process is one JSON file. A step writes the new state, the events it said, the id it handled and the messages
 * it owes to other processes in one atomic file write. Owed messages are then delivered under ids that never change,
 * and marked as sent in a second write.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Change, Driver, Host, Input, Running, Said } from "../driver.ts";

interface Note {
  readonly id: number;
  readonly text: string;
  readonly archived: boolean;
}

interface Owed {
  readonly to: string;
  readonly input: Input;
}

interface Saved {
  /** The program's own state. */
  state: any;
  said: Array<Said>;
  handled: Record<string, true>;
  owed: Array<Owed>;
  /** How many messages this process has ever owed, for ids that never repeat. */
  sent: number;
}

/** Ways to break the reference on purpose, to check that the suite notices. */
export interface Faults {
  /** Handle an input again when its id comes a second time. */
  readonly forgetHandled?: boolean;
  /** Write the state and the events in two writes, so that a kill can fall between them. */
  readonly twoWrites?: boolean;
  /** Keep the notes in memory only. */
  readonly forgetNotes?: boolean;
  /** Let undo give note ids out again. */
  readonly reuseIds?: boolean;
  /** Keep what undo and redo need in memory only, so that a reopened copy knows the visible notes and no more. */
  readonly forgetHistory?: boolean;
}

type Step = (
  state: any,
  input: Input,
  host: Host,
) => Promise<{ state: any; said: Array<Said> }>;

const say = (tag: string, data: unknown): Said => ({ tag, data });

const notes =
  (faults: Faults): Step =>
  async (before, input) => {
    const state: { history: Array<Array<Note>>; at: number; next: number } =
      before ?? {
        history: [[]],
        at: 0,
        next: 1,
      };
    const now = state.history[state.at]!;
    const data = input.data as any;
    const change = (next: Array<Note>, nextId = state.next) => ({
      history: [...state.history.slice(0, state.at + 1), next],
      at: state.at + 1,
      next: nextId,
    });
    switch (input.tag) {
      case "save": {
        const note = { id: state.next, text: data.text, archived: false };
        return {
          state: change([...now, note], state.next + 1),
          said: [say("saved", { id: note.id, text: note.text })],
        };
      }
      case "find": {
        const held = now
          .filter((note) => !note.archived && note.text.includes(data.text))
          .map(({ id, text }) => ({ id, text }));
        return {
          state,
          said: [say("found", { text: data.text, notes: held })],
        };
      }
      case "archive": {
        const note = now.find((each) => each.id === data.id && !each.archived);
        if (note === undefined)
          return { state, said: [say("missing", { id: data.id })] };
        return {
          state: change(
            now.map((each) =>
              each.id === data.id ? { ...each, archived: true } : each,
            ),
          ),
          said: [say("archived", { id: data.id })],
        };
      }
      case "undo": {
        if (state.at === 0) return { state, said: [] };
        const back = state.history[state.at - 1]!;
        const next =
          faults.reuseIds === true
            ? Math.max(0, ...back.map((note) => note.id)) + 1
            : state.next;
        return { state: { ...state, at: state.at - 1, next }, said: [] };
      }
      case "redo":
        return {
          state:
            state.at < state.history.length - 1
              ? { ...state, at: state.at + 1 }
              : state,
          said: [],
        };
      default:
        return { state, said: [] };
    }
  };

const watch: Step = async (before, input, host) => {
  const state: { told: Record<string, string> } = before ?? { told: {} };
  const changes = await host.changes("repo");
  if (input.tag === "scan")
    return { state, said: [say("scanned", { changes })] };
  const told = { ...state.told };
  const said: Array<Said> = [];
  for (const each of changes) {
    if (told[each.path] === each.change) continue;
    told[each.path] = each.change;
    said.push(say("changed", { path: each.path, change: each.change }));
  }
  return { state: { told }, said };
};

const brief: Step = async (before, input) => {
  const state: {
    notes: Array<{ id: number; text: string }>;
    told: Record<string, { change: string; ids: string }>;
  } = before ?? { notes: [], told: {} };
  const data = input.data as any;
  if (input.tag === "heard")
    return {
      state: data.text === "" ? { ...state, notes: data.notes } : state,
      said: [],
    };
  if (input.tag !== "changed") return { state, said: [] };
  const about = state.notes.filter((note) => note.text.includes(data.path));
  const ids = about.map((note) => note.id).join();
  const last = state.told[data.path];
  const next = {
    ...state,
    told: { ...state.told, [data.path]: { change: data.change, ids } },
  };
  if (last !== undefined && last.change === data.change && last.ids === ids)
    return { state: next, said: [say("repeated", { path: data.path })] };
  if (about.length === 0)
    return { state: next, said: [say("unmatched", { path: data.path })] };
  return {
    state: next,
    said: [say("matched", { path: data.path, notes: about })],
  };
};

/** Which event of which process feeds which input of which other process. */
const connections: Record<
  string,
  Record<string, { to: string; input: string }>
> = {
  "notes-a": { found: { to: "brief", input: "heard" } },
  watch: { changed: { to: "brief", input: "changed" } },
};

class Killed extends Error {}

export const make = (name: string, faults: Faults = {}): Driver => {
  /** Notes that the broken variant keeps outside the file. It dies with the running copy. */
  return {
    name,
    can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
    start: async (dir, host) => {
      const programs: Record<string, Step> = {
        "notes-a": notes(faults),
        "notes-b": notes(faults),
        watch,
        brief,
      };
      let dead = false;
      let armed = Number.POSITIVE_INFINITY;
      const memory = new Map<string, any>();
      const file = (process: string) => join(dir, `${process}.json`);
      const read = (process: string): Saved =>
        existsSync(file(process))
          ? JSON.parse(readFileSync(file(process), "utf8"))
          : { state: undefined, said: [], handled: {}, owed: [], sent: 0 };
      const write = (process: string, saved: Saved): void => {
        armed -= 1;
        if (armed <= 0) {
          dead = true;
          throw new Killed("killed at a storage call");
        }
        writeFileSync(`${file(process)}.tmp`, JSON.stringify(saved));
        renameSync(`${file(process)}.tmp`, file(process));
      };
      const alive = (): void => {
        if (dead) throw new Killed("this copy was killed");
      };

      /** One at a time for each process, and the deliveries still under way. */
      const turns = new Map<string, Promise<unknown>>();
      let under = 0;
      let idle: Array<() => void> = [];

      const deliver = (process: string): void => {
        under += 1;
        void (async () => {
          try {
            for (;;) {
              alive();
              const saved = read(process);
              const first = saved.owed[0];
              if (first === undefined) return;
              await send(first.to, first.input);
              alive();
              const after = read(process);
              write(process, { ...after, owed: after.owed.slice(1) });
            }
          } catch {
            // A killed copy stops delivering. The next start picks the owed messages up again.
          } finally {
            under -= 1;
            if (under === 0) for (const wake of idle.splice(0)) wake();
          }
        })();
      };

      const step = async (process: string, input: Input): Promise<void> => {
        alive();
        const saved = read(process);
        if (saved.handled[input.id] === true && faults.forgetHandled !== true)
          return;
        const fresh =
          faults.forgetHistory === true &&
          process.startsWith("notes") &&
          !memory.has(process);
        if (fresh) memory.set(process, true);
        const kept: any = saved.state;
        const visible =
          fresh && kept !== undefined
            ? { history: [kept.history[kept.at]], at: 0, next: kept.next }
            : kept;
        const before =
          faults.forgetNotes === true && process.startsWith("notes")
            ? memory.get(process)
            : visible;
        const result = await programs[process]!(before, input, host);
        alive();
        if (faults.forgetNotes === true && process.startsWith("notes"))
          memory.set(process, result.state);
        const owed = [...saved.owed];
        let sent = saved.sent;
        for (const event of result.said) {
          const wire = connections[process]?.[event.tag];
          if (wire === undefined) continue;
          sent += 1;
          owed.push({
            to: wire.to,
            input: {
              id: `${process}/${sent}`,
              tag: wire.input,
              data: event.data,
            },
          });
        }
        const next: Saved = {
          state: result.state,
          said: [...saved.said, ...result.said],
          handled: { ...saved.handled, [input.id]: true },
          owed,
          sent,
        };
        if (faults.twoWrites === true) {
          write(process, { ...saved, state: next.state });
          write(process, next);
        } else {
          write(process, next);
        }
        if (owed.length > 0) deliver(process);
      };

      const send = (process: string, input: Input): Promise<void> => {
        const turn = (turns.get(process) ?? Promise.resolve()).then(
          () => step(process, input),
          () => step(process, input),
        );
        turns.set(process, turn);
        return turn;
      };

      // Messages owed when the last copy died go out now.
      for (const process of Object.keys(programs))
        if (read(process).owed.length > 0) deliver(process);

      const running: Running = {
        send: async (process, input) => {
          alive();
          await send(process, input);
        },
        settle: () =>
          new Promise((resolve, reject) => {
            const done = () =>
              dead ? reject(new Killed("this copy was killed")) : resolve();
            if (under === 0) done();
            else idle.push(done);
          }),
        said: async (process) => {
          alive();
          return read(process).said;
        },
        kill: async () => {
          dead = true;
          idle = [];
        },
        killAtStorageCall: (n) => {
          armed = n;
        },
      };
      return running;
    },
  };
};

export const driver = make("reference");
export type { Change };
