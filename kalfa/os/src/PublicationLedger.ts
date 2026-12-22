import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { TreeId } from "@kalfa/git/Tree";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, Position, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { rows, strict } from "./TreeLedger.ts";

/** Only the runner may write here. `BranchWrites` reads it by attempt alone, so these rows share it. */
const stream = "os/branch-outcomes";
const positive = Schema.Int.check(Schema.isGreaterThan(0));
const words = Schema.NonEmptyString;

export const Answer = Schema.TaggedUnion({
  pushed: {
    change: ChangeRequest.ChangeNumber,
    patchSet: positive,
    commit: CommitId,
    account: Schema.String,
  },
  /** `head` is where our last confirmed commit left the branch. */
  refused: {
    why: Schema.Literals(["exists", "empty", "path", "denied", "host"]),
    head: Schema.NullOr(CommitId),
  },
  moved: {
    expected: Schema.NullOr(CommitId),
    found: Schema.NullOr(CommitId),
    head: Schema.NullOr(CommitId),
  },
});
export type Answer = typeof Answer.Type;

const place = {
  project: ProjectId,
  repository: RepositoryPath.RepositoryPath,
  branch: Ref.BranchName,
  name: Process.Name,
  id: Process.Id,
};
const publish = { ...place, request: EntryId };
/** What stopped a request: the tag of the error, and the path it was about. For a person, not for the program. */
export const Cause = Schema.Struct({ tag: words, path: Schema.NullOr(Schema.String) });
const Row = Schema.TaggedUnion({
  /** This process alone may move the branch, for good. */
  claimed: place,
  /** One accepted request, saved before its first write. `content` is the digest of all it asked. */
  asked: {
    ...publish,
    content: words,
    program: words,
    version: words,
    job: words,
    turn: words,
    senders: Schema.Array(Reader),
    target: Ref.BranchName,
    title: Schema.NullOr(Schema.String),
    /** Whether the first commit makes the branch or goes on top of it. */
    branchIs: Schema.Literals(["new", "held"]),
    parent: CommitId,
    commits: Schema.Array(Schema.Struct({ tree: TreeId, message: Schema.String })),
  },
  /** One try to open the change request, saved before it is sent. */
  opening: { ...publish, try: positive, program: words, head: CommitId, target: Ref.BranchName },
  /** The step's commit is on the branch. `recovered` says a later look found it, not a reply. */
  settled: { ...publish, step: positive, commit: CommitId, recovered: Schema.Boolean },
  opened: { ...publish, change: ChangeRequest.ChangeNumber, recovered: Schema.Boolean },
  answered: { ...publish, content: words, answer: Answer, cause: Schema.NullOr(Cause) },
});
export type Row = typeof Row.Type;
type Tag = Row["_tag"];
export type Asked = Extract<Row, { readonly _tag: "asked" }>;
type Place = Schema.Struct<typeof place>["Type"];

const decode = Schema.decodeUnknownResult(Row, strict);
const isTag = Schema.is(
  Schema.Literals(["claimed", "asked", "opening", "settled", "opened", "answered"]),
);

/** The id of a row: what it is, then the digest of the branch or of the request it belongs to. */
export const keyOf = (tag: Tag, owner: EntryId, ...at: readonly number[]) =>
  child(EntryName.make([tag, ...at].join("-")), owner);

export const append = (tx: Transaction, key: EntryId, row: Row) =>
  tx.append(stream, key, { type: row._tag, body: row });

/** The saved row of one tag, or none. A row that does not read is a failure, never absence. */
export const get = <T extends Tag>(tx: Transaction, tag: T, key: EntryId) =>
  Result.gen(function* () {
    const entry = tx.get(stream, key);
    if (Option.isNone(entry)) return Option.none<Extract<Row, { readonly _tag: T }>>();
    return Option.some(yield* Schema.decodeUnknownResult(Row.cases[tag], strict)(entry.value.body));
  });

const published = (tx: Transaction) =>
  Result.gen(function* () {
    const found: Row[] = [];
    for (const entry of yield* rows(tx, stream))
      if (isTag(entry.type)) found.push(yield* decode(entry.body));
    return found;
  });

