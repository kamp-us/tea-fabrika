// The kernel: everything Kalfa would own in this model.
// State is a fold over a durable log of typed events. Only events are stored.
import { Clock, Context, Data, Effect, Schema, Semaphore } from "effect";

// ---------------------------------------------------------------- the log

/** Where the log lives. Text in, text out. One line is one commit. */
export class Journal extends Context.Service<
  Journal,
  {
    readonly read: (process: string, from: number) => Effect.Effect<ReadonlyArray<string>>;
    /** Appends at an exact position. A taken position is a `Stale` writer. */
    readonly append: (process: string, at: number, line: string) => Effect.Effect<void, Stale>;
  }
>()("lab/eventlog/Journal") {}

/** Another writer got there first: this copy of the process is out of date. */
export class Stale extends Data.TaggedError("Stale")<{ readonly process: string; readonly at: number }> {}
/** A fold could not read the log, for example old code met an event shape it cannot decode. */
export class FoldFailed extends Data.TaggedError("FoldFailed")<{ readonly fold: string; readonly cause: unknown }> {}
/** An input did not match the step's schema, or no such step. */
export class BadInput extends Data.TaggedError("BadInput")<{ readonly step: string; readonly cause: unknown }> {}

/** One stored event: a name and a JSON payload. */
export interface Entry {
  readonly name: string;
  readonly payload: unknown;
}

/** One step's events, stored in one storage call. */
export interface Commit {
  readonly seq: number;
  readonly at: number;
  readonly input?: string;
  readonly events: ReadonlyArray<Entry>;
}

// ---------------------------------------------------------------- events

type Codec<A> = Schema.Codec<A, any, never, never>;

/** A typed, named fact. The name is its identity in the log. `was` lists names it had before. */
export interface EventDef<A> {
  (payload: A): Entry;
  readonly name: string;
  readonly is: (entry: Entry) => boolean;
  /** Decodes a stored entry. Throws when the shape does not fit. */
  readonly decode: (entry: Entry) => A;
}

export const event = <A>(
  name: string,
  schema: Codec<A>,
  options?: { readonly was?: ReadonlyArray<string> },
): EventDef<A> => {
  const json = Schema.toCodecJson(schema);
  const encode = Schema.encodeSync(json);
  const decode = Schema.decodeUnknownSync(json);
  const names = new Set([name, ...(options?.was ?? [])]);
  const make = (payload: A): Entry => ({ name, payload: encode(payload) });
  // A function's `name` is read-only, so it is defined, not assigned.
  Object.defineProperty(make, "name", { value: name });
  return Object.assign(make, {
    is: (entry: Entry) => names.has(entry.name),
    decode: (entry: Entry) => decode(entry.payload),
  }) as EventDef<A>;
};

/** The two events the kernel itself reads: take a commit out of the folds, and put it back. */
export const Retracted = event("kalfa/retracted", Schema.Struct({ seq: Schema.Number }));
export const Restored = event("kalfa/restored", Schema.Struct({ seq: Schema.Number }));

// ---------------------------------------------------------------- folds

/** State. Never stored: it is what the log folds to. `whole` folds also read retracted commits. */
export interface Fold<S> {
  readonly name: string;
  readonly initial: S;
  readonly whole: boolean;
  readonly apply: (state: S, commit: Commit) => S;
  /** Adds a case: what one kind of event does to the state. */
  readonly on: <A>(def: EventDef<A>, f: (state: S, payload: A, commit: Commit) => S) => Fold<S>;
}

/** A fold over whole commits. `fold(...).on(...)` is the everyday form. */
export const foldCommits = <S>(
  name: string,
  initial: S,
  apply: (state: S, commit: Commit) => S,
  options?: { readonly whole?: boolean },
): Fold<S> => ({
  name,
  initial,
  whole: options?.whole ?? false,
  apply,
  on: (def, f) =>
    foldCommits(
      name,
      initial,
      (state, commit) => {
        let next = apply(state, commit);
        for (const entry of commit.events) if (def.is(entry)) next = f(next, def.decode(entry), commit);
        return next;
      },
      options,
    ),
});

export const fold = <S>(name: string, initial: S, options?: { readonly whole?: boolean }): Fold<S> =>
  foldCommits(name, initial, (state) => state, options);

// ---------------------------------------------------------------- steps

/** Read access to folds. Every step has it, and so does read-only code run with `process.query`. */
export class Reader extends Context.Service<
  Reader,
  {
    readonly get: <S>(fold: Fold<S>) => Effect.Effect<S, FoldFailed>;
    /** The commits so far, retracted ones included. */
    readonly commits: Effect.Effect<ReadonlyArray<Commit>>;
    /** The numbers of the commits that are retracted right now. */
    readonly retracted: Effect.Effect<ReadonlySet<number>>;
  }
>()("lab/eventlog/Reader") {}

/** Write access: only inside a step. */
export class Tx extends Context.Service<Tx, { readonly emit: (entry: Entry) => Effect.Effect<void> }>()(
  "lab/eventlog/Tx",
) {}

