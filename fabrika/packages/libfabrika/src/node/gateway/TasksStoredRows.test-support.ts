import type { Sql } from "../../Sql.ts";

const tables = ["entries", "measurements", "unsent"] as const;
const actions = ["insert", "update", "delete"] as const;
type Table = (typeof tables)[number];
const triggerName = (table: Table, action: (typeof actions)[number]) =>
  `tasks_stored_rows_${table}_${action}`;
type Snapshot = { readonly revision: number; readonly rows: ReturnType<Sql["exec"]> };

const schemaVersions = (sql: Sql) => {
  const main = sql.exec("PRAGMA main.schema_version")[0]?.schema_version;
  const temp = sql.exec("PRAGMA temp.schema_version")[0]?.schema_version;
  return typeof main === "number" &&
    Number.isSafeInteger(main) &&
    typeof temp === "number" &&
    Number.isSafeInteger(temp)
    ? { main, temp }
    : undefined;
};

const readRevisions = (sql: Sql) => {
  const counters = sql.exec(`SELECT table_name, revision FROM temp.tasks_stored_rows
    WHERE typeof(revision) = 'integer' AND revision BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}`);
  const revisions = tables.flatMap((table) => {
    const revision = counters.find((row) => row.table_name === table)?.revision;
    return typeof revision === "number" ? [{ table, revision }] : [];
  });
  return revisions.length === tables.length ? revisions : undefined;
};

const install = (sql: Sql) => {
  sql.exec(
    "CREATE TEMP TABLE tasks_stored_rows (table_name TEXT PRIMARY KEY, revision INTEGER NOT NULL)",
  );
  for (const table of tables) {
    sql.exec("INSERT INTO temp.tasks_stored_rows VALUES (?, 0)", table);
    for (const action of actions) {
      sql.exec(`CREATE TEMP TRIGGER ${triggerName(table, action)} AFTER ${action} ON main.${table}
        BEGIN UPDATE tasks_stored_rows SET revision = revision + 1 WHERE table_name = '${table}'; END`);
    }
  }
};

const remove = (sql: Sql) => {
  for (const table of tables) {
    for (const action of actions) sql.exec(`DROP TRIGGER temp.${triggerName(table, action)}`);
  }
  sql.exec("DROP TABLE temp.tasks_stored_rows");
};

// Each fixture owns all writes to its file and makes a new reader on every connection.
export const makeStoredRows = (sql: Sql, isTransaction: () => boolean) => {
  const cache = new Map<Table, Snapshot>();
  let witness: ReturnType<typeof schemaVersions> | "bypassed";
  const read = (table: Table) => sql.exec(`SELECT * FROM "${table}"`);
  const latch = () => {
    witness = "bypassed";
    cache.clear();
  };
  const bypass = () => {
    latch();
    return tables.map(read);
  };

  const seed = (reset: boolean) => {
    // Read first so a missing main table fails through the original SELECT.
    const fresh = tables.map((table) => ({ table, rows: read(table) }));
    if (reset) remove(sql);
    install(sql);
    const versions = schemaVersions(sql);
    const revisions = readRevisions(sql);
    if (
      versions === undefined ||
      revisions === undefined ||
      revisions.some(({ revision }) => revision !== 0)
    ) {
      latch();
    } else {
      witness = versions;
      for (const { table, rows } of fresh) cache.set(table, { revision: 0, rows });
    }
    return fresh.map(({ rows }) => rows);
  };

  return () => {
    // Do not publish rows from a transaction that may roll back and reuse its counter values.
    if (isTransaction() || witness === "bypassed") return tables.map(read);
    if (witness === undefined) return seed(false);

    const versions = schemaVersions(sql);
    if (versions === undefined || versions.temp !== witness.temp) return bypass();
    const revisions = readRevisions(sql);
    if (revisions === undefined) return bypass();
    // A main-only schema change needs a fresh baseline and new trigger bindings, not a hit.
    if (versions.main !== witness.main) return seed(true);

    return revisions.map(({ table, revision }) => {
      const saved = cache.get(table);
      if (saved?.revision === revision) return saved.rows;
      const rows = read(table);
      cache.set(table, { revision, rows });
      return rows;
    });
  };
};
