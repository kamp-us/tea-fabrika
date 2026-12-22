/** A repository's host database. The caller owns the connection. No transaction crosses an Effect suspension. */
import { CommitId } from "@kalfa/git/CommitId";
import type { Database } from "@kalfa/ledger/sqlite";
import { DateTime, Effect, Option, Predicate, Schema } from "effect";

import { BuildId, JobName, type JobVerdict, type Report } from "../Build.ts";
import { HostCanceled, HostEnded, HostRunning } from "../BuildHost.ts";
import { HostError } from "../Errors.ts";

const Request = Schema.Struct({
  build: BuildId,
  commit: CommitId,
  jobs: Schema.NonEmptyArray(JobName).check(Schema.isUnique()),
});
export type Request = typeof Request.Type;
const Status = Schema.TaggedUnion({
  Exited: { code: Schema.Int },
  Signaled: { signal: Schema.NonEmptyString },
});
const Outcomes = Schema.Record(JobName, Status);
const report = (jobs: Request["jobs"], outcomes: typeof Outcomes.Type): Report | undefined => {
  const entries: Array<[JobName, JobVerdict]> = [];
  for (const name of jobs) {
    const status = outcomes[name];
    if (!Object.hasOwn(outcomes, name) || !status || Status.guards.Signaled(status))
      return undefined;
    entries.push([name, status.code === 0 ? "passed" : "failed"]);
  }
  return Object.fromEntries(entries);
};

/** The submitted request and what this host can prove about its execution. */
export const Evidence = Schema.Struct({
  request: Request,
  actual: Schema.optionalKey(CommitId),
  outcomes: Outcomes,
  /** The end of what each finished job printed. A job whose output could not be read has none. */
  logs: Schema.optionalKey(Schema.Record(JobName, Schema.String)),
  /** The account that first asked to cancel. It proves nothing until the state is `HostCanceled`. */
  cancelAccount: Schema.optionalKey(Schema.NonEmptyString),
  state: Schema.Union([HostRunning, HostEnded, HostCanceled]),
}).check(
  Schema.makeFilter(({ request, actual, outcomes, logs = {}, cancelAccount, state }) => {
    if (request.build !== state.build || (actual !== undefined && actual !== request.commit))
      return false;
    const count = Object.keys(outcomes).length;
    if (count > request.jobs.length || (count > 0 && !actual)) return false;
    for (const [i, name] of request.jobs.entries()) {
      const present = i < count;
      if (Object.hasOwn(outcomes, name) !== present) return false;
      if (i < count - 1 && Predicate.isTagged(outcomes[name], "Signaled")) return false;
    }
    if (!Object.keys(logs).every((name) => Object.hasOwn(outcomes, name))) return false;
    if (Predicate.isTagged(state, "HostCanceled")) return state.account === cancelAccount;
    if (!Predicate.isTagged(state, "HostEnded")) return true;
    const expected = report(request.jobs, outcomes);
    return (
      expected !== undefined &&
      Object.keys(state.jobs).length === request.jobs.length &&
      request.jobs.every(
        (name) => Object.hasOwn(state.jobs, name) && state.jobs[name] === expected[name],
      )
    );
  }),
);
type Evidence = typeof Evidence.Type;
const json = Schema.fromJsonString(Schema.toCodecJson(Evidence));
const encode = Schema.encodeSync(json);
const decode = Schema.decodeUnknownSync(json, { onExcessProperty: "error" });
const readId = Schema.decodeUnknownSync(BuildId);
const position = Schema.decodeUnknownSync(Schema.Int);
const flag = Schema.decodeUnknownSync(Schema.Literals([0, 1]));
const parseRequest = Schema.decodeUnknownSync(Request);
const same = Schema.toEquivalence(Request);

/** Each job the host can run, with its program and arguments. */
export const Commands = Schema.Record(JobName, Schema.NonEmptyArray(Schema.NonEmptyString));
const commandsJson = Schema.fromJsonString(Commands);
const encodeCommands = Schema.encodeSync(commandsJson);
const decodeCommands = Schema.decodeUnknownSync(commandsJson, { onExcessProperty: "error" });

export const failure = (reason: string) =>
  Effect.andThen(Effect.annotateCurrentSpan("error.type", reason), Effect.fail(new HostError()));

