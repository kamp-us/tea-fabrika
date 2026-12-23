import { isLoggedStore, logLedger, type Store, StoreConflictError } from "@demlik/tea";
import { memoryJournal } from "@demlik/tea/mem";
import { eventSourcedStore, type FencedJournal } from "@demlik/tea/persistence";
import { Effect, Predicate, Record, type Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Opened, OpenedTypeId } from "../Journal.ts";
import type { Metadata } from "../Step.ts";
import { logged, type Model } from "./machine.ts";
import { claim, type Claim, logKey, owned, refuse } from "./owned.ts";

/** The states a process keeps: one key per state name, each holding that state's value in its JSON form. */
export type Saved = Readonly<Record<string, Schema.Json>>;

/**
 * What runs each call a life makes on its store, and an open's count: it calls, and answers what the call answered, or throws. A conflict is
 * read again and tried again here, inside the one call, so the engine never sees a try that did not take.
 */
export type Guard = <A>(call: () => Promise<A>) => Promise<A>;

/** What one opened place holds: a fenced text journal, the stream of this process's log inside it, its journal key, its open, and its guard. */
class Log implements Opened {
  declare readonly [OpenedTypeId]: true;
  readonly journal: FencedJournal;
  /** The stream the log is kept under, `journal/<name>`. */
  readonly key: string;
  /** The key the journal was opened under. */
  readonly name: string;
  readonly guard: Guard;
  /** This open and its validated prefix. */
  readonly open: Claim;
  readonly laws: Laws | undefined;

  constructor(parts: Parts) {
    this.journal = parts.journal;
    this.key = parts.key;
    this.name = parts.name;
    this.guard = parts.guard;
    this.open = parts.open;
    this.laws = parts.laws;
  }

  /** The same place over another text journal: a test that wraps the text journal of a place it opened makes the new place with this. */
  over(journal: FencedJournal, laws?: Laws): Log {
    return new Log({
      journal,
      key: this.key,
      name: this.name,
      guard: this.guard,
      open: this.open,
      laws,
    });
  }
}

/** What an opened place is made of. */
interface Parts {
  readonly journal: FencedJournal;
  readonly key: string;
  readonly name: string;
  readonly guard: Guard;
  readonly open: Claim;
  readonly laws?: Laws | undefined;
}

/** What a law asks of the lives on a place it made with `over`. No product code sets it. */
interface Laws {
  /** Hears how many records each read of the log gave the engine to decode. */
  readonly handed?: (records: number) => void;
  /** False leaves the engine's own view of the log off the store, so a law can compare the two. */
  readonly viewed?: boolean;
}

/**
 * Opens the log of `stream`, under the journal key `name`, in a fenced text journal: counts the open on the log, inside the guard, and gives
 * the place. A journal's open makes its places with this. With no `id` the open is new, under a random id; with one, an open of that id the
 * log holds already is this place again, and nothing is appended, so a host that sleeps reopens its own open every time it wakes. A failure
 * the guard ends the call with is a defect.
 */
export const openOn = (
  journal: FencedJournal,
  stream: string,
  name: string,
  guard: Guard,
  id?: string,
): Effect.Effect<Opened> =>
  Effect.flatMap(
    id === undefined ? Effect.sync(() => SecureRandom.uuidV4Unsafe()) : Effect.succeed(id),
    (chosen) =>
      Effect.map(
        Effect.promise(() => claim(journal, stream, chosen, guard)),
        (open) => new Log({ journal, key: stream, name, guard, open }),
      ),
  );

/** Whether this open still owns its journal: read now, and false when the journal cannot be read. */
export const isNewest = (opened: Opened): Effect.Effect<boolean> => {
  const { journal, key, name, open, guard } = logOf(opened);
  return Effect.tryPromise(() =>
    guard(async () => {
      const life = owned(journal, key, name, open);
      const answer = await life.read(logKey(key), 0);
      if (answer._tag !== "read") return refuse(answer);
      life.check();
    }),
  ).pipe(Effect.isSuccess);
};

/** The text journal and the key an opened place holds. A place made by anything else is a defect. */
export const logOf = (opened: Opened): Log => {
  if (opened instanceof Log) {
    return opened;
  }

  throw new Error("a journal opened a place this package did not make");
};

/**
 * A fresh durable store over the place, one for each life, so each life reads the log from its journal: a message is written before its step
 * runs, and the step's answer and its confirmation after.
 */
export const storeFor = (opened: Opened): Store<Model> => lifeOn(opened).store;

/** Reconcile a staged failure against the actual unconfirmed step without running it. */
export const unfinished = (opened: Opened) =>
  Effect.promise(async () => {
    const store = storeFor(opened);
    if (!isLoggedStore(store)) return;
    for (const { effect } of logLedger(await store.readLog()).surviving()) {
      const work = logged.command.safeParse(effect);
      if (work.success && work.data._tag === "step") return work.data.id;
    }
  });

