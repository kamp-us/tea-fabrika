/**
 * The builder's `spawn` with the snapshot it leaves out, to see what a snapshot brings back.
 *
 * Everything but `spawn` is the builder's own (`event`, `fold`, `Reader`, `Tx`, the commit format, the libraries). A
 * snapshot is a cache beside the log, as the builder's guess says: the position, the spent input ids, the retracted
 * commits, and the state of each fold the program lists, under the fold's NAME and a version the author raises.
 *
 * The whole log is read only when it must be: a fold the snapshot does not hold, `commits`, the answer to an old
 * input, or a retraction that reaches behind the snapshot.
 */
import { Clock, Effect, Semaphore } from "effect";

import type { Commit, Entry, Fold } from "../../../contenders/eventlog/kernel.ts";
import { FoldFailed, Journal, Reader, Restored, Retracted, Stale, Tx } from "../../../contenders/eventlog/kernel.ts";

export interface Kept {
  readonly fold: Fold<any>;
  readonly version: number;
}
export interface Snapshot {
  readonly at: number;
  readonly seen: ReadonlyArray<readonly [string, number]>;
  readonly gone: ReadonlyArray<number>;
  readonly folds: Readonly<Record<string, { readonly version: number; readonly state: unknown }>>;
}

const targets = (events: ReadonlyArray<Entry>): ReadonlyArray<number> =>
  events.flatMap((e) => (Retracted.is(e) ? [Retracted.decode(e).seq] : Restored.is(e) ? [Restored.decode(e).seq] : []));

export const spawn = Effect.fnUntraced(function* (id: string, kept: ReadonlyArray<Kept>, stored?: string) {
  const journal = yield* Journal;
  let base: Snapshot = stored === undefined ? { at: 0, seen: [], gone: [], folds: {} } : JSON.parse(stored);
  const parse = (lines: ReadonlyArray<string>): Array<Commit> => lines.map((line) => JSON.parse(line));
  let commits = parse(yield* journal.read(id, base.at)); // commits[i] has the number base.at + i
  const seen = new Map(base.seen);
  for (const commit of commits) if (commit.input !== undefined) seen.set(commit.input, commit.seq);
  const turn = yield* Semaphore.make(1);
  let cache = new WeakMap<Fold<any>, { state: unknown; next: number }>();
  let fullReads = 0;

  const readAll = Effect.gen(function* () {
    if (base.at === 0) return;
    fullReads++;
    commits = parse(yield* journal.read(id, 0));
    base = { at: 0, seen: [], gone: [], folds: {} };
    cache = new WeakMap();
  });
  // A retraction written after the snapshot can reach behind it. Then the stored states are wrong in every later life,
  // not only in the one that wrote it. (The first version of this file missed that, and the drawn runs of S0 found it.)
  if (commits.some((c) => targets(c.events).some((seq) => seq < base.at))) yield* readAll;
  const end = () => base.at + commits.length;
  const goneAfter = (extra: ReadonlyArray<Entry>) => {
    const gone = new Set(base.gone);
    for (const events of [...commits.map((c) => c.events), extra])
      for (const e of events) {
        if (Retracted.is(e)) gone.add(Retracted.decode(e).seq);
        else if (Restored.is(e)) gone.delete(Restored.decode(e).seq);
      }
    return gone;
  };
  const from = (f: Fold<any>) => {
    if (base.at === 0) return { state: f.initial };
    const held = base.folds[f.name];
    return held !== undefined && kept.some((k) => k.fold.name === f.name && k.version === held.version) ? held : undefined;
  };

  const stateOf = <S>(f: Fold<S>, pending: ReadonlyArray<Entry> = []): Effect.Effect<S, FoldFailed> =>
    Effect.gen(function* () {
      if (from(f) === undefined || targets(pending).some((seq) => seq < base.at)) yield* readAll;
      return yield* Effect.try({
        try: () => {
          const tip: Commit = { seq: end(), at: 0, events: pending };
          const again = !f.whole && targets(pending).length > 0;
          const hit = again ? undefined : cache.get(f);
          const gone = hit !== undefined || f.whole ? undefined : goneAfter(pending);
          let state = (hit === undefined ? from(f)!.state : hit.state) as S;
          for (let i = hit?.next ?? 0; i < commits.length; i++)
            if (gone?.has(commits[i]!.seq) !== true) state = f.apply(state, commits[i]!);
          if (!again) cache.set(f, { state, next: commits.length });
          return pending.length === 0 ? state : f.apply(state, tip);
        },
        catch: (cause) => new FoldFailed({ fold: f.name, cause }),
      });
    });
  const readerOf = (pending?: ReadonlyArray<Entry>) =>
    Reader.of({
      get: (f) => stateOf(f, pending),
      commits: Effect.andThen(readAll, Effect.sync(() => commits.slice())),
      retracted: Effect.sync(() => goneAfter([])),
    });

  return {
    fullReads: () => fullReads,
    query: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Reader, readerOf()),
    transact: <E, R>(decide: Effect.Effect<void, E, R>, inputId?: string) =>
      turn.withPermit(
        Effect.gen(function* () {
          const before = inputId === undefined ? undefined : seen.get(inputId);
          if (before !== undefined) {
            if (before < base.at) yield* readAll;
            return commits[before - base.at]!.events;
          }
          const pending: Array<Entry> = [];
          yield* decide.pipe(
            Effect.provideService(Tx, Tx.of({ emit: (entry) => Effect.sync(() => void pending.push(entry)) })),
            Effect.provideService(Reader, readerOf(pending)),
          );
          const commit: Commit = {
            seq: end(),
            at: yield* Clock.currentTimeMillis,
            ...(inputId === undefined ? {} : { input: inputId }),
            events: pending,
          };
          if (targets(pending).some((seq) => seq < base.at)) yield* readAll;
          yield* Effect.uninterruptible(
            Effect.tap(journal.append(id, commit.seq, JSON.stringify(commit)), () =>
              Effect.sync(() => {
                commits.push(commit);
                if (inputId !== undefined) seen.set(inputId, commit.seq);
                if (targets(pending).length > 0) cache = new WeakMap();
              }),
            ),
          );
          return commit.events;
        }),
      ),
    /** The snapshot as text, for the caller to store. It is a cache: losing it costs time and nothing else. */
    snapshot: turn.withPermit(
      Effect.gen(function* () {
        const folds: Record<string, { version: number; state: unknown }> = {};
        for (const k of kept) folds[k.fold.name] = { version: k.version, state: yield* stateOf(k.fold) };
        const snap: Snapshot = { at: end(), seen: [...seen], gone: [...goneAfter([])], folds };
        return JSON.stringify(snap);
      }),
    ),
  };
});
export { Stale };
