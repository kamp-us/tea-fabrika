/**
 * A journal is one id's states and the steps that made them: one record for each step, kept in a `Store`. It runs a
 * step on a draft, asks the store to append the record, and only then changes what it holds in memory.
 *
 * It knows nothing of programs, messages or processes. A script can use it as it is.
 */
import { Cause, Clock, Context, Deferred, Duration, Effect, Exit, JsonPatch, Option, Schema, Semaphore, Stream } from "effect";
import { type Cell, Current, type CurrentStep } from "./internal.ts";
import * as State from "./State.ts";
import { Record, type Info, type Past, type Write } from "./Step.ts";
import { Store, type StoreError } from "./Store.ts";

/** This code is not fit to touch what is saved. Nothing was changed, and nothing will be: run other code. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", {
  journal: Schema.String,
  /** The state, command or record that this code does not fit. */
  name: Schema.String,
  reason: Schema.Literals(["unknown", "newer", "would-drop", "unreadable"]),
  message: Schema.String,
}) {}

/** Why a state could not be used in a step. It is a mistake in the code, so it is a defect. */
export class StateMistake extends Schema.TaggedError<StateMistake>()("StateMistake", { state: Schema.String, message: Schema.String }) {}

/** A step tried to wait. A step never waits: ask for outside work, and take the answer as a step of its own. */
export class StepWaited extends Schema.TaggedError<StepWaited>()("StepWaited", { step: Schema.String, message: Schema.String }) {}

export type StepError = StoreError | Refused;

/** What became of a step: `kept`, or `repeated` when a step with its id was kept before. */
export type Outcome<A> =
  | { readonly _tag: "kept"; readonly value: A; readonly record: Record | undefined }
  | { readonly _tag: "repeated"; readonly record: Record };

type InStep<Names extends string> = State.Read<Names> | State.Write<Names>;

export interface Journal<in Names extends string> {
  readonly id: string;
  /** Runs one step. Without a change it leaves no record. */
  readonly step: <A, E>(effect: Effect.Effect<A, E, InStep<Names>>) => Effect.Effect<A, E | StepError>;
  /** Runs a step once for this id, over restarts too. The result is kept, and a repeat gets it back. */
  readonly once: <A, E>(id: string, result: Schema.Codec<A, any>, effect: Effect.Effect<A, E, InStep<Names>>) => Effect.Effect<A, E | StepError>;
  /** Runs read-only code on what is saved now. Code that writes does not compile here. */
  readonly query: <A, E>(effect: Effect.Effect<A, E, State.Read<Names>>) => Effect.Effect<A, E | StepError>;
  /** Every record after a place, up to now. */
  readonly records: (after?: number) => Stream.Stream<Record, StoreError>;
  /** Every record after a place, and then each new one, whoever writes it. */
  readonly follow: (after?: number) => Stream.Stream<Record, StoreError>;

  /** For a layer built on top: a step with a name, an id, a root and a note. `root: "self"` makes it the first of its line. */
  readonly commit: <A, E>(
    /** A `quiet` note is kept if there is something else to keep, and is no reason for a record by itself. */
    effect: Effect.Effect<{ readonly value: A; readonly note?: Schema.Json | undefined; readonly quiet?: boolean }, E, InStep<Names>>,
    options: { readonly id?: string | undefined; readonly name?: string | undefined; readonly root?: number | "self" | undefined },
  ) => Effect.Effect<Outcome<A>, E | StepError>;
  /** Takes in what another live copy has written, if any. */
  readonly refresh: Effect.Effect<void, StepError>;
  /** Waits until this copy has seen a record after `seq`. */
  readonly moved: (seq: number) => Effect.Effect<void>;
  /** The place of the last record this copy has seen. */
  readonly head: () => number;
  /** The mark of this journal's life, once it has a record. A wiped journal gets another. */
  readonly born: () => string | undefined;
}

export interface Options<S extends ReadonlyArray<State.Source>> {
  /** Every state the steps may touch. The order means nothing. */
  readonly states: S;
  /** Saved states that this code no longer has, on purpose. Their data stays where it is. */
  readonly retired?: ReadonlyArray<string> | undefined;
  /** Saved states that have a new name: `{ old: "new" }`. The value moves along, and so does everything that undo knows. */
  readonly renamed?: { readonly [old: string]: State.NamesOf<S[number]> } | undefined;
  readonly settings?: Partial<Settings> | undefined;
}
export interface Settings {
  /** How many of the latest steps `Step.history` holds. */
  readonly remember: number;
  /** A snapshot is saved each time this many steps were taken. */
  readonly snapshotEvery: number;
  /** How often to look for the records of another live copy. */
  readonly poll: Duration.Input;
}
export const defaults: Settings = { remember: 1000, snapshotEvery: 1000, poll: "1 second" };