export const read = <S>(fold: Fold<S>): Effect.Effect<S, FoldFailed, Reader> =>
  Reader.use((reader) => reader.get(fold));
export const emit = (entry: Entry): Effect.Effect<void, never, Tx> =>
  Tx.use((tx) => tx.emit(entry));

/** A step decides events from an input and the current state. `gather` runs first, outside the process's turn. */
export interface Step<I, E, R> {
  readonly input: Codec<I>;
  readonly gather: ((input: I) => Effect.Effect<unknown, E, R>) | undefined;
  readonly decide: (input: I, gathered: any) => Effect.Effect<void, E, R>;
}

export function step<I, E, R>(input: Codec<I>, decide: (input: I) => Effect.Effect<void, E, R>): Step<I, E, R>;
export function step<I, G, E1, R1, E2, R2>(
  input: Codec<I>,
  parts: {
    readonly gather: (input: I) => Effect.Effect<G, E1, R1>;
    readonly decide: (input: I, gathered: G) => Effect.Effect<void, E2, R2>;
  },
): Step<I, E1 | E2, Exclude<R1, Reader> | R2>;
export function step(input: Codec<any>, parts: any): Step<any, any, any> {
  return typeof parts === "function"
    ? { input, gather: undefined, decide: parts }
    : { input, gather: parts.gather, decide: parts.decide };
}

export interface Program<Steps extends Record<string, Step<any, any, any>>> {
  readonly name: string;
  readonly steps: Steps;
}
export const program = <Steps extends Record<string, Step<any, any, any>>>(
  name: string,
  steps: Steps,
): Program<Steps> => ({ name, steps });

type InputOf<S> = S extends Step<infer I, any, any> ? I : never;
type ErrorOf<S> = S extends Step<any, infer E, any> ? E : never;
type NeedsOf<S> = S extends Step<any, any, infer R> ? Exclude<R, Tx | Reader> : never;

// ---------------------------------------------------------------- processes

/** One running copy of a program, with its own log. */
export interface Process<Steps extends Record<string, Step<any, any, any>>> {
  readonly id: string;
  /** Runs one step. The same `inputId` twice gives the first answer and runs nothing. */
  readonly send: <K extends keyof Steps & string>(
    step: K,
    input: InputOf<Steps[K]>,
    inputId?: string,
  ) => Effect.Effect<ReadonlyArray<Entry>, ErrorOf<Steps[K]> | BadInput | Stale | FoldFailed, NeedsOf<Steps[K]>>;
  /** Runs an unnamed step: for a library's own background fiber. */
  readonly transact: <E, R>(
    decide: Effect.Effect<void, E, R>,
    inputId?: string,
  ) => Effect.Effect<ReadonlyArray<Entry>, E | Stale, Exclude<R, Tx | Reader>>;
  /** Runs read-only code: it can read folds and cannot emit. */
  readonly query: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, Reader>>;
  /** The state as it was before commit `seq`. */
  readonly stateAt: <S>(fold: Fold<S>, seq: number) => Effect.Effect<S, FoldFailed>;
}

const kernelEvent = (entry: Entry) => Retracted.is(entry) || Restored.is(entry);

/** The commits that are retracted after the first `end` commits. Retractions are never retracted themselves. */
const retractedAt = (commits: ReadonlyArray<Commit>, end: number): Set<number> => {
  const gone = new Set<number>();
  for (let i = 0; i < end; i++)
    for (const entry of commits[i]!.events) {
      if (Retracted.is(entry)) gone.add(Retracted.decode(entry).seq);
      else if (Restored.is(entry)) gone.delete(Restored.decode(entry).seq);
    }
  return gone;
};

const foldOver = <S>(f: Fold<S>, commits: ReadonlyArray<Commit>, end: number): S => {
  const gone = f.whole ? undefined : retractedAt(commits, end);
  let state = f.initial;
  for (let i = 0; i < end; i++) if (!gone?.has(commits[i]!.seq)) state = f.apply(state, commits[i]!);
  return state;
};

