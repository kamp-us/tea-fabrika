/**
 * The challenger: one log of whole steps, and any number of undo commands over it.
 *
 * It watches every step and keeps what the step changed, in every state that can go back, whoever wrote it. So no writer
 * can be left out. An undo command is made `over` some states: it takes back the last step that touched one of them, and it
 * takes back all of that step. A step that something later has written over is not taken back: the command says so.
 * A read changes nothing, so it is not in the log. An answer that comes late is in the log and no command starts from it.
 *
 * Nothing in the kernel knows of it. It uses `Step.after`, `Step.apply`, `Step.invert` and `Step.apart`, and for the marks
 * below one thing that the kernel's index does not give: putting a saved change on a value (`Patch.apply`).
 */
import { Effect, Schema } from "effect";

import { State, Step } from "../../../../candidates/joined/kalfa/index.ts";
import * as Patch from "../../../../candidates/joined/kalfa/Patch.ts";
import { say } from "../../../edits/lib/Words.ts";

/**
 * `late`: the step was an answer of the outside world. It is kept, so that what it wrote over is not taken back, and no command starts from it.
 * `whole`: a state whose fields were to be picked, and the step's change to it was kept as one whole value. It cannot be picked, so it does not go back.
 */
const Act = Schema.Struct({
  of: Schema.String,
  late: Schema.optionalKey(Schema.Literal(true)),
  whole: Schema.optionalKey(Schema.String),
  /** The step asked for outside work. Its state could go back and its ask could not, so no command takes it back. */
  asked: Schema.optionalKey(Schema.Literal(true)),
  /** The place of the step in the process's record. It names this edit, and no other edit of the process has it. */
  at: Schema.optionalKey(Schema.Number),
  /** What a button holds to name this edit. See `Options.identity`. */
  id: Schema.optionalKey(Schema.String),
  changes: Schema.Array(Step.Change),
});
type Act = typeof Act.Type;
/**
 * `marks`: a short mark of the value of each state a command is over, as the last step this library saw left it. A value that
 * differs was changed by a step this library did not see, by code that ran without it. The places in the log are then worth
 * nothing, and the log is let go.
 */
const Log = Schema.Struct({
  /** The edits that are done are the members `base` to `top - 1` of the family `done`, but for the `holes`. */
  top: Schema.Number,
  base: Schema.Number,
  holes: Schema.Array(Schema.Number),
  /** The edits that were taken back, oldest first: the keys of their members in the family `gone`. */
  undone: Schema.Array(Schema.Number),
  /** The next key in `gone`. */
  next: Schema.Number,
  marks: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** A mark made once for this history in this record. Another process, or a fresh one under the same name, has another. */
  origin: Schema.optionalKey(Schema.String),
});
type Marks = Readonly<Record<string, string>>;

const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};
const apart = (a: Act, b: Act) =>
  a.changes.every((one) => b.changes.every((two) => Step.apart(one, two)));
/**
 * What can still be redone after `act`, read in the order a replay would take: the edit undone last comes first. An edit
 * that `act` wrote over is given up, and so is every edit that was made on top of one that is given up.
 */
const remaining = (undone: ReadonlyArray<Act>, act: Act, dependents: boolean): Array<Act> => {
  if (!dependents) return undone.filter((old) => apart(old, act));
  const gone = [...act.changes];
  const keep: Array<Act> = [];
  for (const old of undone.toReversed()) {
    if (old.changes.some((one) => gone.some((two) => !Step.apart(one, two))))
      gone.push(...old.changes);
    else keep.push(old);
  }
  return keep.reverse();
};
type Ops = Extract<Patch.Patch, { readonly ops: unknown }>;
const under = (fields: ReadonlyArray<string>, path: string) =>
  fields.some((field) => path === field || path.startsWith(`${field}/`));