/** Earlier timers kept only a ref and deadline. Follow successful steps back to their original delivery. */
export function priorTimer(records: readonly { record: object }[], ref: string) {
  const origins = new Map<string, Metadata | "init">();
  for (const { record } of records) {
    if (!("msg" in record)) continue;
    const saved = logged.message.safeParse(record.msg);
    if (!saved.success) return;
    const msg = saved.data;
    if (msg._tag !== "step_ok" && msg._tag !== "init_ok") continue;
    const started = msg.value.timers?.started;
    if (!started?.length) continue;
    const { cmd } = msg;
    const source =
      cmd._tag === "init"
        ? "init"
        : (cmd.source ??
          (cmd.id.startsWith("timer:") ? origins.get(cmd.id.slice(6)) : cmd.metadata));
    if (source) for (const timer of started) origins.set(timer.ref, source);
  }
  return origins.get(ref);
}

export const timerOrigin = (opened: Opened, ref: string) =>
  Effect.promise(async () => {
    const store = storeFor(opened);
    if (!isLoggedStore(store)) return;
    return priorTimer((await store.readLog()).records, ref);
  });

/** A fatal signal may finish the last applied answer, but must never run an owed command. */
export const lastAppliedStep = (opened: Opened) =>
  Effect.promise(async () => {
    const store = storeFor(opened);
    if (!isLoggedStore(store)) return;
    const { records } = await store.readLog();
    const applied = new Map<string, Model>();
    for (const { record } of records.toReversed()) {
      if (record._tag === "applied") applied.set(record.sourceId, record.state);
      if (record._tag !== "message") continue;
      const model = applied.get(record.id);
      if (!model) continue;
      const message = logged.message.safeParse(record.msg);
      if (!message.success) continue;
      const { data } = message;
      if ((data._tag === "step_ok" || data._tag === "step_err") && data.cmd._tag === "step")
        return { id: data.cmd.id, model, refusal: model.refused ?? model.replayed?.refusal };
    }
  });

const fencedStore = (journal: FencedJournal, key: string) =>
  eventSourcedStore(journal, { ...logged, key, fenced: true });

/** The store tea builds over a fenced journal, as the guard wraps it. */
type FencedLog = ReturnType<typeof fencedStore>;

/** What tea's engine asks of its own view of a log: each member answers one question from what the store holds in memory. */
type LogView = Readonly<Record<string, (...args: ReadonlyArray<unknown>) => Promise<unknown>>>;

const isLogView = (value: unknown): value is LogView =>
  Predicate.isObject(value) && Object.values(value).every(Predicate.isFunction);

/**
 * tea's own view of the log on a store it built, and the symbol it sits under. tea exports neither, so the symbol is found by its description.
 * A tea that keeps no such view gives none: its engine then asks `readLog`, which is right and slow, and laws J13 and J16 are red.
 */
export const viewOn = (
  store: object,
): { readonly at: symbol; readonly view: LogView } | undefined => {
  const at = Object.getOwnPropertySymbols(store).find(
    (symbol) => symbol.description === "tea.durableView",
  );
  const view: unknown = at === undefined ? undefined : Reflect.get(store, at);

  return at !== undefined && isLogView(view) ? { at, view } : undefined;
};

/** A life's store, which runs every save, and what answers a question the store cannot. */
interface Reads {
  readonly store: FencedLog;
  /** Reads what the journal holds past what this life saw, and says whether `store` has not taken all of it in. */
  readonly behind: () => Promise<boolean>;
  /** A new store over the log as this life last saw it, which reads nothing more from the journal. */
  readonly held: () => FencedLog;
}

/**
 * The store as the engine calls it, with each call run through the guard, one at a time, and each save ended by `check`: a save the engine finds
 * kept already writes nothing, and a copy taken over must still hear it.
 *
 * tea's store answers what a step owes from memory, and a wrapper that drops that view makes the engine read the whole log for every message
 * (3648). So the view is passed on, but it knows only what this store read or wrote. Each question therefore first reads the journal past what
 * the life saw, which also finds a newer open for the next `check`. When the journal holds records the store did not take in, as after a
 * takeover, and before the store's first save, the whole log answers instead, as it does for an engine with no view.
 */
