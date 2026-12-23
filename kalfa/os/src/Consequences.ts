import { type Entry, type Prefix, Revision, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema } from "effect";

import { readersOf, permits } from "./Access.ts";
import { type Host } from "./ControlAdmission.ts";
import { queueFacts } from "./DeliveryFacts.ts";
import { Choice, type JobClaim, Outside, ConfirmationPolicy, member, descendants } from "./Job.ts";
import { kept } from "./Kept.ts";
import { publicName, roomName, stepName, Rules } from "./Pause.ts";
import { access, proof } from "./Read.ts";
import { roomStarter } from "./RoomFlow.ts";
import { evidence, isWakeUp, stamp } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";
type Id = typeof Process.Id.Type;
type Reads = Pick<Transaction, "read" | "head" | "get">;
type Member = Choice["target"];
const registration = (tx: Reads, name: Member["name"], id?: Id) =>
  Result.getOrThrow(ProcessLedger.registration(tx, name, id));
const handoff = Schema.decodeUnknownSync(
  Schema.Struct({ job: Schema.Struct({ id: Process.Id }), tool: Schema.String }),
);
/** What these tools do stays in the runner and ends with the job, or shows as a step of its own. The last is a script's clock. */
const inside = new Set([
  "program.startTimer",
  "program.startChild",
  "program.terminateChild",
  "program.whereis",
  "program.monitor",
  "program.demonitor",
  "binding-clock",
]);
const named = Schema.Struct({ id: Schema.String });
const Work = Schema.Struct({
  record: Schema.Struct({
    _tag: Schema.Literal("message"),
    msg: Schema.Union([
      Schema.Struct({ _tag: Schema.Literal("fired") }),
      Schema.Struct({ _tag: Schema.String, cmd: named }),
      Schema.Struct({ _tag: Schema.String, ...named.fields }),
      Schema.Struct({ _tag: Schema.String }),
    ]),
  }),
});
/**
 * Whether a journal entry says that a job worked on something new. A job's own timer, its host's wake-ups, and the step that either starts only
 * look again. When such a step starts a child, sends a message or uses a tool with an outside effect, that is compared by itself.
 */
function worked({ body }: Pick<Entry, "body">, wakeUps: ReadonlySet<string>) {
  if (!Schema.is(Work)(body)) return false;
  const { msg } = body.record;
  if (msg._tag === "fired") return false;
  const id = "cmd" in msg ? msg.cmd.id : "id" in msg ? msg.id : undefined;
  return id === undefined || (!id.startsWith("timer:") && !wakeUps.has(id));
}
const outside = Schema.decodeUnknownSync(Schema.Array(Outside), strict);
/** The project's own stamp on a root job: only the start file starts one. */
const startedByFile = (start: ProcessLedger.Starting, identity: unknown, project: string) =>
  start.role === "root" && Equal.equals(identity, { _tag: "project", project, program: "root" });

/** The person behind a job's start. The project's own start file has nobody behind it. */
export function starterOf(
  tx: Reads,
  { project, computer }: Pick<Host, "project" | "computer">,
  to: { readonly name: Member["name"]; readonly room: string },
) {
  const { holder, claimed, starts, effective } = registration(tx, to.name);
  const row = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(to.name))).find(
    (r) => r.position === claimed,
  );
  // A switch chose another version since. The row keeps the first one.
  const first = starts.find((start) => start.position === claimed)?.start;
  if (!row || !first || !Equal.equals(row.body, first) || !Equal.equals(effective(first), holder))
    throw new Error("missing start");
  const { id, parent } = first;
  const name = roomName(to.room);
  if (parent?.process === name)
    return Result.getOrThrow(
      roomStarter(tx, { name, id: parent.id!, room: to.room, computer }, { name: to.name, id }),
    );
  return startedByFile(first, row.metadata.identity, project)
    ? undefined
    : Option.getOrThrow(stamp(row.metadata.identity)).senders[0];
}

type Handoff = { readonly id: string; readonly revision: Revision };
const handoffs = kept(() => new Map<Id, Handoff[]>());

/**
 * What jobs left running outside, or could. The saved rows are read once for every job asked about. `asked`: what a person read before they ended
 * these jobs, so that the queue entries among it are told of to their end.
 */
export function risksOf(tx: Reads, host: Host, prefix?: Prefix) {
  const saved = handoffs(tx, prefix, "", ["os/handoffs"], (state, next) => {
    for (const { id, revision, body } of next("os/handoffs")) {
      const { job, tool } = handoff(body);
      if (inside.has(tool)) continue;
      const known = state.get(job.id) ?? [];
      known.push({ id, revision });
      state.set(job.id, known);
    }
  });
  const { get, read, head } = tx;
  const inQueue = queueFacts(tx, prefix);
  return (jobs: readonly Member[], asked?: readonly Outside[]) => {
    const facts: Outside[] = [];
    const theirs = [...new Map(jobs.map((job) => [job.id, job])).values()].flatMap(({ id, room }) =>
      room ? (saved.get(id) ?? []).map((h) => ({ ...h, room })) : [],
    );
    for (const { id, room, revision } of theirs.sort((a, b) => a.revision - b.revision))
      facts.push({ _tag: "handoff", id, room, revision: String(revision) });
    for (const job of jobs)
      facts.push(...outside(host.authority?.outside?.(job.id, { get, read, head }) ?? []));
    facts.push(...inQueue(jobs, asked));
    return facts;
  };
}