const sql = <A>(body: () => A) =>
  Effect.try({ try: body, catch: () => "StorageFailed" }).pipe(
    Effect.catch(failure),
    Effect.withSpan("ci.local.store"),
  );

const checked = (id: BuildId, raw: unknown) => {
  const data = decode(raw);
  if (data.request.build !== id) throw new HostError();
  return data;
};

export const open = Effect.fn("ci.local.open")(function* (database: Database) {
  const { run, transaction } = database;
  yield* sql(() =>
    transaction(() => {
      // One row. A file from before the host saved its commands gains the table here.
      const addHost = () =>
        run(
          "CREATE TABLE IF NOT EXISTS host(id INTEGER PRIMARY KEY CHECK(id=1), commands TEXT NOT NULL) STRICT",
          [],
        );
      // SQLite increments schema_version on every schema change, even a DROP.
      // Only an untouched file can be initialized as an empty host database.
      if (run("PRAGMA schema_version", [])[0]?.["schema_version"] !== 0) {
        const tables = run(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('builds','changes')",
          [],
        );
        if (tables.length !== 2) throw new HostError();
        addHost();
        return;
      }
      run(
        "CREATE TABLE builds(id TEXT PRIMARY KEY, evidence TEXT NOT NULL, changed INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, canceling INTEGER NOT NULL DEFAULT 0) STRICT",
        [],
      );
      run(
        "CREATE TABLE changes(position INTEGER PRIMARY KEY, id TEXT NOT NULL, evidence TEXT NOT NULL) STRICT",
        [],
      );
      run("CREATE INDEX changes_by_build ON changes(id)", []);
      addHost();
    }),
  );

  const current = (id: BuildId, row: Readonly<Record<string, unknown>>) => {
    const data = checked(id, row["evidence"]);
    const claimed = flag(row["claimed"]) === 1;
    const canceling = flag(row["canceling"]) === 1;
    if (
      !claimed &&
      (data.actual !== undefined || canceling || !Predicate.isTagged(data.state, "HostRunning"))
    )
      throw new HostError();
    return { data, claimed, canceling };
  };
  const find = (id: BuildId) => {
    // Check both records in one snapshot so a concurrent start cannot look orphaned.
    const row = run(
      `SELECT evidence, claimed, canceling, EXISTS(SELECT 1 FROM changes WHERE id=?) AS history
       FROM (SELECT ? AS id) LEFT JOIN builds USING(id)`,
      [id, id],
    )[0];
    if (!row) throw new HostError();
    if (row["history"] === 0) {
      if (row["evidence"] !== null) throw new HostError();
      return undefined;
    }
    return current(id, row);
  };
  const save = (data: Evidence, now: DateTime.Utc, notify: boolean) => {
    const raw = encode(data);
    const id = data.request.build;
    run(
      "INSERT INTO builds(id,evidence,changed) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET evidence=excluded.evidence,changed=excluded.changed",
      [id, raw, DateTime.toEpochMillis(now)],
    );
    if (notify) run("INSERT INTO changes(id,evidence) VALUES(?,?)", [id, raw]);
  };
  const write = <A>(body: (now: DateTime.Utc) => A) =>
    Effect.flatMap(DateTime.now, (now) => sql(() => transaction(() => body(now))));
  const active = (request: Request) => {
    const row = find(request.build);
    if (
      !row?.claimed ||
      !same(row.data.request, request) ||
      !Predicate.isTagged(row.data.state, "HostRunning")
    )
      throw new HostError();
    return row;
  };
  const cancelNow = (data: Evidence, at: DateTime.Utc) => {
    const { request, cancelAccount: account } = data;
    const state = new HostCanceled({ build: request.build, at, ...(account ? { account } : {}) });
    save({ ...data, state }, at, true);
  };
  return {
    read: (id: BuildId) => sql(() => Option.fromUndefinedOr(find(id)?.data)),
    // A build's row and its history each say which commit it is of. One that cannot say may be of any.
    ofCommit: (commit: CommitId) =>
      sql(() =>
        run(
          `SELECT DISTINCT id FROM (SELECT id, evidence FROM builds UNION ALL SELECT id, evidence FROM changes)
           WHERE CASE
             WHEN NOT json_valid(evidence) THEN 1
             WHEN json_extract(evidence, '$.request.build') IS NOT id THEN 1
             WHEN json_type(evidence, '$.request.commit') IS NOT 'text' THEN 1
             ELSE json_extract(evidence, '$.request.commit') = ? OR json_extract(evidence, '$.actual') IS ?
           END
           ORDER BY id`,
          [commit, commit],
        ).map((row) => readId(row["id"])),
      ),
    start: (input: Request) =>
      write((at) => {
        const request = parseRequest(input);
        const { build } = request;
        const known = find(build);
        if (known) {
          if (!same(known.data.request, request)) throw new HostError();
          return;
        }
        save({ request, outcomes: {}, state: new HostRunning({ build, at }) }, at, true);
      }),
    // The first ask stands whole: a later one neither replaces its account nor fills in a missing one.
    cancel: (id: BuildId, account?: string) =>
      write((at) => {
        const row = find(id);
        if (!row || row.canceling || !Predicate.isTagged(row.data.state, "HostRunning")) return;
        const data = account ? { ...row.data, cancelAccount: account } : row.data;
        if (row.claimed) {
          save(data, at, false);
          run("UPDATE builds SET canceling=1 WHERE id=?", [id]);
        } else {
          run("UPDATE builds SET claimed=1 WHERE id=?", [id]);
          cancelNow(data, at);
        }
      }),
    canceling: (request: Request) => sql(() => active(request).canceling),
    beforeJob: (request: Request) =>
      write((at) => {
        const row = active(request);
        if (row.canceling) cancelNow(row.data, at);
        return !row.canceling;
      }),
    pending: sql(() =>
      run("SELECT id FROM builds WHERE claimed=0 ORDER BY rowid", []).map((row) => row["id"]),
    ),
    claim: (id: BuildId) =>
      write(() => {
        const row = find(id);
        if (!row || row.claimed || !Predicate.isTagged(row.data.state, "HostRunning"))
          return undefined;
        run("UPDATE builds SET claimed=1 WHERE id=?", [id]);
        return row.data.request;
      }),
    verified: (request: Request, actual: CommitId) =>
      write((at) => {
        const { data } = active(request);
        if (actual !== request.commit) throw new HostError();
        save({ ...data, actual }, at, false);
      }),
    record: (
      request: Request,
      job: JobName,
      status: typeof Status.Type,
      { log, stopped = false }: { readonly log?: string; readonly stopped?: boolean } = {},
    ) =>
      write((at) => {
        const row = active(request);
        const { canceling } = row;
        const data =
          log === undefined ? row.data : { ...row.data, logs: { ...row.data.logs, [job]: log } };
        if (
          data.actual !== request.commit ||
          request.jobs[Object.keys(data.outcomes).length] !== job
        )
          throw new HostError();
        const outcomes = { ...data.outcomes, [job]: status };
        if (stopped && canceling) {
          cancelNow({ ...data, outcomes }, at);
          return false;
        }
        const jobs = report(request.jobs, outcomes);
        const state = jobs ? new HostEnded({ build: request.build, at, jobs }) : data.state;
        save({ ...data, outcomes, state }, at, jobs !== undefined);
        return !jobs && Status.guards.Exited(status);
      }),
    list: (since: DateTime.Utc) =>
      sql(() =>
        run("SELECT id,evidence,claimed,canceling FROM builds WHERE changed>=? ORDER BY rowid", [
          DateTime.toEpochMillis(since),
        ]).map((row) => current(readId(row["id"]), row).data.state),
      ),
    latest: sql(() =>
      position(run("SELECT coalesce(max(position),0) AS last FROM changes", [])[0]?.["last"]),
    ),
    after: (cursor: number) =>
      sql(() =>
        run("SELECT position,id,evidence FROM changes WHERE position>? ORDER BY position", [
          cursor,
        ]).map((row) => {
          const { request, state } = checked(readId(row["id"]), row["evidence"]);
          return { position: position(row["position"]), request, state };
        }),
      ),
    saveCommands: (commands: typeof Commands.Type) =>
      sql(() =>
        transaction(() =>
          run("INSERT OR REPLACE INTO host VALUES(1,?)", [encodeCommands(commands)]),
        ),
      ),
    commands: sql(() =>
      Option.map(Option.fromUndefinedOr(run("SELECT commands FROM host", [])[0]), (row) =>
        decodeCommands(row["commands"]),
      ),
    ),
  };
});
export type Store = Effect.Success<ReturnType<typeof open>>;
