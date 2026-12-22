/**
 * The open count, between the engine's store and a fenced text journal: every open of a journal is counted on the journal itself, and the
 * newest open owns it.
 *
 * **Details**
 *
 * An open reads the whole log and appends an `opened` record with the next count and a random id (`claim`). Each life then sees the log through
 * `owned`: a read keeps the newest open it found and gives the engine only the engine's own records, numbered as the engine wrote them; a write
 * first checks that the newest open it read is this one, and else throws `TakenOver` and writes nothing. A write goes at the head the last read
 * saw, so a newer open's record makes it conflict, the engine reads again, and the next write is refused. Nothing here reads a clock.
 */
import { StoreConflictError } from "@demlik/tea";
import type {
  FencedJournal,
  JournalConflict,
  JournalEntry,
  JournalRead,
  JournalRefusal,
} from "@demlik/tea/persistence";
import { Option, Predicate, Schema } from "effect";

import type { Guard } from "./journal.ts";

/**
 * A save refused because the journal was opened again since this copy opened it: the newest open owns it. Nothing of the save was written. A
 * life that dies of it ends taken over, and is never restarted.
 */
export class TakenOver extends Schema.TaggedError<TakenOver, { readonly brand: unique symbol }>()(
  "TakenOver",
  {
    /** The key the journal was opened under. */
    key: Schema.String,
    /** This copy's open. */
    open: Schema.Int,
    /** The newest open the journal holds. */
    newest: Schema.Int,
  },
) {
  override get message(): string {
    return `the journal ${this.key} was opened again: open ${this.open} is not the newest, ${this.newest}`;
  }
}

/** One open: its count on its journal, from 1, and a random id, so two opens that read the same head never share a count. */
interface Open {
  readonly count: number;
  readonly id: string;
}

/** An open as the log keeps it. */
const OpenLine = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.TaggedStruct("opened", {
      count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      id: Schema.String,
    }),
  }),
);

/** A line read only as far as its tag, to tell an open from the engine's own records. */
const Tagged = Schema.fromJsonString(
  Schema.Struct({ record: Schema.Struct({ _tag: Schema.String }) }),
);

const isOpenLine = (text: string): boolean =>
  Option.match(Schema.decodeUnknownOption(Tagged)(text), {
    onNone: () => false,
    onSome: (line) => line.record._tag === "opened",
  });

const decodeOpen = Schema.decodeUnknownOption(OpenLine);

/** The text of an open's record. */
const lineOf = (open: Open): string =>
  JSON.stringify({ record: { _tag: "opened", count: open.count, id: open.id } });

/** The key the engine keeps a log under, in a text journal: the stream, then `log`. */
export const logKey = (stream: string): string => JSON.stringify([stream, "log"]);

/** A whole read of a log: the engine's records, numbered 1, 2, ... as the engine wrote them; every open, in order; and the log's real head. */
interface View {
  readonly entries: ReadonlyArray<JournalEntry>;
  readonly opens: ReadonlyArray<Open>;
  readonly head: number;
}

/** An open and the validated prefix each of its lives starts from. */
export interface Claim {
  readonly mine: Open;
  readonly view: View;
}

/** A claim owns its arrays through retries. Each life gets its own arrays once, then only appends. */
const workingView = (view?: View) => ({
  entries: view?.entries.slice() ?? [],
  opens: view?.opens.slice() ?? [],
  head: view?.head ?? 0,
});

/**
 * Validate the whole suffix before advancing the view. The journal counts opens from one.
 * A malformed or out-of-order open is a defect naming the stream and the real revision.
 */
const extend = (stream: string, view: ReturnType<typeof workingView>, read: JournalRead) => {
  const entries: Array<JournalEntry> = [];
  const opens: Array<Open> = [];

  for (const entry of read.entries) {
    if (!isOpenLine(entry.record)) {
      entries.push({ seq: view.entries.length + entries.length + 1, record: entry.record });
      continue;
    }

    const open = Option.getOrUndefined(decodeOpen(entry.record))?.record;
    const before = opens.at(-1)?.count ?? view.opens.at(-1)?.count ?? 0;

    if (open === undefined) {
      throw new Error(`the journal ${stream} holds an open that does not fit, at ${entry.seq}`);
    }

    if (open.count !== before + 1) {
      throw new Error(
        `the journal ${stream} holds open ${open.count} after open ${before}, at ${entry.seq}`,
      );
    }

    opens.push({ count: open.count, id: open.id });
  }

  for (const entry of entries) view.entries.push(entry);
  for (const open of opens) view.opens.push(open);
  view.head = read.head;
};

/** Read a whole log, including every open. */
export const viewOf = (stream: string, read: JournalRead): View => {
  const view = workingView();
  extend(stream, view, read);
  return view;
};

