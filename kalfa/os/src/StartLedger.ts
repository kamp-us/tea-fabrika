import { read } from "@kalfa/fabsh";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { Answers, latestActivation, startup } from "./Defaults.ts";
import { Launch } from "./ScriptRunner.ts";
import {
  ChangeResult,
  Choice,
  Decision,
  fail,
  Start,
  StartupFailed,
  type StartupHost,
} from "./Start.ts";
import { File, Line } from "./StartFile.ts";
import { rows, strict } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

export { Answers, latestActivation };
/** Where a project's start history is, which is all its book needs. */
type Host = Pick<StartupHost["Service"], "root"> & {
  readonly computer: Pick<StartupHost["Service"]["computer"], "project" | "place">;
};
type Name = typeof Process.Name.Type;
export const Report = Schema.Struct({
  ...Line.fields,
  status: Schema.Literals([
    "started",
    "running",
    "changed",
    "removed",
    "waiting",
    "stopped",
    "refused",
    "pending",
  ]),
  name: Schema.optionalKey(Process.Name),
  actual: Schema.optionalKey(Start),
  reason: Schema.optionalKey(Schema.String),
});
export type Report = typeof Report.Type;
const Use = Schema.Struct({ request: EntryId, names: Schema.Array(Process.Name) });
const Record = Schema.TaggedUnion({
  changed: { answer: ChangeResult },
  /** A start file the project accepted, and what its programs answer with it. */
  activated: { file: File, answers: Schema.optionalKey(Answers) },
  requested: { choice: Choice },
  confirmed: { start: Start },
  refused: { request: EntryId },
  reported: { request: EntryId, reports: Schema.Array(Report) },
  asked: Use.fields,
  accepted: { request: EntryId, decision: Decision },
});
const Body = Schema.Struct({
  project: ProjectId,
  root: Process.Id,
  place: Process.Place,
  record: Record,
});
const decode = Schema.decodeUnknownResult(Body, strict);
const encode = Schema.encodeSync(Schema.toCodecJson(Body));
const encodeReport = Schema.encodeSync(Schema.toCodecJson(Report));
const key = (tag: string, id: EntryId) => child(EntryName.make(tag), id);
export const refusalOf = (answer: typeof ChangeResult.cases.refused.Type) => {
  const { registration, name: process, id, to: version, reason } = answer;
  return { _tag: "code.refused", registration, version, process, id, path: [], reason };
};
const keyOf = (r: typeof Record.Type) =>
  key(
    r._tag,
    Record.match(r, {
      changed: (r) => r.answer.request,
      activated: (r) => r.file.request,
      requested: (r) => r.choice.request,
      confirmed: (r) => r.start.request,
      refused: (r) => r.request,
      reported: (r) => r.request,
      asked: (r) => r.request,
      accepted: (r) => r.request,
    }),
  );
export const history = fail("history");
const unwrap = <A, E>(value: Result.Result<A, E>) => {
  if (Result.isFailure(value)) throw history(value.failure);
  return value.success;
};
const append = (tx: Transaction, host: Host, record: typeof Record.Type) => {
  const { project, place } = host.computer;
  return unwrap(
    tx.append(startup, keyOf(record), {
      type: record._tag,
      body: encode({ project, place, root: host.root, record }),
    }),
  );
};
export const transaction = <A>(ledger: Ledger["Service"], f: (tx: Transaction) => A) =>
  ledger
    .transaction((tx) => ({ result: f(tx) }))
    .pipe(
      Effect.map((r) => r.result),
      Effect.mapError(fail("unavailable")),
      Effect.catchDefect((cause) =>
        Effect.fail(Schema.is(StartupFailed)(cause) ? cause : fail("unavailable")(cause)),
      ),
    );

export const registration = (tx: Transaction, name: Name, known?: typeof Process.Id.Type) => {
  const stream = ProcessLedger.streamOf(name);
  const facts = unwrap(rows(tx, stream));
  const read = unwrap(ProcessLedger.registration(tx, name, known));
  return { ...read, facts };
};
const call = (host: Host, c: Choice) =>
  JSON.stringify([
    JSON.stringify(["root", host.root]),
    JSON.stringify([c.program, c.version, c.request]),
  ]);
/** A script's launch as its registration saves it. */
const launched = Schema.encodeSync(Schema.toCodecJson(Launch));
/** Bind the saved decision to this exact registration, including its first ready life after release. */
export function evidence(tx: Transaction, host: Host, c: Choice, position: number) {
  const request = call(host, c);
  const { answers, holder, facts } = registration(tx, c.name);
  const answer = answers.get(request);
  if (answer?._tag === "not_started") return "refused";
  if (answer && (answer._tag !== "started" || !answer.id)) throw history();
  const id = answer?.id ?? (holder?.request === request ? holder.id : undefined);
  if (!id) {
    if (holder) throw history();
    return;
  }
  const original = registration(tx, c.name, id).original;
  const row = facts.find((e) => e.id === "starting:" + id);
  if (
    !original ||
    !row ||
    row.position <= position ||
    original.request !== request ||
    original.parent?.id !== host.root ||
    original.parent.process !== "root" ||
    original.role !== "root" ||
    original.program !== c.program ||
    original.room !== c.room ||
    original.version !== c.version ||
    original.place !== host.computer.place ||
    !Equal.equals(original.args, c.launch ? launched(c.launch) : c.args)
  )
    throw history();
  if (!answer) return "starting";
  const ready = facts.find((e) => e.id === "started:" + answer.pid);
  if (!ready || ready.type !== "started" || ready.position <= row.position) throw history();
  const fact = unwrap(Schema.decodeUnknownResult(ProcessLedger.Started, strict)(ready.body));
  if (fact.id !== id || fact.pid !== answer.pid) throw history();
  return { start: { ...c, id, pid: answer.pid, at: ready.arrivedAt }, position: ready.position };
}

