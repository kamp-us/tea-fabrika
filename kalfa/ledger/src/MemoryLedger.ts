/**
 * The memory ledger, the `@kalfa/ledger/memory` entry point: a Ledger kept in the process, for tests and small tools.
 *
 * **Details**
 *
 * It is the whole protocol with nothing under it: the shared core (`internal/provider.ts`) on a book of one value. It holds its entries as JSON text, as a SQLite
 * row does, and parses them again on the way out, so a caller that changes what it sent or what it read changes nothing kept. Its state is one value, changed by
 * one `SubscriptionRef.modify` for each append and for each whole transaction, so the decision and the keep are one step, and each state is published only once
 * it is kept. A wait reads the published states in its own fiber. The admissions it is handed run inside that same modify, on the draft, so what they append is
 * kept with the entry or not at all. It logs nothing and raises no `Failure`: nothing in memory can fail to answer, so its draft never throws. One build gives
 * the Ledger and the `RemoteLedger`, as one ledger.
 */
import { Effect, HashMap, Layer, Option, Result, SubscriptionRef } from "effect";

import { Position, Revision } from "./Entry.ts";
import type { Entry } from "./Entry.ts";
import type { EntryId } from "./EntryId.ts";
import * as Checks from "./internal/checks.ts";
import * as Provider from "./internal/provider.ts";
import type { Ledger, RemoteLedger } from "./Ledger.ts";
import type { AnyAdmission } from "./LedgerAdmission.ts";
import { defaults, type Settings } from "./Settings.ts";

/** One stream: its entries, oldest first, and where each id sits among them. */
interface Held {
  readonly entries: ReadonlyArray<Provider.Kept>;
  readonly ids: HashMap.HashMap<EntryId, number>;
}

/** The whole log: the last position given, the last arrival, and the streams. */
interface State {
  readonly position: number;
  readonly arrivedAt: number;
  readonly streams: HashMap.HashMap<string, Held>;
}

const EMPTY: State = { position: 0, arrivedAt: 0, streams: HashMap.empty() };

const NONE: Held = { entries: [], ids: HashMap.empty() };

/** An entry as a read gives it: the text parsed again, so what a caller holds is its own. */
const toEntry = (kept: Provider.Kept): Entry => ({
  id: kept.id,
  stream: kept.stream,
  revision: kept.revision,
  position: kept.position,
  arrivedAt: kept.arrivedAt,
  type: kept.type,
  body: Checks.parsed(kept.body),
  metadata: Checks.parsedMetadata(kept.metadata),
});

/** Whether a stream belongs on a page of names: it starts with the prefix, sorts after the cursor, and held an entry at the list's first page. */
const onPage = (name: string, held: Held, page: Provider.NamesAsked): boolean =>
  name.startsWith(page.prefix) &&
  (page.after === undefined || name > page.after) &&
  (held.entries[0]?.position ?? Number.POSITIVE_INFINITY) <= page.upTo;

/**
 * One page of names, in JavaScript's string order: one pass over every stream, keeping the `count` least names that belong, so a page copies at most `count`
 * names. A pass for each page costs time on a big log, which a test ledger can spend.
 */
const pageOfNames = (
  streams: HashMap.HashMap<string, Held>,
  page: Provider.NamesAsked,
): ReadonlyArray<string> => {
  const kept: Array<string> = [];

  for (const [name, held] of streams) {
    const greatest = kept.at(-1);

    if (
      onPage(name, held, page) &&
      (kept.length < page.count || greatest === undefined || name < greatest)
    ) {
      const at = kept.findIndex((each) => name < each);

      kept.splice(at === -1 ? kept.length : at, 0, name);

      if (kept.length > page.count) {
        kept.pop();
      }
    }
  }

  return kept;
};

/** A draft over one state: it reads the state as kept so far, and each keep makes the next one. Its calls never throw. */
const drafted = (start: State): { readonly draft: Provider.Draft; readonly state: () => State } => {
  let state = start;

  const heldBy = (stream: string): Held =>
    Option.getOrElse(HashMap.get(state.streams, stream), () => NONE);

  const draft: Provider.Draft = {
    get: (stream, id) => {
      const held = heldBy(stream);

      return Option.getOrUndefined(
        Option.flatMapNullishOr(HashMap.get(held.ids, id), (at) => held.entries[at]).pipe(
          Option.map(toEntry),
        ),
      );
    },
    head: (stream) => {
      const { entries } = heldBy(stream);

      return {
        revision: Revision.make(entries.length),
        position: entries.at(-1)?.position ?? Position.make(0),
      };
    },
    entries: (stream, after, count) =>
      heldBy(stream)
        .entries.slice(after, after + count)
        .map(toEntry),
    last: () => ({ position: Position.make(state.position), arrivedAt: state.arrivedAt }),
    keep: (kept) => {
      const held = heldBy(kept.stream);

      state = {
        position: kept.position,
        arrivedAt: kept.arrivedAt,
        streams: HashMap.set(state.streams, kept.stream, {
          entries: [...held.entries, kept],
          ids: HashMap.set(held.ids, kept.id, held.entries.length),
        }),
      };
    },
    names: (page) => pageOfNames(state.streams, page),
  };

  return { draft, state: () => state };
};

/** The book of one state: an atomic change is one modify, a look reads the state, and every published state is a change. */
const book = (ref: SubscriptionRef.SubscriptionRef<State>): Provider.Book => ({
  atomically: <A, B>(body: (draft: Provider.Draft) => Result.Result<A, B>) =>
    SubscriptionRef.modify(ref, (current): readonly [Result.Result<A, B>, State] => {
      const made = drafted(current);
      const answer = body(made.draft);

      return [answer, Result.isSuccess(answer) ? made.state() : current];
    }),
  look: <A>(body: (draft: Provider.Draft) => A) =>
    Effect.map(SubscriptionRef.get(ref), (current) => body(drafted(current).draft)),
  grown: SubscriptionRef.changes(ref),
});

/**
 * A new, empty memory ledger, given as the Ledger and as the `RemoteLedger`, one service under both keys, with the app's admissions in their order. A setting
 * the schema refuses dies when the layer is built, naming `limits.bytes`, and so does a list that holds one tag twice, naming its key. The layer needs each
 * admission's layer. Each build starts empty.
 *
 * @category layers
 */
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<Ledger | RemoteLedger, never, Admissions[number]["Identifier"]> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const rules = yield* Provider.ready(settings, admissions ?? []);
      const state = yield* SubscriptionRef.make(EMPTY);

      return Provider.make(book(state), settings, rules);
    }),
  );