export function inspect(
  tx: Reads,
  host: Host,
  root: Id,
  claim: JobClaim,
): Choice | "denied" | "NoProcess" {
  const { request, project, computer } = claim;
  const { to, name, action } = request;
  const state = Result.getOrThrow(access(tx, project, host.senders));
  const readers = readersOf(host.senders);
  const { gate, view, grants } = state;
  if (Result.isFailure(gate.check(to.room, "read"))) return "denied";
  const { holder, life, claimed } = registration(tx, to.name, to.id);
  if (
    !holder ||
    holder.id !== to.id ||
    holder.room !== to.room ||
    holder.place !== computer ||
    to.computer !== computer ||
    life.closing ||
    life.stopping ||
    !holder.parent?.id
  )
    return "NoProcess";
  const parent = holder.parent;
  const named = parent.process === roomName(to.room);
  if (named) {
    const room = registration(tx, roomName(to.room)).holder;
    if (
      room?.id !== parent.id ||
      room?.room !== to.room ||
      room.role !== "flow" ||
      room.parent?.id !== root ||
      room.parent.process !== "root" ||
      to.name !== stepName(room.id, name)
    )
      return "NoProcess";
  } else if (
    name !== to.name ||
    !publicName(name, parent.id, root) ||
    parent.process !== "root" ||
    parent.id !== root
  )
    return "NoProcess";
  const { get, head, read } = tx;
  const draft = { get, head, read };
  let rules: typeof Rules.Type | undefined;
  if (
    !permits(view, grants, readers, to.room, action, (room) => {
      const rule = host.authority?.policy(room, action, draft) ?? {};
      rules = Rules.make({
        room,
        project: rule.project ?? "neutral",
        everyone: rule.everyone ?? "neutral",
        roles: [...(rule.roles ?? [])],
        individuals: [...(rule.individuals ?? [])],
      });
      return rule;
    }) ||
    !rules
  )
    return "denied";
  const policy = Schema.decodeUnknownSync(
    ConfirmationPolicy,
    strict,
  )(
    host.authority?.confirmation?.(rules.room, action, draft) ?? {
      _tag: "typed",
      revision: "default",
    },
  );
  const starter = starterOf(tx, host, to);
  const target = member(holder, claimed);
  const { owned, generation } = descendants(tx, target);
  const jobs = [target, ...owned];
  const waiting: Choice["waiting"][number][] = [];
  const wakeUps = new Map(jobs.map((j) => [j.id, new Set<string>()]));
  for (const receipt of Result.getOrThrow(rows(tx, "os/sends"))) {
    const record = evidence(tx, receipt);
    const { senders, to: destination, decision } = record.saved;
    const job = jobs.find((j) => j.id === destination.id);
    if (!job || decision._tag !== "accepted") continue;
    // One set aside ran no more than it had to, so it is no work either.
    if (isWakeUp(record)) {
      wakeUps.get(job.id)!.add(decision.entry);
      continue;
    }
    if (Option.isSome(tx.get("os/refusals", receipt.id))) continue;
    if (!senders.length) throw new Error("missing sender");
    const { entry, position, revision } = decision;
    waiting.push({
      key: receipt.id,
      requester: senders[0],
      entry,
      position,
      revision,
      job: job.id,
      taken: Option.isSome(tx.get("os/takes", receipt.id)),
    });
  }
  const journals = jobs.map(
    (j) =>
      Result.getOrThrow(rows(tx, "journal/" + j.name + "#" + j.id)).findLast((row) =>
        worked(row, wakeUps.get(j.id)!),
      )?.revision ?? Revision.make(0),
  );
  const effects = risksOf(tx, host)(jobs);
  const visible = Array.from(
    new Set(
      [...jobs.map((j) => j.room), ...effects.map((f) => f.room)].filter(
        (room): room is string => !!room && Result.isSuccess(gate.check(room, "read")),
      ),
    ),
  );
  return Choice.make({
    claim,
    readers,
    read: Result.getOrThrow(proof(state, to.room, project, computer, readers)),
    ...(starter ? { starter: readersOf([starter])[0] } : {}),
    target,
    owned,
    generation,
    waiting,
    journals,
    outside: effects,
    visible: visible.map((room) =>
      Result.getOrThrow(proof(state, room, project, computer, readers)),
    ),
    rules,
    policy,
  });
}
