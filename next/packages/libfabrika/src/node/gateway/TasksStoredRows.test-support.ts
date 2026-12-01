import type { Sql } from "../../Sql.ts";

const tables = ["entries", "measurements", "unsent"] as const;
const actions = ["insert", "update", "delete"] as const;
type Table = (typeof tables)[number];
type Snapshot = { readonly revision: number; readonly rows: ReturnType<Sql["exec"]> };

const schemaVersions = (sql: Sql) => ({
  main: sql.exec("PRAGMA main.schema_version")[0]?.schema_version,
  temp: sql.exec("PRAGMA temp.schema_version")[0]?.schema_version,
});

const install = (sql: Sql) => {
  sql.exec("CREATE TEMP TABLE tasks_stored_rows (table_name TEXT PRIMARY KEY, revision INTEGER NOT NULL)");
  for (const table of tables) {
    sql.exec("INSERT INTO temp.tasks_stored_rows VALUES (?, 0)", table);
    for (const action of actions) {
      sql.exec(`CREATE TEMP TRIGGER tasks_stored_rows_${table}_${action} AFTER ${action} ON main.${table}
        BEGIN UPDATE tasks_stored_rows SET revision = revision + 1 WHERE table_name = '${table}'; END`);
    }
  }
};

// Each fixture owns all writes to its file and makes a new reader on every connection.
export const makeStoredRows = (sql: Sql, isTransaction: () => boolean) => {
  const cache = new Map<Table, Snapshot>();
  let witness: ReturnType<typeof schemaVersions> | "bypassed" | undefined;
  const read = (table: Table) => sql.exec(`SELECT * FROM "${table}"`);
  const bypass = () => {
    witness = "bypassed";
    cache.clear();
    return tables.map(read);
  };

  return () => {
    // Do not publish rows from a transaction that may roll back and reuse its counter values.
    if (isTransaction() || witness === "bypassed") return tables.map(read);

    if (witness === undefined) {
      // Read first so a missing main table fails through the original SELECT.
      const rows = tables.map((table) => {
        const rows = read(table);
        cache.set(table, { revision: 0, rows });
        return rows;
      });
      install(sql);
      witness = schemaVersions(sql);
      return rows;
    }

    const { main, temp } = schemaVersions(sql);
    if (typeof main !== "number" || typeof temp !== "number" || main !== witness.main || temp !== witness.temp) {
      return bypass();
    }

    const counters = sql.exec(`SELECT table_name, revision FROM temp.tasks_stored_rows
      WHERE typeof(revision) = 'integer' AND revision BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}`);
    const revisions = tables.flatMap((table) => {
      const revision = counters.find((row) => row.table_name === table)?.revision;
      return typeof revision === "number" ? [{ table, revision }] : [];
    });
    if (revisions.length !== tables.length) return bypass();

    return revisions.map(({ table, revision }) => {
      const saved = cache.get(table);
      if (saved?.revision === revision) return saved.rows;
      const rows = read(table);
      cache.set(table, { revision, rows });
      return rows;
    });
  };
};
