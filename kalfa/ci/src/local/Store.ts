/** A repository's host database. The caller owns the connection. No transaction crosses an Effect suspension. */
import { CommitId } from "@kalfa/git/CommitId";
import type { Database } from "@kalfa/ledger/sqlite";
import { DateTime, Duration, Effect, Option, Predicate, Schedule, Schema } from "effect";

import { BuildId, JobName, type JobVerdict, type Report } from "../Build.ts";
import { HostCanceled, HostEnded, HostRunning, HostWaiting } from "../BuildHost.ts";
import { Evidence as Proof } from "../Builds.ts";
import { HostError } from "../Errors.ts";

const Request = Proof.fields.request;
export type Request = typeof Request.Type;
type Outcomes = Proof["outcomes"];
/** How a local job ends. */
type Status = Extract<Outcomes[JobName], { readonly _tag: "Exited" | "Signaled" }>;
const report = (jobs: Request["jobs"], outcomes: Outcomes): Report | undefined => {
  const entries: Array<[JobName, JobVerdict]> = [];
  for (const name of jobs) {
    const status = outcomes[name];
    if (!Object.hasOwn(outcomes, name) || !status || !Predicate.isTagged(status, "Exited"))
      return undefined;
    entries.push([name, status.code === 0 ? "passed" : "failed"]);
  }
  return Object.fromEntries(entries);
};