/** What a button is shown. A program declares its output with this, and does not write the shape again. */
export const Choice = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("Blocked", { of: Schema.String, reason: Schema.String }),
  Schema.TaggedStruct("Ready", { of: Schema.String, edit: Schema.String }),
]);
/** The payload of an undo or a redo that names its edit, and what it answers. */
export const Edit = { edit: Schema.String };
export const Undone = Schema.Literals(["undone", "changed", "blocked"]);
export const Redone = Schema.Literals(["redone", "changed", "blocked"]);

export interface Options {
  readonly marks?: boolean;
  /** `false` is the library as it was first: a new edit gives up only the redos it wrote over itself. Kept to show what that loses. */
  readonly dependents?: boolean;
  /** For a state that is one record: the fields that go back, as paths (`/notes`). The others never go back. */
  readonly fields?: Readonly<Record<string, ReadonlyArray<string>>>;
  /**
   * How an edit is named for a button.
   * - `place`: the place of its step in the process's record. Two processes count alike, so the name means nothing outside one record.
   * - `origin`: the mark of this history, the place, and a mark of what the edit changed. It names one edit of one history.
   */
  readonly identity?: "place" | "origin";
  /**
   * What to do with a step that asked for outside work. `block` (the default since question 8): no command takes it
   * back, since its ask cannot go back. `keep`: as the library was before, the state goes back and the ask goes on.
   */
  readonly asks?: "block" | "keep";
  /**
   * How many edits the history holds. The whole history is one state, and the kernel reads, checks and compares a
   * state that a step touches, so a history with no end makes every edit cost more than the last (question 9).
   */
  readonly keep?: number;
}

