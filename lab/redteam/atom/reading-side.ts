// Is the reading side worth keeping on a different step engine? Here the engine is a SQLite transaction with one row per
// state, and it is the only truth. Atoms are a read-only cache over it: a registry per process, keyed families, derived
// views, streams. No code of the prototype is used.
import { DatabaseSync } from "node:sqlite";
import { Schema } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";

export interface State<A> {
  readonly key: string;
  readonly schema: Schema.Codec<A, any>;
  readonly initial: A;
}

export interface Tx {
  readonly get: <A>(state: State<A>) => A;
  readonly set: <A>(state: State<A>, value: A) => void;
}

export const openEngine = (db: DatabaseSync, process: string) => {
  db.exec("CREATE TABLE IF NOT EXISTS states (process TEXT, key TEXT, value TEXT, PRIMARY KEY (process, key))");
  const select = db.prepare("SELECT value FROM states WHERE process = ? AND key = ?");
  const upsert = db.prepare("INSERT INTO states VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value");
  const watchers = new Map<string, Set<() => void>>();
  const read = <A>(state: State<A>): A => {
    const row = select.get(process, state.key) as { value: string } | undefined;
    // A value that does not decode throws, for a reader as for a writer.
    return row === undefined ? state.initial : Schema.decodeSync(Schema.toCodecJson(state.schema))(JSON.parse(row.value));
  };
  return {
    read,
    /** All or nothing. A value that does not encode throws and rolls back. */
    step: (body: (tx: Tx) => void): void => {
      const touched = new Set<string>();
      db.exec("BEGIN IMMEDIATE");
      try {
        body({
          get: read,
          set: (state, value) => {
            upsert.run(process, state.key, JSON.stringify(Schema.encodeSync(Schema.toCodecJson(state.schema))(value)));
            touched.add(state.key);
          },
        });
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      // After the commit, and apart from it: a page's bug is the page's, never the writer's.
      try {
        Atom.batch(() => {
          for (const key of touched) for (const tell of [...(watchers.get(key) ?? [])]) tell();
        });
      } catch {
        // The view that threw throws again for whoever reads it.
      }
    },
    watch: (key: string, tell: () => void) => {
      const all = watchers.get(key) ?? new Set();
      watchers.set(key, all.add(tell));
      return () => void all.delete(tell);
    },
  };
};
export type Engine = ReturnType<typeof openEngine>;

// Which engine a registry reads from. Seeded by `reader`, and kept alive: this one value lives nowhere else.
const engine = Atom.keepAlive(Atom.make<Engine | undefined>(undefined));

/** A registry for one process. Upstream may forget any state in it: the engine still has the value. */
export const reader = (of: Engine) => AtomRegistry.make({ initialValues: [[engine, of]] });

/** A state as an atom that can only be read. It is not `Writable`, so no page can go around the step. */
export const atom = <A>(state: State<A>): Atom.Atom<A> =>
  Atom.make((get) => {
    const from = get(engine);
    if (from === undefined) throw new Error("read a state through `reader(engine)`");
    get.addFinalizer(from.watch(state.key, () => get.refreshSelf()));
    return from.read(state);
  });