/** The proof a local host can write: its jobs run in order, by their exits, and one that waits is only asked for. */
export const Evidence = Proof.check(
  Schema.makeFilter(({ request, actual, outcomes, logs = {}, cancelAccount, state }) => {
    if (request.build !== state.build || (actual !== undefined && actual !== request.commit))
      return false;
    const count = Object.keys(outcomes).length;
    if (count > request.jobs.length || (count > 0 && !actual)) return false;
    for (const [i, name] of request.jobs.entries()) {
      const present = i < count;
      if (present && Predicate.isTagged(outcomes[name], "Concluded")) return false;
      if (Object.hasOwn(outcomes, name) !== present) return false;
      if (i < count - 1 && Predicate.isTagged(outcomes[name], "Signaled")) return false;
    }
    if (!Object.keys(logs).every((name) => Object.hasOwn(outcomes, name))) return false;
    if (Predicate.isTagged(state, "HostCanceled")) return state.account === cancelAccount;
    if (Predicate.isTagged(state, "HostRunning")) return true;
    // Only asked for: nothing of it can have happened.
    if (Predicate.isTagged(state, "HostWaiting"))
      return !actual && count === 0 && cancelAccount === undefined;
    if (!Predicate.isTagged(state, "HostEnded")) return false;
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

// SQLite's own numbers for a fault that passes: busy, locked, I/O, disk full, cannot open and protocol.
const PASSING = new Set([5, 6, 10, 13, 14, 15]);
const isSqliteError = Schema.is(Schema.Struct({ errcode: Schema.Int, errstr: Schema.String }));
// Busy: another connection holds the file.
const HELD = 5;
/** A fault that passes, with SQLite's words for it, or none. An extended number holds its plain one in the low byte. */
const passing = (thrown: unknown) => {
  if (!isSqliteError(thrown)) return undefined;
  const code = thrown.errcode & 0xff;
  return PASSING.has(code) ? { held: code === HELD, words: thrown.errstr } : undefined;
};
const attempt = <A>(body: () => A) => Effect.try({ try: body, catch: passing });
type Trouble = NonNullable<ReturnType<typeof passing>>;
type Attempt<A> = Effect.Effect<A, Trouble | undefined>;

/** Tries each read or write of one connection again while its fault passes, and says each new trouble once. */
const patient = (wait: Duration.Duration, line: (trouble: Trouble) => string) => {
  const said = new Set<string>();
  let waiting = 0;
  return <A>(once: Attempt<A>): Attempt<A> =>
    Effect.suspend(() => {
      let waits = false;
      return once.pipe(
        Effect.tapError((trouble) => {
          if (trouble === undefined) return Effect.void;
          if (!waits) waiting++;
          waits = true;
          const words = line(trouble);
          if (said.has(words)) return Effect.void;
          said.add(words);
          return Effect.logWarning(words);
        }),
        Effect.retry({
          while: (trouble) => trouble !== undefined,
          schedule: Schedule.spaced(wait),
        }),
        // While another still waits, the trouble is not over.
        Effect.tap(() =>
          Effect.sync(() => {
            if (waiting === Number(waits)) said.clear();
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (waits) waiting--;
          }),
        ),
      );
    });
};

/** A row of `changes` that tells of a started build, or that cannot say. Any other only asks for one. */
const TOLD =
  "CASE WHEN json_valid(evidence) THEN json_extract(evidence, '$.state._tag') IS NOT 'HostWaiting' ELSE 1 END";

const checked = (id: BuildId, raw: unknown) => {
  const data = decode(raw);
  if (data.request.build !== id) throw new HostError();
  return data;
};

/**
 * With `wait`, a read or write whose fault passes, as of a file another process holds, is tried again after that long for as long as it
 * fails. Without it, the first failure is the answer.
 */
export const open = Effect.fn("ci.local.open")(function* (
  database: Database,
  { wait }: { readonly wait?: Duration.Duration } = {},
) {
  const { run, transaction } = database;
  // SQLite names the file without reading it, so also while another holds it.
  const line = ({ held, words }: Trouble) =>
    held
      ? `The build host waits: another process holds its file ${String(run("PRAGMA database_list", [])[0]?.["file"])}. It goes on by itself once the file is free.`
      : `The build host hit an error and will try again: ${words}.`;
  const again = wait ? patient(wait, line) : <A>(once: Attempt<A>) => once;
  const settle = <A>(once: Attempt<A>) =>
    again(once).pipe(
      Effect.catch(() => failure("StorageFailed")),
      Effect.withSpan("ci.local.store"),
    );
  const sql = <A>(body: () => A) => settle(attempt(body));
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
    // A build that is only asked for has a row in `changes` alone.
    if (Predicate.isTagged(data.state, "HostWaiting")) throw new HostError();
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
      `SELECT evidence, claimed, canceling, EXISTS(SELECT 1 FROM changes WHERE id=? AND ${TOLD}) AS history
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
  const tell = (data: Proof) =>
    run("INSERT INTO changes(id,evidence) VALUES(?,?)", [data.request.build, encode(data)]);
  const save = (data: Proof, now: DateTime.Utc, notify: boolean) => {
    const raw = encode(data);
    const id = data.request.build;
    run(
      "INSERT INTO builds(id,evidence,changed) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET evidence=excluded.evidence,changed=excluded.changed",
      [id, raw, DateTime.toEpochMillis(now)],
    );
    if (notify) tell(data);
  };
  // Each try takes its own time, so a late write is not listed as an old one.
  const write = <A>(body: (now: DateTime.Utc) => A) =>
    settle(Effect.flatMap(DateTime.now, (now) => attempt(() => transaction(() => body(now)))));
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
  const cancelNow = (data: Proof, at: DateTime.Utc) => {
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
          `SELECT DISTINCT id FROM (SELECT id, evidence FROM builds UNION ALL SELECT id, evidence FROM changes WHERE ${TOLD})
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
    /** Writes the ask down once, and answers the position of the build's first row, which is its place. */
    ask: (input: Request) =>
      write((at) => {
        const request = parseRequest(input);
        const { build } = request;
        const [known] = run(
          "SELECT position,evidence FROM changes WHERE id=? ORDER BY position LIMIT 1",
          [build],
        );
        if (known) {
          if (!same(checked(build, known["evidence"]).request, request)) throw new HostError();
          return position(known["position"]);
        }
        tell({ request, outcomes: {}, state: new HostWaiting({ build, at }) });
        return position(run("SELECT max(position) AS last FROM changes", [])[0]?.["last"]);
      }),
    start: (input: Request) =>
      write((at) => {
        const request = parseRequest(input);
        const { build } = request;
        const known = find(build);
        if (known) {
          if (!same(known.data.request, request)) throw new HostError();
          return;
        }
        const [asked] = run("SELECT evidence FROM changes WHERE id=?", [build]);
        if (asked && !same(checked(build, asked["evidence"]).request, request))
          throw new HostError();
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
      status: Status,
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
        return !jobs && Predicate.isTagged(status, "Exited");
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