/** One saved value. A removed one stays as a place with no value, so that undo can tell what stands there. */
interface Kept {
  readonly key: Schema.Json | undefined;
  readonly json: Schema.Json | undefined;
  readonly place: number;
  readonly version: number;
}

const sorted = (_: string, value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value;

/** Values by state name, then by key. Two strings, never one joined string. */
class Cells {
  readonly byName = new Map<string, Map<string, Kept>>();
  /** One text for one key: the order of an object's properties means nothing. */
  static member = (key: Schema.Json | undefined) => (key === undefined ? "" : typeof key === "object" ? JSON.stringify(key, sorted) : JSON.stringify(key));
  get(name: string, key: Schema.Json | undefined): Kept | undefined {
    return this.byName.get(name)?.get(Cells.member(key));
  }
  set(name: string, kept: Kept): void {
    let members = this.byName.get(name);
    if (members === undefined) this.byName.set(name, (members = new Map()));
    members.set(Cells.member(kept.key), kept);
  }
  delete(name: string, key: Schema.Json | undefined): void {
    const members = this.byName.get(name);
    if (members?.delete(Cells.member(key)) && members.size === 0) this.byName.delete(name);
  }
  copy(): Cells {
    const copy = new Cells();
    for (const [name, members] of this.byName) copy.byName.set(name, new Map(members));
    return copy;
  }
}

const codecs = new WeakMap<object, { readonly decode: (json: unknown) => unknown; readonly strict: (json: unknown) => unknown; readonly encode: (value: unknown) => Schema.Json }>();
const codec = (schema: Schema.Codec<any, any>) => {
  let found = codecs.get(schema);
  if (found === undefined) {
    const json = Schema.toCodecJson(schema) as Schema.Codec<any, Schema.Json>;
    const [loose, strict] = [Schema.decodeUnknownSync(json), Schema.decodeUnknownSync(json, { onExcessProperty: "error" })];
    // In a union the first member that fits wins. Strictly first, so that what is read is what `check` looked at.
    const decode = (value: unknown) => {
      try {
        return strict(value);
      } catch {
        return loose(value);
      }
    };
    const [some, exact] = [Schema.encodeUnknownSync(json), Schema.encodeUnknownSync(json, { onExcessProperty: "error" })];
    const encode = (value: unknown) => {
      try {
        return exact(value);
      } catch {
        return some(value);
      }
    };
    codecs.set(schema, (found = { decode, strict, encode }));
  }
  return found;
};

/** Saved JSON is shared by reference, so nobody may change it in place. */
const freeze = <A>(json: A): A => {
  if (typeof json === "object" && json !== null && !Object.isFrozen(json)) {
    Object.freeze(json);
    for (const value of Object.values(json)) freeze(value);
  }
  return json;
};
const wrap = (json: Schema.Json | undefined): Schema.Json => (json === undefined ? {} : { v: json });
const patched = (json: Schema.Json | undefined, patch: ReadonlyArray<Schema.Json>): Schema.Json | undefined =>
  freeze((JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(json)) as { readonly v?: Schema.Json }).v);
const diff = (from: Schema.Json | undefined, to: Schema.Json | undefined) =>
  JsonPatch.get(wrap(from), wrap(to)) as ReadonlyArray<any>;

const RecordText = Schema.fromJsonString(Record);
/** Strictly: a record with a part this kernel does not know was made by a later one. */
const readRecord = Schema.decodeUnknownSync(RecordText, { onExcessProperty: "error" });
/** A saved value as today's code means it. */
const today = (state: State.Declaration, kept: { readonly json: Schema.Json | undefined; readonly version: number }): Schema.Json | undefined =>
  kept.json === undefined ? undefined : state.migrate.slice(kept.version).reduce<any>((json, next) => next(json), kept.json);
const writeRecord = Schema.encodeSync(RecordText);
/** What is said of a write to a state this code does not have. */
const gone = State.make("", { schema: Schema.Json });
const goneForward = gone.annotate(State.ForwardOnly, true);