type View = Pick<Transaction, "read" | "head">;
const readMail = Schema.decodeUnknownResult(ProcessLedger.Addressed, strict);

/**
 * Each publish of a change that ended as pushed, in the order the requests were sent: the job its request names, the process that sent that
 * request, and the commit the change had then. `job` is only the sender's word. `issuer` is the project's own record. `since` is where the
 * first request that published this commit was sent, to whichever change: the commit holds nothing newer.
 */
export const pushedTo = (
  view: View,
  at: Pick<Place, "project" | "repository"> & {
    readonly change: typeof ChangeRequest.ChangeNumber.Type;
  },
) =>
  Result.gen(function* () {
    const asked = new Map<string, Asked>();
    const since = new Map<CommitId, Position>();
    const pushed: {
      job: string;
      issuer: typeof Process.Id.Type;
      commit: CommitId;
      sent: Position;
    }[] = [];
    for (const { type, body } of yield* rows(view, stream)) {
      if (type !== "asked" && type !== "answered") continue;
      const row = yield* decode(body);
      if (row.project !== at.project || row.repository !== at.repository) continue;
      const key = JSON.stringify([row.name, row.id, "request" in row ? row.request : ""]);
      if (Row.guards.asked(row)) asked.set(key, row);
      if (!Row.guards.answered(row) || !Answer.guards.pushed(row.answer)) continue;
      const { change, commit } = row.answer;
      const inbox = yield* rows(view, InboxLedger.streamOf(row.name));
      const request = inbox.find(({ id }) => id === row.request);
      if (!request) continue;
      const sent = request.position;
      since.set(commit, Position.make(Math.min(sent, since.get(commit) ?? sent)));
      const from = asked.get(key);
      const { to, send } = yield* readMail(request.body);
      if (change !== at.change || !from || to.id !== row.id) continue;
      pushed.push({ job: from.job, issuer: send.issuer, commit, sent });
    }
    return pushed
      .toSorted((a, b) => a.sent - b.sent)
      .map(({ sent, ...push }) => ({ ...push, since: since.get(push.commit) ?? sent }));
  });

/** What the saved rows prove about one writer's branch: its last confirmed commit, and whether that still stands. */
function standing(found: readonly Row[], at: Place) {
  const open = new Set<EntryId>();
  const landed = new Map<EntryId, CommitId>();
  let confirmed: CommitId | null = null;
  let moved = false;
  const confirm = (commit: CommitId) => {
    confirmed = commit;
    moved = false;
  };
  for (const row of found) {
    // Only the holder has commits here, but a refused process may have answered the same request id.
    if (row.repository !== at.repository || row.branch !== at.branch || row.id !== at.id) continue;
    Row.match(row, {
      claimed: () => {},
      opening: () => {},
      opened: () => {},
      asked: ({ request }) => void open.add(request),
      settled: ({ request, commit }) => void landed.set(request, commit),
      answered: ({ request, answer }) => {
        open.delete(request);
        // A commit counts only once its request is answered: until then the next one may be on its way.
        const last = landed.get(request);
        if (last !== undefined) confirm(last);
        Answer.match(answer, {
          pushed: ({ commit }) => confirm(commit),
          refused: () => {},
          moved: () => {
            moved = true;
          },
        });
      },
    });
  }
  return { confirmed, settled: open.size === 0 && !moved };
}

/** The last commit this writer confirmed on its branch, or null. */
export const confirmed = (tx: Transaction, at: Place) =>
  Result.map(published(tx), (found): CommitId | null => standing(found, at).confirmed);

/** The writer and last confirmed commit of a change, withheld while a request of its branch is unanswered or it moved. */
export const ownerOf = (
  tx: Transaction,
  project: ProjectId,
  change: ChangeRequest.ChangeRequestId,
) =>
  Result.gen(function* () {
    const found = yield* published(tx);
    const last = found.findLast(
      (row) =>
        Row.guards.answered(row) &&
        row.project === project &&
        row.repository === change.repository &&
        Answer.guards.pushed(row.answer) &&
        row.answer.change === change.number,
    );
    if (!last) return Option.none();
    const { confirmed: expected, settled } = standing(found, last);
    return settled && expected !== null
      ? Option.some({ change, branch: last.branch, expected, writer: last.id })
      : Option.none();
  });
