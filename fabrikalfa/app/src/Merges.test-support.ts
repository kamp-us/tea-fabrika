// What the merge laws share: jobs that hold tickets as Tracker itself saved it, beside the rows a push and a delivery leave, written here
// by hand in the shapes `Publications` and `Deliveries` save.
import { RepositoryPath } from "@kalfa/codehost";
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import type { record } from "@kalfa/fabrika/tickets/record_evidence";
import { EntryId, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, type Schema, Stream } from "effect";

import { connectCriteria } from "./Criteria.test-support.ts";
import { mergesOf } from "./Merges.ts";
import { help, project, request } from "./Tracker.test-support.ts";
import { EvidenceSource, MergeCheck } from "./Tracker.ts";
import { fact, operations, setup, startJob } from "./Work.test-support.ts";

type Brief = typeof brief.Type;
export const repository = RepositoryPath.RepositoryPath.make("local/try");
export const commitOf = (n: number) => n.toString(16).padStart(40, "0");
const idOf = (n: number) =>
  Process.Id.make("00000000-0000-4000-9000-" + String(n).padStart(12, "0"));

export const scene = Effect.gen(function* () {
  const env = yield* setup(false);
  const { db, origin } = env;
  const { ledger, host } = db;
  const api = connectCriteria(env, db);
  const op = operations(env, db);
  const found = mergesOf(repository);
  const source = yield* EvidenceSource.pipe(Effect.provideContext(found));
  let serial = 100;
  const made = new Set<string>();
  const append = (stream: string, id: string, type: string, body: Schema.Json) =>
    ledger.append(stream, EntryId.make(id), { type, body });
  /** Files a ticket whose first line is about code and whose second is about a screenshot. Ticket 1 is `setup`'s own. */
  const file = Effect.fnUntraced(function* () {
    const answer = yield* api.fileTicket(request("ticket" + ++serial), {
      ...help,
      criteria: ["code", "screenshot"],
    });
    if (answer._tag !== "filed") return yield* Effect.die(answer);
    return answer.ticket;
  });
  /** A job with a step two scripts deep, as `push` will be in `land`. */
  const job = Effect.fnUntraced(function* (work = "land") {
    const n = (serial += 10);
    const started = yield* startJob(db, origin, n, "plan", work);
    const step = (owner: typeof started.owner, slot: number, id: typeof Process.Id.Type) => ({
      name: Process.Name.make("flow/" + owner.id + "/" + slot),
      id,
      pid: Process.Pid.make("pid-" + id),
      parent: owner,
    });
    const deep = step(started.helper, 0, idOf(n));
    for (const { parent, ...who } of [step(started.owner, 1, idOf(n + 1)), deep])
      yield* fact(ledger, who, {
        _tag: "starting",
        process: who.name,
        id: who.id,
        parent: { id: parent.id, pid: parent.pid, process: parent.name },
      });
    return { ...started, deep };
  });
  type Job = Effect.Success<ReturnType<typeof job>>;
  const take = (by: Job, value: Brief) => op.take("take" + ++serial, by, value);
  type From = { readonly job: string; readonly issuer: string };
  /** The request of one publish, in the writer's inbox. `to` is the process it is addressed to, when that is not the writer. */
  const send = Effect.fnUntraced(function* (change: number, from: From, to?: string) {
    const name = "writer" + change;
    const request = "push" + ++serial;
    const { computer, room, senders } = origin;
    yield* append("inbox/" + name, request, "addressed", {
      to: { name, id: to ?? idOf(change), computer, room },
      send: { issuer: from.issuer, local: request },
      senders: senders.map((sender) => ({ ...sender })),
      message: { _tag: "push" },
    });
    return request;
  });
  /** One publish of a change, from its request to its answer. */
  const push = Effect.fnUntraced(function* (
    change: number,
    commit: string,
    from: From,
    other: {
      readonly repository?: string;
      readonly project?: string;
      readonly answer?: Schema.Json;
      readonly to?: string;
      /** A request that was sent before and waited for the host until now. */
      readonly request?: string;
      /** Whether the request only found the commit, as an empty propose does, and made none. */
      readonly found?: boolean;
      /** Whether the request saved the commit as its own again, as the same push sent twice does. */
      readonly settled?: boolean;
      /** Whether the request opened the change, whatever its answer was then. */
      readonly opened?: boolean;
      /** Commits it made before this one. */
      readonly before?: readonly string[];
      /** Whether it has no answer yet. */
      readonly open?: boolean;
    } = {},
  ) {
    const request = other.request ?? (yield* send(change, from, other.to));
    const n = ++serial;
    const at = {
      project: other.project ?? project,
      repository: other.repository ?? repository,
      branch: "work/" + change,
      name: "writer" + change,
      id: idOf(change),
      request,
    };
    yield* append("os/branch-outcomes", "asked" + n, "asked", {
      _tag: "asked",
      ...at,
      content: "content",
      program: "/packs/fabrika/changerequest",
      version: "v",
      job: from.job,
      turn: "turn",
      senders: [{ _tag: "human", id: "author" }],
      target: "main",
      title: null,
      branchIs: "held",
      parent: commitOf(1),
      edit: null,
      commits: [],
    });
    for (const [step, earlier] of (other.before ?? []).entries())
      yield* append("os/branch-outcomes", `settled${n}-${step}`, "settled", {
        _tag: "settled",
        ...at,
        step: step + 1,
        commit: earlier,
        recovered: false,
      });
    // A commit is made once. Whoever publishes it again, or publishes one from elsewhere, makes nothing.
    if (other.settled || (!other.found && !made.has(commit))) {
      made.add(commit);
      yield* append("os/branch-outcomes", "settled" + n, "settled", {
        _tag: "settled",
        ...at,
        step: (other.before?.length ?? 0) + 1,
        commit,
        recovered: false,
      });
    }
    if (other.opened)
      yield* append("os/branch-outcomes", "opened" + n, "opened", {
        _tag: "opened",
        ...at,
        change,
        recovered: false,
      });
    if (other.open) return;
    yield* append("os/branch-outcomes", "answered" + n, "answered", {
      _tag: "answered",
      ...at,
      content: "content",
      answer: other.answer ?? { _tag: "pushed", change, patchSet: 1, commit, account: "bot" },
      cause: null,
    });
  });
  /** What a delivery saved: the change it follows, and the merge once it was verified. */
  const deliver = Effect.fnUntraced(function* (
    change: number,
    commit: string,
    merged: string | undefined,
    other: { readonly repository?: string; readonly project?: string } = {},
  ) {
    const n = ++serial;
    const at = {
      project: other.project ?? project,
      repository: other.repository ?? repository,
      name: "merger" + n,
      id: idOf(n),
      request: "ready" + n,
    };
    yield* append("os/deliveries", "found" + n, "found", { _tag: "found", ...at, change });
    if (merged !== undefined)
      yield* append("os/deliveries", "landed" + n, "landed", {
        _tag: "landed",
        ...at,
        commit,
        merged,
      });
  });
  type Target = { readonly ticket: number; readonly criterion: number; readonly opening: number };
  /** Asks as `verify_landing` does, through Tracker's own binding. */
  const check = Effect.fnUntraced(function* (
    args: Target,
    commit: string,
    id = "check" + ++serial,
  ) {
    const send = request(id);
    const service = yield* host
      .bindLanding({ ...api.binding(send), _tag: "verify_landing", args, commit })
      .pipe(Effect.provideService(MergeCheck, yield* MergeCheck), Effect.provide(api.live));
    return yield* service.call({ ...api.delivery(send, "verify_landing"), args, commit });
  }, Effect.provideContext(found));
  /** The evidence a merge of this commit would be, for the wording and opening given. */
  const evidence = (
    args: Target,
    commit: string,
    version = 1,
  ): typeof record.input.Type.evidence => ({
    ...args,
    project,
    version,
    kind: "merge",
    source: repository,
    reference: commit,
  });
  const meet = (args: Target, offered: ReturnType<typeof evidence>, id = "meet" + ++serial) =>
    api.meet(id, args, offered, source);
  /** Every row Tracker holds of its tickets. */
  const rows = Stream.runCollect(ledger.read("tracker/" + project, Revision.make(0)));
  return {
    ...env,
    ...api,
    append,
    file,
    job,
    take,
    send,
    push,
    deliver,
    check,
    evidence,
    meet,
    rows,
  };
});
export type Scene = Effect.Success<typeof scene>;

export const unverified = { _tag: "rejected", why: "This commit is not a verified merge" };
export const unrelated = { _tag: "rejected", why: "This merge is not from work on this ticket" };
export const changed = {
  _tag: "rejected",
  why: "The criterion changed after this work was pushed. Open a new change for it.",
};
export const absent = { _tag: "rejected", why: "No local ticket" };