/** Every state of a list of sources by name, old names too. It throws when two states want one name. */
export const declare = (sources: ReadonlyArray<State.Source>, retired: ReadonlyArray<string> = [], renamed: { readonly [old: string]: string } = {}) => {
  const names = new Map<string, State.Declaration>();
  for (const source of sources) {
    for (const state of "states" in source ? source.states : [source]) {
      const other = names.get(state.name);
      if (other !== undefined && other !== state)
        throw new StateMistake({ state: state.name, message: `another state is named "${state.name}". Give each state, and each library instance, a name of its own.` });
      names.set(state.name, state);
    }
  }
  const olds: Array<readonly [string, State.Declaration]> = [];
  for (const [old, name] of Object.entries(renamed)) {
    const state = names.get(name);
    if (state === undefined) throw new StateMistake({ state: name, message: `"${old}" is renamed to "${name}", and no state is named that.` });
    if (names.has(old)) throw new StateMistake({ state: old, message: `"${old}" is an old name of the state "${name}", and another state takes it. A state that was renamed keeps its old name until each saved journal has moved.` });
    olds.push([old, state]);
  }
  for (const [old, state] of olds) names.set(old, state);
  for (const name of retired)
    if (names.has(name)) throw new StateMistake({ state: name, message: `"${name}" is listed as retired, and is still in use.` });
  return names;
};