/** A refused read or append, thrown as the engine throws it, so the guard that runs `claim` treats it as it treats a store call's. */
export const refuse = (refusal: JournalConflict | JournalRefusal): never => {
  if (refusal._tag === "journal_conflict") {
    throw Object.assign(new StoreConflictError(refusal.expected, refusal.head), { cause: refusal });
  }

  throw new Error(refusal.message, { cause: refusal });
};

/**
 * Counts one open on the log of `stream`: reads it, and appends `opened` with the next count and `id` at the head it read. A conflict is the
 * guard's to read again and count again; an open of this id the log holds already, whose answer was lost, is answered as it is.
 */
export const claim = (
  journal: FencedJournal,
  stream: string,
  id: string,
  guard: Guard,
): Promise<Claim> => {
  const key = logKey(stream);
  const view = workingView();
  return guard(async () => {
    const read = await journal.read(key, view.head);

    if (read._tag !== "read") {
      return refuse(read);
    }

    extend(stream, view, read);

    const mine = view.opens.find((open) => open.id === id);

    if (mine !== undefined) {
      return { mine, view };
    }

    const open = { count: (view.opens.at(-1)?.count ?? 0) + 1, id };
    const answer = await journal.appendFenced(key, [lineOf(open)], view.head);

    if (answer._tag !== "appended") return refuse(answer);
    view.opens.push(open);
    view.head = answer.head;
    return { mine: open, view };
  });
};

/** The text journal one life sees, and the check its every save ends with. */
interface Owned extends FencedJournal {
  /** Throws `TakenOver` when the newest open the last read found is not this one. */
  readonly check: () => void;
  /** What a read after `after` would give of the log this life last saw, with no read of the journal. */
  readonly held: (after: number) => JournalRead;
}

/**
 * The text journal one life of the open `mine` sees, on the log of `stream`, opened under `name`. A read extends the claim prefix, keeps the
 * newest open, and gives the engine its own records as it numbered them. A write first checks that the newest open read is `mine`: if not, it
 * throws `TakenOver` and writes nothing; if so, it appends at the log's real head and answers in the engine's numbering. A save the engine
 * finds kept already writes nothing, so the life calls `check` after each save too. A record that is neither the engine's nor an open passes
 * to the engine, which ends the life on it.
 */
export const owned = (
  journal: FencedJournal,
  stream: string,
  name: string,
  { mine, view: prefix }: Claim,
): Owned => {
  const key = logKey(stream);
  const view = workingView(prefix);
  let hasRead = false;

  const held = (after: number): JournalRead => ({
    _tag: "read",
    head: view.entries.length,
    entries:
      Number.isInteger(after) && after >= 0
        ? view.entries.slice(after)
        : view.entries.filter((entry) => entry.seq > after),
  });

  const read: FencedJournal["read"] = async (target, after) => {
    if (target !== key) {
      return journal.read(target, after);
    }

    const answer = await journal.read(key, view.head);

    if (answer._tag !== "read") {
      return answer;
    }

    extend(stream, view, answer);
    hasRead = true;

    return held(after);
  };

  const check = () => {
    const newest = view.opens.at(-1);
    if (newest?.count !== mine.count || newest.id !== mine.id) {
      throw new TakenOver({ key: name, open: mine.count, newest: newest?.count ?? 0 });
    }
  };

  const appendFenced: FencedJournal["appendFenced"] = async (target, records, expected) => {
    check();

    if (target !== key) {
      return journal.appendFenced(target, records, expected);
    }

    if (!hasRead) {
      throw new Error(`the journal ${name} was written before it was read`);
    }

    const count = view.entries.length;
    if (expected !== count) {
      return { _tag: "journal_conflict", expected, head: count };
    }

    const answer = await journal
      .appendFenced(key, records, view.head)
      .catch(async (error: unknown) => {
        // An id held with another body may be a newer open's own record of the same save: read again, and a newer open is the answer, else
        // the refusal. Any other refusal is the answer as it came.
        if (Predicate.isTagged(error, "IdReused")) {
          await read(key, 0);
          check();
        }

        throw error;
      });

    if (answer._tag !== "appended") {
      return answer;
    }

    const entries = answer.entries.map((entry, index) => ({
      seq: count + index + 1,
      record: entry.record,
    }));
    for (const entry of entries) view.entries.push(entry);
    view.head = answer.head;

    return { _tag: "appended", head: view.entries.length, entries };
  };

  return {
    fenced: true,
    read,
    append: () => Promise.reject(new Error(`the journal ${name} writes only at the head it read`)),
    appendFenced,
    close: () => journal.close(),
    check,
    held,
  };
};
