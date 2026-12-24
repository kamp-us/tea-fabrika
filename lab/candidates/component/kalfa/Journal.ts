/**
 * Storage: one append-only list of entries for each process, and its latest snapshot. `append` is one atomic write, and
 * it fails when an entry's place is already taken. That failure is the fence: only one live copy of a process can win.
 */
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

export class JournalError extends Schema.TaggedError<JournalError>()("JournalError", {
  reason: Schema.Literals(["taken", "unavailable"]),
  message: Schema.String
}) {}

export interface Row { readonly seq: number; readonly id: string | null; readonly body: string }
export interface Snapshot { readonly seq: number; readonly body: string }

export class Journal extends Context.Service<Journal, {
  /** The latest snapshot, the row it was made from, and every row after that. Without a snapshot, every row. */
  readonly open: (process: string) => Effect.Effect<{ readonly snapshot: Snapshot | undefined; readonly rows: ReadonlyArray<Row> }, JournalError>
  /** Adds rows, and replaces the snapshot, all or nothing. */
  readonly append: (process: string, rows: ReadonlyArray<Row>, snapshot?: Snapshot) => Effect.Effect<void, JournalError>
  /** The rows of messages a sender named. */
  readonly find: (process: string, ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<Row>, JournalError>
  /** Rows after a place, oldest first, at most 256 of them. */
  readonly read: (process: string, after: number) => Effect.Effect<ReadonlyArray<Row>, JournalError>
}>()("lab/component/Journal") {}

/** The bytes of an in-memory journal. Keep it and drop everything else to model a crash. */
export type MemoryStore = Map<string, { rows: Array<Row>; snapshot: Snapshot | undefined }>
const taken = (process: string, seq: number) =>
  new JournalError({ reason: "taken", message: `step ${seq} of "${process}" is already saved. Another copy of this process is running.` })

export const makeMemory = (store: MemoryStore = new Map()): Journal["Service"] => {
  const of = (process: string) => {
    let kept = store.get(process)
    if (kept === undefined) store.set(process, kept = { rows: [], snapshot: undefined })
    return kept
  }
  return Journal.of({
    open: (process) => Effect.sync(() => {
      const { rows, snapshot } = of(process)
      return { snapshot, rows: rows.slice(Math.max(0, (snapshot?.seq ?? 0) - 1)) }
    }),
    append: (process, rows, snapshot) => Effect.suspend(() => {
      const kept = of(process)
      if (rows[0] !== undefined && rows[0].seq !== kept.rows.length + 1) return Effect.fail(taken(process, rows[0].seq))
      kept.rows.push(...rows)
      if (snapshot !== undefined) kept.snapshot = snapshot
      return Effect.void
    }),
    find: (process, ids) => Effect.sync(() => of(process).rows.filter((row) => row.id !== null && ids.includes(row.id))),
    read: (process, after) => Effect.sync(() => of(process).rows.slice(after, after + 256))
  })
}
export const layerMemory = (store?: MemoryStore) => Layer.sync(Journal, () => makeMemory(store))

/** The journal on any `effect/sql` client: two tables. */
export const layerSql: Layer.Layer<Journal, JournalError, SqlClient.SqlClient> = Layer.effect(Journal, Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const unavailable = Effect.mapError((error: unknown) => new JournalError({ reason: "unavailable", message: String((error as { cause?: unknown }).cause ?? error) }))
  yield* sql`CREATE TABLE IF NOT EXISTS steps (process TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, body TEXT NOT NULL, PRIMARY KEY (process, seq)) WITHOUT ROWID`.pipe(unavailable)
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS steps_id ON steps (process, id) WHERE id IS NOT NULL`.pipe(unavailable)
  yield* sql`CREATE TABLE IF NOT EXISTS snapshots (process TEXT PRIMARY KEY, seq INTEGER NOT NULL, body TEXT NOT NULL)`.pipe(unavailable)
  const last = (process: string) => sql<{ last: number }>`SELECT COALESCE(MAX(seq), 0) AS last FROM steps WHERE process = ${process}`
  return Journal.of({
    open: (process) => Effect.gen(function*() {
      const [snapshot] = yield* sql<Snapshot>`SELECT seq, body FROM snapshots WHERE process = ${process}`
      const rows = yield* sql<Row>`SELECT seq, id, body FROM steps WHERE process = ${process} AND seq >= ${snapshot?.seq ?? 0} ORDER BY seq`
      return { snapshot, rows }
    }).pipe(sql.withTransaction, unavailable),
    append: (process, rows, snapshot) => Effect.gen(function*() {
      // The insert takes the write lock before anything is read, so two copies cannot both see the place free.
      const first = rows[0]!
      for (const row of rows) {
        const done = yield* sql`INSERT INTO steps (process, seq, id, body) VALUES (${process}, ${row.seq}, ${row.id}, ${row.body}) ON CONFLICT DO NOTHING RETURNING seq`
        if (done.length === 0) return yield* taken(process, row.seq)
      }
      const [end] = yield* last(process)
      if (end!.last !== first.seq + rows.length - 1) return yield* taken(process, first.seq)
      if (snapshot !== undefined) yield* sql`INSERT INTO snapshots (process, seq, body) VALUES (${process}, ${snapshot.seq}, ${snapshot.body}) ON CONFLICT (process) DO UPDATE SET seq = excluded.seq, body = excluded.body`
    }).pipe(sql.withTransaction, Effect.catchIf((error) => !(error instanceof JournalError), (error) => unavailable(Effect.fail(error)))) as Effect.Effect<void, JournalError>,
    find: (process, ids) => sql<Row>`SELECT seq, id, body FROM steps WHERE process = ${process} AND ${sql.in("id", ids)}`.pipe(unavailable),
    read: (process, after) => sql<Row>`SELECT seq, id, body FROM steps WHERE process = ${process} AND seq > ${after} ORDER BY seq LIMIT 256`.pipe(unavailable)
  })
}))