export const open = Effect.fnUntraced(function* <const S extends ReadonlyArray<State.Source>>(
  id: string,
  options: Options<S>,
): Effect.fn.Return<Journal<State.NamesOf<S[number]>>, StepError, Store> {
  const store = yield* Store;
  const settings = { ...defaults, ...options.settings };
  const states = declare(options.states, options.retired, options.renamed);
  const retired = new Set(options.retired);
  const lock = yield* Semaphore.make(1);

  // What the records add up to. Only `load`, `take`, `renameOld` and `tidy` change it.
  const cells = new Cells();
  const past: Array<Past> = [];
  /** The place of the last step that was dropped from `past`. */
  let forgotten = 0;
  let seq = 0;
  let born: string | undefined;
  /** An append may have landed unseen, or another copy was here: read the store before the next step. */
  let stale = false;
  let refused: Refused | undefined;
  let bell = Deferred.makeUnsafe<void>();
  const ring = () => {
    const rung = bell;
    bell = Deferred.makeUnsafe();
    Deferred.doneUnsafe(rung, Exit.void);
  };

  /** Names this code changed and no record says yet. The next record does. */
  const unsaid = new Map<string, string>();
  const annotationsOf = (write: Write) => (states.get(write.state) ?? (write.forward === true ? goneForward : gone)).annotations;
  const moveCells = (old: string, name: string): void => {
    const members = cells.byName.get(old);
    if (members === undefined) return;
    cells.byName.delete(old);
    cells.byName.set(name, members);
  };
  const movePast = (old: string, name: string): void => {
    for (const [at, step] of past.entries())
      if (step.writes.some((write) => write.state === old))
        past[at] = { ...step, writes: step.writes.map((write) => (write.state === old ? { ...write, state: name, annotations: annotationsOf({ ...write, state: name }) } : write)) };
  };
  const holds = (name: string) => [...(cells.byName.get(name)?.values() ?? [])].some((kept) => kept.json !== undefined);
  /** Moves what is saved under an old name. If the new name holds something too, nothing moves and `check` refuses. */
  const renameOld = (): boolean => {
    let moved = false;
    for (const [old, { name }] of states) {
      if (old === name || !cells.byName.has(old) || holds(name)) continue;
      moveCells(old, name);
      movePast(old, name);
      unsaid.set(old, name);
      moved = true;
    }
    return moved;
  };

  /** May this code read and write this saved value? Asked before the first step, and of each write of another copy. */
  const check = (name: string, kept: Omit<Kept, "place"> | undefined): void => {
    if (kept?.json === undefined || retired.has(name)) return;
    const refuse = (reason: Refused["reason"], message: string) => {
      throw new Refused({ journal: id, name, reason, message: `journal "${id}": ${message}` });
    };
    const state = states.get(name);
    if (state?.name !== name)
      return refuse("unknown", `the state "${name}" is saved here, and this code does not list it. Was it renamed? Say \`renamed: { "${name}": "<its new name>" }\`. Is it gone on purpose? List it as \`retired\`. Else this is older code, or another program's journal.`);
    if (kept.version > state.version)
      return refuse("newer", `the state "${name}" was saved at version ${kept.version}, and this code knows version ${state.version}. Run the newer code.`);
    const { decode, strict } = codec(state.schema);
    let now: Schema.Json | undefined;
    try {
      if ("keySchema" in state !== (kept.key !== undefined)) throw new Error("a family and a single state are not the same");
      if ("keySchema" in state) {
        const key = codec(state.keySchema as Schema.Codec<any, any>);
        const today = key.encode(key.decode(kept.key));
        if (Cells.member(today) !== Cells.member(kept.key))
          throw new Error(`the key ${JSON.stringify(kept.key)} is ${JSON.stringify(today)} today, so nobody would find it. Give the new family a name of its own, and move the entries in \`start\``);
      }
      now = today(state, kept);
      decode(now);
    } catch (error) {
      return refuse("unreadable", `the saved value of "${name}" does not fit its schema: ${error}. Is a field new? Give it a default for old data: \`Schema.withDecodingDefaultKey(...)\`. Else let the schema read the old shape too.`);
    }
    try {
      strict(now);
    } catch (error) {
      return refuse("would-drop", `the state "${name}" holds something this code does not know and would drop: ${error}. Is this older code? If it is meant, say how to go on: \`migrate: [(saved) => ...]\` on the state.`);
    }
  };

  /**
   * Takes one record in, ours or another copy's or one read from the store, and always by the same road. So what is in
   * memory is what a restart would find, down to the order of an object's properties.
   */
  const take = (record: Record): ReadonlyArray<Write> => {
    for (const [old, name] of record.renamed ?? []) {
      const ours = unsaid.get(old);
      unsaid.delete(old);
      if (ours !== undefined && ours === (states.get(name)?.name ?? name)) {
        // We had moved it already, and further than the other copy did.
        if (ours !== name) unsaid.set(name, ours);
        continue;
      }
      moveCells(ours ?? old, name);
      movePast(ours ?? old, name);
    }
    for (const [old, name] of unsaid)
      if (record.writes.some((write) => write.state === name))
        throw new Refused({ journal: id, name, reason: "unknown", message: `journal "${id}": this code renames "${old}" to "${name}", and an older copy that still runs has written a state of its own named "${name}". Stop the older copy, and pick another name.` });
    const writes = record.writes.map((write) => ({ ...write, state: unsaid.get(write.state) ?? write.state }));
    for (const write of writes) {
      const json = patched(cells.get(write.state, write.key)?.json, write.to);
      const kept = { key: write.key, json, place: write.now, version: write.version ?? 0 };
      if (json === undefined && write.now === 0) cells.delete(write.state, write.key);
      else cells.set(write.state, kept);
    }
    seq = record.seq;
    born = record.born ?? born;
    const { note: _, ...rest } = record;
    const step = { ...rest, writes: writes.map((write) => ({ ...write, annotations: annotationsOf(write) })) };
    if (step.writes.some((write) => !Context.get(write.annotations, State.ForwardOnly))) past.push(step);
    if (past.length > settings.remember * 2) forgotten = past.splice(0, past.length - settings.remember).at(-1)!.seq;
    return writes;
  };
  const isForward = (name: string) => {
    const state = states.get(name);
    return state !== undefined && Context.get(state.annotations, State.ForwardOnly);
  };

  const page = 500;
  /** Reads on from the last record. `all` asks about every saved value, and not only the ones that changed. */
  const read = Effect.fnUntraced(function* (all: boolean) {
    if (refused !== undefined) return yield* refused;
    const from = seq;
    let everything = all;
    const touched = new Cells();
    try {
      for (;;) {
        const texts = yield* store.read(id, seq, page);
        for (const text of texts) {
          const record = readRecord(text);
          everything ||= record.renamed !== undefined;
          for (const { key, state } of take(record)) touched.set(state, { key, json: undefined, place: 0, version: 0 });
        }
        if (texts.length < page) break;
      }
      if (renameOld()) everything = true;
      // Only where the records end is asked about. What a state held on the way there may be of any age.
      for (const [name, members] of (everything ? cells : touched).byName)
        for (const { key } of members.values()) check(name, cells.get(name, key));
    } catch (error) {
      refused = error instanceof Refused ? error : new Refused({ journal: id, name: `record ${seq + 1}`, reason: "unreadable", message: `a record of "${id}" cannot be read: ${error}` });
      ring();
      return yield* refused;
    }
    stale = false;
    if (seq !== from) ring();
  });
  const catchUp = read(false);

  /**
   * The snapshot, if it can be read and was made from these very records. The records alone say what happened: a
   * snapshot whose last record is not here, or is another one, is as good as none. It holds the history too, so the
   * records it covers are not read again, and cannot be read in another way.
   */
  const load = Effect.gen(function* () {
    const text = yield* store.loadSnapshot(id);
    if (text === undefined) return;
    try {
      const saved = JSON.parse(text);
      if (saved.format !== 3) return;
      const [first] = yield* store.read(id, 0, 1);
      const [last] = yield* store.read(id, saved.seq - 1, 1);
      if (last !== saved.last || first === undefined || readRecord(first).born !== saved.born) return;
      for (const [state, kept] of saved.cells as ReadonlyArray<readonly [string, Kept]>) cells.set(state, freeze(kept));
      seq = saved.seq;
      born = saved.born;
      forgotten = saved.forgotten;
      for (const step of saved.past as ReadonlyArray<Omit<Past, "writes"> & { readonly writes: ReadonlyArray<Write> }>)
        past.push({ ...step, writes: step.writes.map((write) => ({ ...write, annotations: annotationsOf(write) })) });
    } catch {
      cells.byName.clear();
      past.length = 0;
    }
  });
  /** Drops the places of removed values that no step in the history can go back to. */
  const tidy = () => {
    const needed = new Set(past.flatMap(({ writes }) => writes.map((write) => JSON.stringify([write.state, Cells.member(write.key), write.was]))));
    const oldest = past[0]?.seq ?? seq + 1;
    for (const [name, members] of cells.byName)
      for (const [member, kept] of members)
        if (kept.json === undefined && kept.place < oldest && !needed.has(JSON.stringify([name, member, kept.place]))) cells.delete(name, kept.key);
  };
  const snapshot = (last: string) => Effect.suspend(() => {
    if (past.length > settings.remember) forgotten = past.splice(0, past.length - settings.remember).at(-1)!.seq;
    tidy();
    const all = [...cells.byName].flatMap(([name, members]) => [...members.values()].map((kept) => [name, kept] as const));
    return store.saveSnapshot(id, JSON.stringify({ format: 3, seq, born, last, forgotten, cells: all, past: past.map((step) => ({ ...step, writes: step.writes.map(({ annotations: _, ...write }) => write) })) }));
  }).pipe(Effect.catch((error) => Effect.logWarning(`journal "${id}" could not save a snapshot. Nothing is lost`, error)));

  /** The step as the free functions of `State` and `Step` see it. Writes go to the draft and nowhere else. */
  const draft = (info: Info, writable: boolean) => {
    let drafted = new Cells();
    let open = true;
    let serial = 0;
    const usable = (state: State.Declaration, toWrite: boolean): void => {
      if (!open) throw new StateMistake({ state: state.name, message: "this step is over. A fiber that outlives its step has nothing to read or write: send an input." });
      if (toWrite && !writable) throw new StateMistake({ state: state.name, message: "a query cannot write." });
      const declared = states.get(state.name);
      if (declared !== state.declaration)
        throw new StateMistake({ state: state.name, message: declared === undefined ? `the state "${state.name}" is not listed. List it, so that a clash or a rename is found before the first step.` : `another state is named "${state.name}". Declare a state once and share it.` });
    };
    const find = (name: string, key: Schema.Json | undefined) => drafted.get(name, key) ?? cells.get(name, key);
    const step: CurrentStep = {
      info,
      get: (state) => {
        usable(state, false);
        const kept = find(state.name, state.key);
        return kept?.json === undefined ? state.defaultValue() : codec(state.schema).decode(today(state, kept));
      },
      entries: (family) => {
        usable(family, false);
        const saved = cells.byName.get(family.name) ?? new Map<string, Kept>();
        const fresh = [...(drafted.byName.get(family.name) ?? [])].filter(([member]) => !saved.has(member)).map(([, kept]) => kept);
        return [...[...saved.values()].map((kept) => find(family.name, kept.key)!), ...fresh]
          .filter((kept) => kept.json !== undefined)
          .map((kept) => [codec(family.keySchema).decode(kept.key), codec(family.schema).decode(today(family, kept))] as const);
      },
      set: (state: Cell, value) => {
        usable(state, true);
        let json: Schema.Json | undefined;
        try {
          json = freeze(codec(state.schema).encode(value));
        } catch (error) {
          // A state without a first value reads as `undefined`, so setting it to that takes the value away.
          if (value !== undefined) {
            throw new StateMistake({ state: state.name, message: `the new value of "${state.name}" does not fit its schema: ${error}` });
          }
        }
        drafted.set(state.name, { key: state.key, json, place: info.seq, version: state.version });
      },
      remove: (state) => {
        usable(state, true);
        drafted.set(state.name, { key: state.key, json: undefined, place: info.seq, version: state.version });
      },
      history: () => {
        if (!open) throw new StateMistake({ state: "", message: "this step is over." });
        return past.slice(-settings.remember);
      },
      since: () => (past.at(-settings.remember - 1)?.seq ?? forgotten) + 1,
      move: (write, direction) => {
        const state = states.get(write.state);
        if (state === undefined) return "unknown";
        usable(state.declaration, true);
        const now = find(state.name, write.key);
        const [from, to] = direction === "back" ? [write.now, write.was] : [write.was, write.now];
        // A patch names places, not things. It means something only on the very value it was made from.
        if ((now?.place ?? 0) !== from) return "overtaken";
        const json = patched(now?.json, write[direction]);
        // What is put back must be fit to be read, now and at the next start. It comes back in the version it had, so
        // `migrate` gives it today's meaning.
        const version = direction === "back" ? (write.before ?? write.version ?? 0) : (write.version ?? 0);
        try {
          check(state.name, { key: write.key, json, version });
        } catch {
          return "unreadable";
        }
        drafted.set(state.name, { key: write.key, json, place: to, version });
      },
      save: () => {
        const saved = drafted.copy();
        return () => void (drafted = saved);
      },
      serial: () => serial++,
    };
    return { step, close: () => void (open = false), result: () => drafted };
  };

  /**
   * Runs a body to its end, now. Effect's own `runSync` is what makes a step a step: nothing can wait inside one, so
   * nothing can interrupt it, slow the process down, or ask the outside world and take its time.
   */
  const runNow = <A, E>(effect: Effect.Effect<A, E, any>, info: Info, writable: boolean): Effect.Effect<readonly [A, Cells], E> =>
    Effect.contextWith((context: Context.Context<never>) => {
      const { close, result, step } = draft(info, writable);
      const exit = Effect.runSyncExitWith(context)(Effect.provideService(effect, Current, step) as Effect.Effect<A, E>);
      close();
      if (Exit.isSuccess(exit)) return Effect.succeed([exit.value, result()] as const);
      const waited = exit.cause.reasons.find((reason) => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect));
      if (waited === undefined) return Effect.failCause(exit.cause);
      ((waited as Cause.Die).defect as Cause.AsyncFiberError).fiber.interruptUnsafe();
      const name = info.name ?? "step";
      return Effect.die(new StepWaited({ step: name, message: `"${name}" tried to wait (a promise, a sleep, a lock, another process). A step never waits. Ask with a Command, and take the answer as a step of its own.` }));
    });

  const writesOf = (drafted: Cells): ReadonlyArray<Write> => {
    const writes: Array<Write> = [];
    for (const [state, members] of drafted.byName) {
      for (const { json, key, place, version } of members.values()) {
        const before = cells.get(state, key);
        const was = before?.place ?? 0;
        const to = diff(before?.json, json);
        // The same data in another version is another value.
        if (to.length === 0 && (place === was || place === seq + 1) && (before?.version ?? version) === version) continue;
        writes.push({
          state,
          ...(key === undefined ? {} : { key }),
          to,
          back: diff(json, before?.json),
          was,
          now: place,
          ...(version === 0 ? {} : { version }),
          ...(before?.json === undefined || before.version === version ? {} : { before: before.version }),
          ...(isForward(state) ? { forward: true as const } : {}),
        });
      }
    }
    return writes;
  };

  const found = (of: string) => Effect.map(store.find(id, of), Option.fromUndefinedOr).pipe(Effect.map(Option.map(readRecord)));

  /** A step cannot be all or nothing with another journal. So nothing of one can be used inside a step. */
  const alone = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(Effect.serviceOption(Current), (inside) =>
      Option.isNone(inside) ? effect : Effect.die(new StepWaited({ step: inside.value.info.name ?? "step", message: `a step used the journal "${id}". A step cannot take another process along: say an event, and connect it.` })));

  const commit: Journal<string>["commit"] = (effect, { id: input, name, root }) =>
    Effect.gen(function* () {
      for (let taken = false; ; ) {
        if (refused !== undefined) return yield* refused;
        const before = seq;
        if (stale) yield* catchUp;
        // A repeat gets the first answer, and its handler does not run again.
        if (input !== undefined) {
          const repeated = yield* found(input);
          if (Option.isSome(repeated)) return { _tag: "repeated" as const, record: repeated.value };
        }
        if (taken && before === seq) return yield* Effect.die(new Error(`the store says that place ${seq + 1} of "${id}" is taken, and shows no record there`));
        const info: Info = {
          seq: seq + 1,
          at: yield* Clock.currentTimeMillis,
          ...(input === undefined ? {} : { id: input }),
          ...(name === undefined ? {} : { name }),
          ...(root === undefined ? {} : { root: root === "self" ? seq + 1 : root }),
        };
        const exit = yield* Effect.exit(runNow(effect, info, true));
        if (Exit.isFailure(exit)) {
          // No append asks the store if we are behind. So ask, and do not refuse on old news.
          const at = seq;
          yield* catchUp;
          taken = false;
          if (seq !== at) continue;
          return yield* Effect.failCause(exit.cause);
        }
        const [{ note, quiet, value }, drafted] = exit.value;
        const writes = writesOf(drafted);
        if (input === undefined && writes.length === 0 && (note === undefined || quiet === true)) return { _tag: "kept" as const, value, record: undefined };
        const record: Record = {
          ...info,
          writes,
          ...(unsaid.size === 0 ? {} : { renamed: [...unsaid] }),
          ...(note === undefined ? {} : { note }),
          ...(born === undefined ? { born: crypto.randomUUID() } : {}),
        };
        // From here until the record is taken in, an interrupt or an error leaves us not knowing. So say so first.
        stale = true;
        const text = writeRecord(record);
        const kept = yield* store.append(id, { seq: record.seq, id: input, text });
        taken = !kept;
        if (!kept) continue;
        // From the text that was stored: nothing in memory is then shared with whoever made the step.
        take(readRecord(text));
        stale = false;
        ring();
        if (seq % settings.snapshotEvery === 0) yield* snapshot(text);
        return { _tag: "kept" as const, value, record };
      }
    }).pipe(lock.withPermit, alone);

  const refresh = alone(lock.withPermit(catchUp));

  yield* load;
  yield* read(true);

  const stream = (follow: boolean) => (after = 0): Stream.Stream<Record, StoreError> =>
    Stream.paginate(
      after,
      Effect.fnUntraced(function* (place: number) {
        for (;;) {
          const next = bell;
          const records = (yield* store.read(id, place, page)).map((text) => readRecord(text));
          if (records.length > 0) return [records, Option.some(records.at(-1)!.seq)] as const;
          if (!follow) return [records, Option.none<number>()] as const;
          yield* Effect.race(Deferred.await(next), Effect.sleep(settings.poll));
        }
      }),
    );

  const journal: Journal<string> = {
    id,
    commit,
    refresh,
    step: (effect) =>
      Effect.map(commit(Effect.map(effect, (value) => ({ value })), {}), (outcome) => (outcome as { readonly value: any }).value),
    once: (input, result, effect) =>
      Effect.flatMap(
        commit(Effect.map(effect, (value) => ({ value, note: codec(result).encode(value) })), { id: input }),
        (outcome) => (outcome._tag === "kept" ? Effect.succeed(outcome.value) : Effect.sync(() => codec(result).decode(outcome.record.note) as any)),
      ),
    query: (effect) =>
      Effect.flatMap(Effect.andThen(refresh, Clock.currentTimeMillis), (at) => Effect.map(runNow(effect, { seq, at }, false), ([value]) => value)),
    records: stream(false),
    follow: stream(true),
    moved: (place) =>
      Effect.suspend(function wait(): Effect.Effect<void> {
        return seq > place || refused !== undefined ? Effect.void : Effect.andThen(Deferred.await(bell), Effect.suspend(wait));
      }),
    head: () => seq,
    born: () => born,
  };
  return journal as any;
});