/** Whether a person stopped or killed this exact start before it was ready. */
export function endedByPerson(tx: Transaction, host: Host, c: Choice) {
  const { starts, facts } = registration(tx, c.name);
  const request = call(host, c);
  const start = starts.find((s) => s.start.request === request)?.start;
  return !!start && facts.some((row) => row.id === "stopping:" + start.id);
}

const runnerBuild = Schema.decodeUnknownSync(
  Schema.Struct({ registration: Schema.Literal("/bin/runner"), version: ProgramVersion }),
  strict,
);
export function book(tx: Transaction, host: Host) {
  const { project, place } = host.computer;
  const changes = new Map<EntryId, ChangeResult>();
  const files = new Map<EntryId, File>();
  const accepted = new Map<EntryId, Answers | undefined>();
  const pending = new Map<Name, { choice: Choice; position: number }>();
  const actual = new Map<Name, Start>();
  const starts = new Map<EntryId, Start>();
  const declined = new Map<EntryId, Choice>();
  const reports = new Map<EntryId, readonly Report[]>();
  const uses = new Map<EntryId, readonly Name[]>();
  const decisions = new Map<EntryId, Decision>();
  let active: File | undefined;
  for (const entry of unwrap(rows(tx, startup))) {
    const body = unwrap(decode(entry.body));
    const r = body.record;
    if (
      entry.type !== r._tag ||
      entry.id !== keyOf(r) ||
      body.project !== project ||
      body.root !== host.root ||
      body.place !== place ||
      !Equal.equals(entry.metadata, {
        ...(entry.metadata.build === undefined ? {} : { build: runnerBuild(entry.metadata.build) }),
        writer: { _tag: "runner" },
        identity: { _tag: "project", project, program: "root" },
      })
    )
      throw history();
    Record.match(r, {
      changed: ({ answer }) => {
        const { request, name, id, registration: program, from, to } = answer;
        if (changes.has(request)) throw history();
        changes.set(request, answer);
        if (ChangeResult.guards.refused(answer)) {
          const row = Option.getOrUndefined(tx.get("os/code", key("refused", request)));
          if (
            !row ||
            row.type !== "code.refused" ||
            row.position + 1 !== entry.position ||
            !Equal.equals(row.metadata, entry.metadata) ||
            !Equal.equals(row.body, refusalOf(answer))
          )
            throw history();
          return;
        }
        const prior = actual.get(name);
        const registered = registration(tx, name, id);
        const selected = registered.selections.get(request);
        if (
          !prior ||
          prior.id !== id ||
          prior.program !== program ||
          program.startsWith("/bin/") ||
          prior.version !== from ||
          prior.launch ||
          !selected ||
          selected.position + 1 !== entry.position
        )
          throw history();
        const row = registered.facts[selected.revision - 1];
        const journal = "journal/" + registered.original?.journal;
        const revision = (stream: string) =>
          unwrap(rows(tx, stream)).findLast((e) => e.position < selected.position)?.revision ?? 0;
        if (
          !row ||
          row.id !== key("selected", request) ||
          !Equal.equals(row.metadata, entry.metadata) ||
          !Equal.equals(selected.fact, {
            _tag: "selected",
            waits: selected.fact.waits,
            process: name,
            id,
            change: request,
            program,
            from,
            version: to,
            journalRevision: revision(journal),
            inboxRevision: revision("inbox/" + name),
          })
        )
          throw history();
        const current = { ...prior, version: to };
        actual.set(name, current);
        starts.set(prior.request, current);
      },
      activated: ({ file, answers }) => {
        if (files.has(file.request)) throw history();
        accepted.set(file.request, answers);
        files.set(file.request, file);
        active = file;
      },
      requested: ({ choice: c }) => {
        if (
          !active ||
          c.activation !== active.request ||
          c.deploy !== active.deploy ||
          active.source.split(/\r?\n/u)[c.number - 1] !== c.line ||
          pending.has(c.name) ||
          starts.has(c.request) ||
          declined.has(c.request)
        )
          throw history();
        pending.set(c.name, { choice: c, position: entry.position });
      },
      confirmed: ({ start }) => {
        const claim = pending.get(start.name);
        if (!claim) throw history();
        const proof = evidence(tx, host, claim.choice, claim.position);
        if (
          typeof proof !== "object" ||
          proof.position >= entry.position ||
          !Equal.equals(start, proof.start)
        )
          throw history();
        pending.delete(start.name);
        actual.set(start.name, start);
        starts.set(start.request, start);
      },
      refused: ({ request }) => {
        const claim = Array.from(pending.values()).find((p) => p.choice.request === request);
        if (!claim || evidence(tx, host, claim.choice, claim.position) !== "refused")
          throw history();
        pending.delete(claim.choice.name);
        declined.set(request, claim.choice);
      },
      reported: (r) => {
        if (!files.has(r.request) || reports.has(r.request)) throw history();
        for (const [index, report] of r.reports.entries()) {
          if (report.actual && !Equal.equals(starts.get(report.actual.request), report.actual))
            throw history();
          for (const destination of ["deploy", "etc"]) {
            const kept = Option.getOrUndefined(
              tx.get(startup + "/" + destination, key("line" + index, r.request)),
            );
            if (!kept || kept.type !== "report" || !Equal.equals(kept.body, encodeReport(report)))
              throw history();
          }
        }
        reports.set(r.request, r.reports);
      },
      asked: (r) => {
        if (uses.has(r.request)) throw history();
        uses.set(r.request, r.names);
      },
      accepted: (r) => {
        const names = uses.get(r.request);
        const d = r.decision;
        if (
          !names ||
          decisions.has(r.request) ||
          ("starts" in d &&
            (!Equal.equals(
              names,
              d.starts.map((s) => s.name),
            ) ||
              d.starts.some((s) => !Equal.equals(actual.get(s.name), s))))
        )
          throw history();
        decisions.set(r.request, d);
      },
    });
  }
  for (const name of actual.keys()) {
    for (const { fact } of registration(tx, name).selections.values()) {
      const answer = changes.get(EntryId.make(fact.change));
      if (
        !answer ||
        !ChangeResult.guards.selected(answer) ||
        answer.id !== fact.id ||
        answer.name !== name
      )
        throw history();
    }
  }
  return {
    changes,
    active,
    files,
    /** The answers accepted with each file, by its request. */
    accepted,
    actual,
    /** Every start by its request, with the last version it ran. */
    starts,
    pending,
    declined,
    reports,
    uses,
    decisions,
    write: (record: typeof Record.Type) => append(tx, host, record),
    publish: (request: EntryId, reports: readonly Report[]) => {
      for (const [index, report] of reports.entries()) {
        const body = encodeReport(report);
        for (const destination of ["deploy", "etc"])
          unwrap(
            tx.append(startup + "/" + destination, key("line" + index, request), {
              type: "report",
              body,
            }),
          );
      }
      append(tx, host, { _tag: "reported", request, reports });
      return reports;
    },
  };
}