/** Starts a process from its log. Dropping the returned value and calling `spawn` again is a restart. */
export const spawn = Effect.fnUntraced(function* <Steps extends Record<string, Step<any, any, any>>>(
  prog: Program<Steps>,
  id: string,
): Effect.fn.Return<Process<Steps>, never, Journal> {
  const journal = yield* Journal;
  const commits: Array<Commit> = (yield* journal.read(id, 0)).map((line) => JSON.parse(line));
  const seen = new Map<string, number>();
  for (const commit of commits) if (commit.input !== undefined) seen.set(commit.input, commit.seq);
  const turn = yield* Semaphore.make(1);
  // Fold results, kept until the log's shape changes under them. Two folds with one name is a mistake, told at once.
  const cache = new Map<string, { fold: Fold<any>; state: unknown; next: number }>();

  const stateOf = <S>(f: Fold<S>, pending?: ReadonlyArray<Entry>): Effect.Effect<S, FoldFailed> =>
    Effect.try({
      try: () => {
        const hit = cache.get(f.name);
        if (hit !== undefined && hit.fold.initial !== f.initial)
          throw new Error(`two different folds are both named "${f.name}"`);
        const all =
          pending === undefined || pending.length === 0
            ? commits
            : [...commits, { seq: commits.length, at: 0, events: pending }];
        if (pending?.some(kernelEvent)) return foldOver(f, all, all.length);
        let state = hit?.fold === f ? (hit.state as S) : f.initial;
        const from = hit?.fold === f ? hit.next : 0;
        if (from === 0) state = foldOver(f, commits, commits.length);
        else for (let i = from; i < commits.length; i++) state = f.apply(state, commits[i]!);
        cache.set(f.name, { fold: f, state, next: commits.length });
        return all === commits ? state : f.apply(state, all[all.length - 1]!);
      },
      catch: (cause) => new FoldFailed({ fold: f.name, cause }),
    });

  const readerOf = (pending?: ReadonlyArray<Entry>) =>
    Reader.of({
      get: (f) => stateOf(f, pending),
      commits: Effect.sync(() => commits.slice()),
      retracted: Effect.sync(() => retractedAt(commits, commits.length)),
    });

  const transact = <E, R>(decide: Effect.Effect<void, E, R>, inputId?: string) =>
    turn.withPermit(
      Effect.gen(function* () {
        const before = inputId === undefined ? undefined : seen.get(inputId);
        if (before !== undefined) return commits[before]!.events;
        const pending: Array<Entry> = [];
        yield* decide.pipe(
          Effect.provideService(Tx, Tx.of({ emit: (entry) => Effect.sync(() => void pending.push(entry)) })),
          Effect.provideService(Reader, readerOf(pending)),
        );
        if (pending.length === 0 && inputId === undefined) return pending;
        const commit: Commit = {
          seq: commits.length,
          at: yield* Clock.currentTimeMillis,
          ...(inputId === undefined ? {} : { input: inputId }),
          events: pending,
        };
        // The one storage call of a step. Memory changes only after it returns, and the two are not torn apart.
        yield* Effect.uninterruptible(
          Effect.tap(journal.append(id, commit.seq, JSON.stringify(commit)), () =>
            Effect.sync(() => {
              commits.push(commit);
              if (inputId !== undefined) seen.set(inputId, commit.seq);
              // A retraction changes what earlier commits mean: fold again from the start.
              if (pending.some(kernelEvent)) for (const [name, hit] of cache) if (!hit.fold.whole) cache.delete(name);
            }),
          ),
        );
        return commit.events;
      }),
    ) as Effect.Effect<ReadonlyArray<Entry>, E | Stale, Exclude<R, Tx | Reader>>;

  return {
    id,
    transact,
    send: (name, input, inputId) =>
      Effect.gen(function* () {
        const def = prog.steps[name];
        if (def === undefined) return yield* new BadInput({ step: name, cause: "no such step" });
        const value = yield* Effect.try({
          try: () => Schema.decodeUnknownSync(def.input)(input),
          catch: (cause) => new BadInput({ step: name, cause }),
        });
        const known = inputId === undefined ? undefined : seen.get(inputId);
        if (known !== undefined) return commits[known]!.events;
        const gathered =
          def.gather === undefined
            ? undefined
            : yield* Effect.provideService(def.gather(value), Reader, readerOf());
        return yield* transact(def.decide(value, gathered), inputId);
      }) as any,
    query: (effect) => Effect.provideService(effect, Reader, readerOf()) as any,
    stateAt: (f, seq) =>
      Effect.try({
        try: () => foldOver(f, commits, Math.min(seq, commits.length)),
        catch: (cause) => new FoldFailed({ fold: f.name, cause }),
      }),
  };
});

// ---------------------------------------------------------------- connections

/**
 * A connection is a reader of one process's log that sends to another process. The message id is the log position,
 * so sending again is harmless and the reader needs no memory of its own. `pump` delivers what is new and says how many.
 */
export const connect = <A, Steps extends Record<string, Step<any, any, any>>, K extends keyof Steps & string>(options: {
  readonly from: string;
  readonly event: EventDef<A>;
  readonly to: Process<Steps>;
  readonly input: K & (A extends InputOf<Steps[K]> ? K : never);
}) => {
  let next = 0;
  return {
    pump: Effect.gen(function* () {
      const journal = yield* Journal;
      const lines = yield* journal.read(options.from, next);
      let sent = 0;
      for (const line of lines) {
        const commit: Commit = JSON.parse(line);
        for (const [i, entry] of commit.events.entries()) {
          if (!options.event.is(entry)) continue;
          const payload = options.event.decode(entry) as InputOf<Steps[K]>;
          yield* options.to.send(options.input, payload, `${options.from}#${commit.seq}.${i}`);
          sent++;
        }
        next = commit.seq + 1;
      }
      return sent;
    }),
  };
};