const guarded = (
  { store, behind, held }: Reads,
  guard: Guard,
  check: () => void,
  viewed: boolean,
): FencedLog => {
  let tail: Promise<unknown> = Promise.resolve();
  // A read of the journal's end and a save must not cross, or the save's own record is taken in twice.
  const alone = <A>(call: () => Promise<A>): Promise<A> => {
    const next = tail.then(() => guard(call));

    tail = next.catch(() => undefined);

    return next;
  };
  const saving = <A>(call: () => Promise<A>) =>
    alone(async () => {
      const answer = await call();

      check();

      return answer;
    });
  const found = viewed ? viewOn(store) : undefined;
  const asking =
    (name: string, now: LogView[string]): LogView[string] =>
    (...args) =>
      alone(async () => {
        if (!(await behind())) return now(...args);

        const whole = held();
        // The view starts from the newest checkpoint. This checks every record, as an engine with no view does.
        await whole.readLog();
        const then = viewOn(whole)?.view[name];
        if (then === undefined) throw new Error(`the engine's view of the log lost ${name}`);

        return then(...args);
      });

  return {
    logged: store.logged,
    fenced: store.fenced,
    migrate: store.migrate,
    save: (state, msg) => store.save(state, msg),
    saveFenced: (state, version, msg) => store.saveFenced(state, version, msg),
    checkpoint: () => saving(() => store.checkpoint()),
    load: () => alone(() => store.load()),
    loadFenced: () => alone(() => store.loadFenced()),
    readLog: () =>
      alone(async () => {
        await behind();

        return held().readLog();
      }),
    appendMessage: (message) => saving(() => store.appendMessage(message)),
    commitStep: (step) => saving(() => store.commitStep(step)),
    confirmEffect: (id) => saving(() => store.confirmEffect(id)),
    ...(found === undefined
      ? {}
      : { [found.at]: Record.map(found.view, (now, name) => asking(name, now)) }),
  };
};

/**
 * One life's store over the place, and whether the life found any of the engine's records on the log when it read it at boot: work run at boot
 * on a log that held records is work run again. Boot is every read before the life's first write: the engine reads the log again later, and
 * then finds the life's own records. The life sees the log through its open (`owned`), so a write after a newer open is refused.
 */
export const lifeOn = (
  opened: Opened,
  checkOwner = false,
): {
  readonly store: Store<Model>;
  readonly found: () => boolean;
  /** Throws `TakenOver` when the last read of the log found a newer open. */
  readonly check: () => void;
} => {
  const log = logOf(opened);
  const journal = owned(log.journal, log.key, log.name, log.open);
  const key = logKey(log.key);
  let found = false;
  let wrote = false;
  // How far the store has taken the engine's records in: nothing before its first save. A load starts by asking for the head. Any other read may
  // see more records than the store takes in, so it never moves this on: too low a number only sends one question to the whole log.
  let taken: number | undefined;
  const writing = <A>(write: () => Promise<A>): Promise<A> => {
    wrote = true;

    return write();
  };

  const read: FencedJournal["read"] = async (stream, after) => {
    const answer = await journal.read(stream, after);
    // A service can lose its open while sleeping. Its saved step can run
    // at boot before the first write, so check the open on the boot read.
    if (checkOwner && !wrote && answer._tag === "read") journal.check();

    found ||= !wrote && answer._tag === "read" && answer.head > 0;

    return answer;
  };

  const store = fencedStore(
    {
      fenced: true,
      read: async (stream, after) => {
        const answer = await read(stream, after);
        if (stream === key && answer._tag === "read") {
          taken =
            after === Number.MAX_SAFE_INTEGER || taken === undefined
              ? answer.head
              : Math.min(taken, answer.head);
          log.laws?.handed?.(answer.entries.length);
        }

        return answer;
      },
      append: (stream, records) => writing(() => journal.append(stream, records)),
      appendFenced: (stream, records, expected) =>
        writing(async () => {
          const answer = await journal.appendFenced(stream, records, expected);
          if (stream === key && answer._tag === "appended") taken = answer.head;

          return answer;
        }),
      close: () => journal.close(),
    },
    log.key,
  );

  const behind = async () => {
    const answer = await read(key, Number.MAX_SAFE_INTEGER);
    if (answer._tag !== "read") return refuse(answer);

    return answer.head !== taken;
  };

  const readOnly = () => Promise.reject(new Error(`a read of the journal ${log.name} wrote to it`));
  const held = () =>
    fencedStore(
      {
        fenced: true,
        read: async (stream, after) => {
          if (stream !== key) return read(stream, after);
          const answer = journal.held(after);
          log.laws?.handed?.(answer.entries.length);

          return answer;
        },
        append: readOnly,
        appendFenced: readOnly,
        close: () => Promise.resolve(),
      },
      log.key,
    );

  return {
    store: guarded({ store, behind, held }, log.guard, journal.check, log.laws?.viewed ?? true),
    found: () => found,
    check: journal.check,
  };
};

/**
 * The guard of a journal in memory: a conflict calls once more. In memory a conflict comes only from a newer open, which the call made again
 * sees, so a second conflict in a row is a defect that names the stream.
 */
export const onceMore =
  (stream: string): Guard =>
  async (call) => {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof StoreConflictError)) {
        throw error;
      }
    }

    try {
      return await call();
    } catch (error) {
      if (error instanceof StoreConflictError) {
        throw new Error(`the journal ${stream} conflicted twice in a row with no newer open`, {
          cause: error,
        });
      }

      throw error;
    }
  };

/** A fenced text journal in memory, one log per stream, lost when the app stops. */
export const memoryText = (): FencedJournal => memoryJournal({ fenced: true });