/**
 * The programs that the project's processes hold, as the start history tells them, each by its registration. `names` has the last one the
 * project started under each name, which keeps the name whatever the start file says now. `jobs` has every running job of a script, with
 * the programs that it took for its roles. A `with` may have chosen them, so they say nothing about any other job.
 */
export function heldPrograms(tx: Transaction) {
  const names = new Map<string, string>();
  const jobs: { readonly script: string; readonly roles: ReadonlyMap<string, string> }[] = [];
  for (const { body } of unwrap(rows(tx, startup))) {
    const { record } = unwrap(decode(body));
    if (!Record.guards.confirmed(record)) continue;
    const { name, id, program, bindings, launch } = record.start;
    names.set(name, program);
    const { holder, life } = registration(tx, name, id);
    // Only a script's job has a saved launch.
    if (!launch || holder?.id !== id || life.closing) continue;
    // A provider was started before the job that it is bound to.
    const roles = bindings.flatMap(({ role, name }) => {
      const provider = names.get(name);
      return provider ? [[role, provider] as const] : [];
    });
    jobs.push({ script: program, roles: new Map(roles) });
  }
  return { names, jobs };
}

/**
 * Whether a script may count on the project for this name, from the start history alone: the start file read last has a
 * `summon` line for it, and no other process holds the name. A process that is down still counts, since a run waits for it.
 */
export function summoned(
  tx: Transaction,
  host: Host,
  name: Name,
): "ready" | "no-line" | "name-taken" {
  const { active, actual, pending } = book(tx, host);
  const handle = { path: "/etc/start.fab", revision: active?.deploy ?? "" };
  const line = active?.source.split(/\r?\n/u).some((text) => {
    const { nodes, faults } = read(text, "exec", handle);
    const node = nodes[0];
    return !faults.length && node?._tag === "summon" && node.start.alias?.text === name;
  });
  if (!line) return "no-line";
  const { holder } = registration(tx, name);
  if (!holder || holder.id === actual.get(name)?.id) return "ready";
  // A line's process holds its name from its claim on, before its start is confirmed.
  const claim = pending.get(name);
  const proof = claim && evidence(tx, host, claim.choice, claim.position);
  if (!proof || proof === "refused") return "name-taken";
  return proof === "starting" || proof.start.id === holder.id ? "ready" : "name-taken";
}
