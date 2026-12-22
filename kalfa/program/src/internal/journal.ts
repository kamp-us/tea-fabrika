import { isLoggedStore, logLedger, type Store, StoreConflictError } from "@demlik/tea";
import { memoryJournal } from "@demlik/tea/mem";
import { eventSourcedStore, type FencedJournal } from "@demlik/tea/persistence";
import { Effect, type Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Opened, OpenedTypeId } from "../Journal.ts";
import type { Metadata } from "../Step.ts";
import { logged, type Model } from "./machine.ts";
import { claim, type Claim, owned } from "./owned.ts";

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

  constructor(parts: Parts) {
    this.journal = parts.journal;
    this.key = parts.key;
    this.name = parts.name;
    this.guard = parts.guard;
    this.open = parts.open;
  }

  /** The same place over another text journal: a test that wraps the text journal of a place it opened makes the new place with this. */
  over(journal: FencedJournal): Log {
    return new Log({ journal, key: this.key, name: this.name, guard: this.guard, open: this.open });
  }
}

/** What an opened place is made of. */
interface Parts {
  readonly journal: FencedJournal;
  readonly key: string;
  readonly name: string;
  readonly guard: Guard;
  readonly open: Claim;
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
        return { id: data.cmd.id, model, refusal: model.replayed?.refusal };
    }
  });

const fencedStore = (journal: FencedJournal, key: string) =>
  eventSourcedStore(journal, { ...logged, key, fenced: true });

/** The store tea builds over a fenced journal, as the guard wraps it. */
type FencedLog = ReturnType<typeof fencedStore>;

/**
 * The store with each call it makes on its journal run through the guard, and each save ended by `check`: a save the engine finds kept
 * already writes nothing, and a copy taken over must still hear it. Only the members the engine calls are kept, so a call the store makes past
 * them, its own read of what it owes, goes through `readLog` and the guard too.
 */
const guarded = (store: FencedLog, guard: Guard, check: () => void): FencedLog => {
  const saving = <A>(call: () => Promise<A>) =>
    guard(async () => {
      const answer = await call();

      check();

      return answer;
    });

  return {
    logged: store.logged,
    fenced: store.fenced,
    migrate: store.migrate,
    save: (state, msg) => store.save(state, msg),
    saveFenced: (state, version, msg) => store.saveFenced(state, version, msg),
    checkpoint: () => saving(() => store.checkpoint()),
    load: () => guard(() => store.load()),
    loadFenced: () => guard(() => store.loadFenced()),
    readLog: () => guard(() => store.readLog()),
    appendMessage: (message) => saving(() => store.appendMessage(message)),
    commitStep: (step) => saving(() => store.commitStep(step)),
    confirmEffect: (id) => saving(() => store.confirmEffect(id)),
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
): { readonly store: Store<Model>; readonly found: () => boolean } => {
  const log = logOf(opened);
  const journal = owned(log.journal, log.key, log.name, log.open);
  let found = false;
  let wrote = false;
  const writing = <A>(write: () => Promise<A>): Promise<A> => {
    wrote = true;

    return write();
  };

  const store = fencedStore(
    {
      fenced: true,
      read: async (stream, after) => {
        const answer = await journal.read(stream, after);
        // A service can lose its open while sleeping. Its saved step can run
        // at boot before the first write, so check the open on the boot read.
        if (checkOwner && !wrote && answer._tag === "read") journal.check();

        found ||= !wrote && answer._tag === "read" && answer.entries.length > 0;

        return answer;
      },
      append: (stream, records) => writing(() => journal.append(stream, records)),
      appendFenced: (stream, records, expected) =>
        writing(() => journal.appendFenced(stream, records, expected)),
      close: () => journal.close(),
    },
    log.key,
  );

  return { store: guarded(store, log.guard, journal.check), found: () => found };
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
