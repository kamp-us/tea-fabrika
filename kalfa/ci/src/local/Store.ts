/** A repository's host database. The caller owns the connection. No transaction crosses an Effect suspension. */
import { CommitId } from "@kalfa/git/CommitId";
import type { Database } from "@kalfa/ledger/sqlite";
import { DateTime, Effect, Option, Predicate, Schema } from "effect";

import { BuildId, JobName, type JobVerdict, type Report } from "../Build.ts";
import { HostBuild, HostCanceled, HostEnded, HostRunning } from "../BuildHost.ts";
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
  state: HostBuild,
}).check(
  Schema.makeFilter(({ request, actual, outcomes, state }) => {
    if (request.build !== state.build || (actual !== undefined && actual !== request.commit))
      return false;
    const count = Object.keys(outcomes).length;
    if (count > request.jobs.length || (count > 0 && !actual)) return false;
    for (const [i, name] of request.jobs.entries()) {
      const present = i < count;
      if (Object.hasOwn(outcomes, name) !== present) return false;
      if (i < count - 1 && Predicate.isTagged(outcomes[name], "Signaled")) return false;
    }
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
const parseRequest = Schema.decodeUnknownSync(Request);
const same = Schema.toEquivalence(Request);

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
      run(
        "CREATE TABLE IF NOT EXISTS builds(id TEXT PRIMARY KEY, evidence TEXT NOT NULL, changed INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, canceling INTEGER NOT NULL DEFAULT 0) STRICT",
        [],
      );
      run(
        "CREATE TABLE IF NOT EXISTS changes(position INTEGER PRIMARY KEY, id TEXT NOT NULL, evidence TEXT NOT NULL) STRICT",
        [],
      );
    }),
  );

  const find = (id: BuildId) => {
    const row = run("SELECT evidence,claimed,canceling FROM builds WHERE id=?", [id])[0];
    return (
      row && {
        data: checked(id, row["evidence"]),
        claimed: row["claimed"] === 1,
        canceling: row["canceling"] === 1,
      }
    );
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
  const cancelNow = (data: Evidence, at: DateTime.Utc) =>
    save({ ...data, state: new HostCanceled({ build: data.request.build, at }) }, at, true);
  return {
    read: (id: BuildId) => sql(() => Option.fromUndefinedOr(find(id)?.data)),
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
    cancel: (id: BuildId) =>
      write((at) => {
        const row = find(id);
        if (!row || !Predicate.isTagged(row.data.state, "HostRunning")) return;
        if (row.claimed) run("UPDATE builds SET canceling=1 WHERE id=?", [id]);
        else {
          run("UPDATE builds SET claimed=1 WHERE id=?", [id]);
          cancelNow(row.data, at);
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
      run("SELECT id FROM builds WHERE claimed=0 ORDER BY rowid", []).map((row) =>
        readId(row["id"]),
      ),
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
    record: (request: Request, job: JobName, status: typeof Status.Type) =>
      write((at) => {
        const { data, canceling } = active(request);
        if (
          data.actual !== request.commit ||
          request.jobs[Object.keys(data.outcomes).length] !== job
        )
          throw new HostError();
        const outcomes = { ...data.outcomes, [job]: status };
        if (canceling) {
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
        run("SELECT id,evidence FROM builds WHERE changed>=? ORDER BY rowid", [
          DateTime.toEpochMillis(since),
        ]).map((row) => checked(readId(row["id"]), row["evidence"]).state),
      ),
    latest: sql(() =>
      position(run("SELECT coalesce(max(position),0) AS last FROM changes", [])[0]?.["last"]),
    ),
    after: (cursor: number) =>
      sql(() =>
        run("SELECT position,id,evidence FROM changes WHERE position>? ORDER BY position", [
          cursor,
        ]).map((row) => ({
          position: position(row["position"]),
          state: checked(readId(row["id"]), row["evidence"]).state,
        })),
      ),
  };
});
export type Store = Effect.Success<ReturnType<typeof open>>;