export const make = (
  name = "edits",
  {
    asks = "block",
    dependents = true,
    fields = {},
    identity = "origin",
    keep,
    marks = true,
  }: Options = {},
) =>
  State.library(
    name,
    `Scoped.make("${name}")`,
    Effect.gen(function* () {
      const log = yield* State.make(`${name}/log`, {
        schema: Log,
        defaultValue: () => ({ top: 0, base: 0, holes: [], undone: [], next: 0 }),
        reversible: false,
      });
      /** One small state for each edit. A step reads and writes the one it needs, and never the whole history. */
      const member = { schema: Schema.NullOr(Act), defaultValue: () => null, reversible: false };
      const doneAt = yield* State.family(`${name}/done`, member);
      const goneAt = yield* State.family(`${name}/gone`, member);
      type Index = typeof Log.Type;
      const live = (index: Index) => index.top - index.base - index.holes.length;
      /** The edits that are done, newest first, read one at a time and only as far as the caller looks. */
      const newestFirst = (index: Index, from = index.top - 1) => {
        const seqs: Array<number> = [];
        for (let seq = from; seq >= index.base; seq--)
          if (!index.holes.includes(seq)) seqs.push(seq);
        return seqs;
      };
      /** The newest done edit that `touches` holds for, with every done edit after it. */
      const lastDone = Effect.fnUntraced(function* (index: Index, touches: (act: Act) => boolean) {
        const later: Array<Act> = [];
        for (const seq of newestFirst(index)) {
          const act = yield* State.get(doneAt(String(seq)));
          if (act === null) continue;
          if (touches(act)) return { seq, act, later: later.reverse() };
          later.push(act);
        }
        return undefined;
      });
      const goneActs = (index: Index) =>
        Effect.forEach(index.undone, (key) =>
          Effect.map(State.get(goneAt(String(key))), (act) => ({ key, act: act! })),
        );
      /** The index after the done edit at `seq` left. The top comes down over holes, so that the index stays small. */
      const without = (index: Index, seq: number) => {
        let top = index.top;
        let holes = seq === top - 1 ? index.holes : [...index.holes, seq];
        if (seq === top - 1) top--;
        while (top > index.base && holes.includes(top - 1)) {
          top--;
          holes = holes.filter((hole) => hole !== top);
        }
        return { ...index, top, holes };
      };
      /** Moves a done edit to the edits taken back. */
      const takeBack = (index: Index, seq: number, act: Act) =>
        Effect.andThen(
          Effect.andThen(
            State.set(doneAt(String(seq)), null),
            State.set(goneAt(String(index.next)), act),
          ),
          State.set(log, {
            ...without(index, seq),
            undone: [...index.undone, index.next],
            next: index.next + 1,
          }),
        );
      /** Keeps of the edits taken back only those in `kept`, and lets the others go. */
      const keepGone = Effect.fnUntraced(function* (
        index: Index,
        all: ReadonlyArray<{ readonly key: number; readonly act: Act }>,
        kept: ReadonlyArray<Act>,
      ) {
        const keys = all.filter(({ act }) => kept.includes(act)).map(({ key }) => key);
        for (const { key } of all)
          if (!keys.includes(key)) yield* State.set(goneAt(String(key)), null);
        return keys;
      });
      /** Every state that some undo command is over. A step that touched none of them is not kept. */
      const scoped = new Map<string, State.State<any>>();
      /** The families some command is over. A member is a state of its own, known only when a step writes it. */
      const families: Array<{ readonly prefix: string; readonly of: State.Family<any> }> = [];
      const memberOf = (name: string) => {
        if (scoped.has(name)) return;
        const family = families.find(({ prefix }) => name.startsWith(prefix));
        if (family === undefined) return;
        const key = name
          .slice(family.prefix.length)
          .split("/")
          .map((part) => part.replaceAll("%2F", "/").replaceAll("%25", "%"));
        scoped.set(name, family.of(...(key as [string, ...Array<string>])));
      };
      /**
       * The value of each of them, now. A limit: a library cannot ask for the saved form of a state, so this is right only where
       * the saved form is the value itself, as for the plain data here.
       */
      const values = Effect.suspend(() => {
        return Effect.flatMap(State.get(log), (kept) => {
          // After a reopen, the members of a family are known from the marks that were kept.
          for (const name of Object.keys(kept.marks ?? {})) memberOf(name);
          return current;
        });
      });
      const current = Effect.suspend(() =>
        Effect.map(
          Effect.forEach([...scoped], ([name, state]) =>
            Effect.map(State.get(state), (value) => [name, value as Schema.Json] as const),
          ),
          (all): Record<string, Schema.Json | undefined> => Object.fromEntries(all),
        ),
      );
      const marked = (now: Record<string, Schema.Json | undefined>): Marks =>
        marks
          ? Object.fromEntries(Object.entries(now).map(([name, value]) => [name, mark(value)]))
          : {};
      /** The state that a step this library did not see has changed, if there is one. */
      const away = (kept: Marks | undefined, held: Record<string, Schema.Json | undefined>) =>
        Object.keys(held).find(
          (name) => kept?.[name] !== undefined && kept[name] !== mark(held[name]),
        );

      yield* Step.after(
        name,
        Effect.fnUntraced(function* (step) {
          const all = step.changes.flatMap(({ reversible, ...change }) =>
            reversible ? [change] : [],
          );
          for (const { state } of all) memberOf(state);
          if (!all.some(({ state }) => scoped.has(state))) return;
          // The fields that go back are picked out of the change, by their paths. A change kept as one whole value has no paths.
          let whole: string | undefined;
          const changes = all.flatMap((change) => {
            const picked = fields[change.state];
            if (picked === undefined) return [change];
            if (!("ops" in change.redo && "ops" in change.undo)) {
              whole = change.state;
              return [change];
            }
            const pick = ({ ops }: Ops) => ({ ops: ops.filter(({ path }) => under(picked, path)) });
            const [redo, undo] = [pick(change.redo), pick(change.undo)];
            return redo.ops.length === 0 ? [] : [{ ...change, redo, undo }];
          });
          if (changes.length === 0) return;
          const now = yield* values;
          // A step that wrote the log is an undo or a redo of ours. It has looked for itself.
          if (step.changes.some(({ state }) => state === log.name))
            return yield* State.update(log, (all) => ({ ...all, marks: marked(now) }));
          const index = yield* State.get(log);
          const { marks: kept, origin: known } = index;
          const origin = known ?? globalThis.crypto.randomUUID().slice(0, 8);
          // What each state held before this step: its value now, with the step's change taken back.
          const before = { ...now };
          for (const change of all)
            if (change.state in before)
              before[change.state] = Patch.apply(change.undo, before[change.state]);
          const fresh = away(kept, before) !== undefined;
          const act = {
            of: step.name,
            changes,
            ...(step.kind === "input" ? {} : { late: true as const }),
            ...(whole === undefined ? {} : { whole }),
            ...(asks === "block" && step.requests.length > 0 ? { asked: true as const } : {}),
            at: step.at,
            id:
              identity === "place"
                ? String(step.at)
                : `${origin}.${step.at}.${mark(changes).split(".")[1]}`,
          };
          // What was undone can still come back if this step touched other places.
          // After a step this library did not see, the edits before are let go: the base moves up past them.
          let base = fresh ? index.top : index.base;
          let holes: ReadonlyArray<number> = fresh ? [] : index.holes;
          if (keep !== undefined)
            while (index.top + 1 - base - holes.length > keep) {
              if (!holes.includes(base)) yield* State.set(doneAt(String(base)), null);
              holes = holes.filter((hole) => hole !== base);
              base++;
            }
          let undone: ReadonlyArray<number> = [];
          if (index.undone.length > 0) {
            const all = yield* goneActs(index);
            const kept = fresh
              ? []
              : remaining(
                  all.map((one) => one.act),
                  act,
                  dependents,
                );
            undone = yield* keepGone(index, all, kept);
          }
          yield* State.set(doneAt(String(index.top)), act);
          yield* State.set(log, {
            top: index.top + 1,
            base,
            holes,
            undone,
            next: index.next,
            marks: marked(now),
            origin,
          });
        }),
      );

      /**
       * Undo and redo for the steps that touched one of these states. A step that also touched a state of another command is
       * taken back whole by whichever command comes to it first. With `shared: "refuse"` this command leaves such a step to the other.
       *
       * `restores` is the rule that needs no other command to be there: the command starts from an edit to `states`, and may
       * also put back the states in `restores`. An edit with a change anywhere else is refused whole, and is not stepped over.
       */
      const over = (
        states: ReadonlyArray<State.State<any>>,
        {
          family,
          restores,
          shared = "take",
        }: {
          readonly shared?: "take" | "refuse";
          readonly restores?: ReadonlyArray<State.State<any>>;
          /** Families whose every member this command is over. */
          readonly family?: ReadonlyArray<State.Family<any>>;
        } = {},
      ) => {
        const prefixes = (family ?? []).map((of) => ({ prefix: of("_").name.slice(0, -1), of }));
        families.push(...prefixes);
        const plain = new Set(states.map((state) => state.name));
        const within = (set: ReadonlySet<string>) => ({
          has: (state: string) =>
            set.has(state) || prefixes.some(({ prefix }) => state.startsWith(prefix)),
        });
        const names = within(plain);
        const may = within(new Set([...plain, ...(restores ?? []).map((state) => state.name)]));
        for (const state of [...states, ...(restores ?? [])]) scoped.set(state.name, state);
        const touches = (act: Act) =>
          act.late !== true && act.changes.some(({ state }) => names.has(state));
        const foreign = (act: Act) =>
          restores !== undefined
            ? act.changes.find(({ state }) => !may.has(state))
            : shared === "refuse"
              ? act.changes.find(({ state }) => !names.has(state) && scoped.has(state))
              : undefined;
        /** Lets the log go when code without this library has changed a state in between. */
        const looked = (cannot: "cannotUndo" | "cannotRedo") =>
          Effect.gen(function* () {
            const all = yield* State.get(log);
            const state = away(all.marks, yield* values);
            if (state === undefined || live(all) + all.undone.length === 0) return all;
            const last =
              (yield* lastDone(all, () => true))?.act ??
              (yield* State.get(goneAt(String(all.undone.at(-1)))))!;
            yield* State.set(log, {
              top: all.top,
              base: all.top,
              holes: [],
              undone: [],
              next: all.next,
              ...(all.origin === undefined ? {} : { origin: all.origin }),
            });
            yield* say(cannot, {
              of: last.of,
              state,
              reason: "away",
            });
            return undefined;
          });

        /**
         * What this command would take back next, decided with reads alone. A view shows it, and `undoThe` decides the
         * same way inside its step, so the two cannot differ on the same record.
         */
        const decide = Effect.gen(function* () {
          const all = yield* State.get(log);
          const found = yield* lastDone(all, touches);
          if (found === undefined) return { _tag: "Empty" as const };
          const { act, seq: at } = found;
          const blocked = (reason: string) => ({ _tag: "Blocked" as const, of: act.of, reason });
          if (away(all.marks, yield* values) !== undefined) return blocked("away");
          if (act.asked === true) return blocked("asked");
          if (act.whole !== undefined) return blocked("whole");
          if (foreign(act) !== undefined) return blocked("shared");
          const written = found.later
            .flatMap((later) => later.changes)
            .find((later) => act.changes.some((change) => !Step.apart(change, later)));
          if (written !== undefined) return blocked("moved");
          return {
            _tag: "Ready" as const,
            of: act.of,
            edit: act.id ?? String(act.at ?? -1),
            act,
            index: at,
            all,
          };
        });
        /** For a view: the choice a button shows. */
        const choice = Effect.map(decide, (next) =>
          next._tag === "Ready" ? { _tag: next._tag, of: next.of, edit: next.edit } : next,
        );
        /**
         * Takes back the edit a button was shown, and only that one. `changed`: another edit is next now. `blocked`: it is
         * still next and cannot go back. Neither changes anything. The check and the writes are one step.
         */
        const undoThe = Effect.fnUntraced(function* (edit: string) {
          const next = yield* decide;
          if (next._tag === "Blocked") {
            const still = (yield* lastDone(yield* State.get(log), touches))?.act;
            return (still?.id ?? String(still?.at)) === edit
              ? ("blocked" as const)
              : ("changed" as const);
          }
          if (next._tag === "Empty" || next.edit !== edit) return "changed" as const;
          const { act, all, index } = next;
          return yield* Step.apply(act.changes.toReversed().map(Step.invert)).pipe(
            Effect.andThen(takeBack(all, index, act)),
            Effect.as("undone" as const),
            Effect.catch(() => Effect.succeed("blocked" as const)),
          );
        });

        /** Moves the edit at place `at` of the edits taken back to the top of the done ones. */
        const bringBack = (index: Index, at: number, act: Act) =>
          Effect.andThen(
            Effect.andThen(
              State.set(goneAt(String(index.undone[at])), null),
              State.set(doneAt(String(index.top)), act),
            ),
            State.set(log, { ...index, top: index.top + 1, undone: index.undone.toSpliced(at, 1) }),
          );
        /** Lets go an edit that cannot come back, and with `dependents` what was made on top of it. */
        const giveUp = Effect.fnUntraced(function* (
          index: Index,
          at: number,
          act: Act,
          dependents: boolean,
        ) {
          const all = yield* goneActs(index);
          const rest = all.toSpliced(at, 1).map((one) => one.act);
          const undone = yield* keepGone(
            index,
            all,
            dependents ? remaining(rest, act, true) : rest,
          );
          yield* State.set(log, { ...index, undone });
        });

        /** The same for redo: what this command would bring back next. */
        const decideRedo = Effect.gen(function* () {
          const all = yield* State.get(log);
          const gone = yield* goneActs(all);
          const at = gone.findLastIndex((one) => touches(one.act));
          if (at < 0) return { _tag: "Empty" as const };
          const act = gone[at]!.act;
          const blocked = (reason: string) => ({ _tag: "Blocked" as const, of: act.of, reason });
          if (away(all.marks, yield* values) !== undefined) return blocked("away");
          if (foreign(act) !== undefined) return blocked("shared");
          return {
            _tag: "Ready" as const,
            of: act.of,
            edit: act.id ?? String(act.at ?? -1),
            act,
            index: at,
            all,
          };
        });
        const redoChoice = Effect.map(decideRedo, (next) =>
          next._tag === "Ready" ? { _tag: next._tag, of: next.of, edit: next.edit } : next,
        );
        /** Brings back the edit a button was shown, and only that one. An edit that no longer fits is given up, with what was made on top of it. */
        const redoThe = Effect.fnUntraced(function* (edit: string) {
          const next = yield* decideRedo;
          if (next._tag === "Blocked") {
            const still = (yield* goneActs(yield* State.get(log))).findLast((one) =>
              touches(one.act),
            )?.act;
            return (still?.id ?? String(still?.at)) === edit
              ? ("blocked" as const)
              : ("changed" as const);
          }
          if (next._tag === "Empty" || next.edit !== edit) return "changed" as const;
          const { act, all, index } = next;
          return yield* Step.apply(act.changes).pipe(
            Effect.andThen(bringBack(all, index, act)),
            Effect.as("redone" as const),
            Effect.catch(() => Effect.as(giveUp(all, index, act, true), "blocked" as const)),
          );
        });

        const undo = Effect.fnUntraced(function* () {
          const all = yield* looked("cannotUndo");
          if (all === undefined) return;
          const found = yield* lastDone(all, touches);
          if (found === undefined) return yield* say("nothingToUndo");
          const { act, seq: at } = found;
          if (act.whole !== undefined)
            return yield* say("cannotUndo", { of: act.of, state: act.whole, reason: "whole" });
          const other = foreign(act);
          if (other !== undefined)
            return yield* say("cannotUndo", { of: act.of, state: other.state, reason: "shared" });
          const written = found.later
            .flatMap((later) => later.changes)
            .find((later) => act.changes.some((change) => !Step.apart(change, later)));
          if (written !== undefined)
            return yield* say("cannotUndo", { of: act.of, state: written.state, reason: "moved" });
          yield* Step.apply(act.changes.toReversed().map(Step.invert)).pipe(
            Effect.andThen(takeBack(all, at, act)),
            Effect.andThen(say("undone", { of: act.of })),
            Effect.catch(({ reason, state }) => say("cannotUndo", { of: act.of, state, reason })),
          );
        });
        const redo = Effect.fnUntraced(function* () {
          const all = yield* looked("cannotRedo");
          if (all === undefined) return;
          const gone = yield* goneActs(all);
          const at = gone.findLastIndex((one) => touches(one.act));
          if (at < 0) return yield* say("nothingToRedo");
          const act = gone[at]!.act;
          const other = foreign(act);
          if (other !== undefined)
            return yield* say("cannotRedo", { of: act.of, state: other.state, reason: "shared" });
          yield* Step.apply(act.changes).pipe(
            Effect.andThen(bringBack(all, at, act)),
            Effect.andThen(say("redone", { of: act.of })),
            Effect.catch(({ reason, state }) =>
              Effect.andThen(
                // What cannot come back is given up, with what was made on top of it.
                giveUp(all, at, act, dependents),
                say("cannotRedo", { of: act.of, state, reason }),
              ),
            ),
          );
        });
        return {
          undo,
          redo,
          choice,
          undoThe,
          redoChoice,
          redoThe,
          /** The handlers and reads of a program that took this library's contract. The author spreads them. */
          inputs: {
            undo: ({ edit }: { readonly edit: string }) => undoThe(edit),
            redo: ({ edit }: { readonly edit: string }) => redoThe(edit),
          },
          outputs: { nextUndo: choice, nextRedo: redoChoice },
        };
      };
      return { over, log };
    }),
  );
