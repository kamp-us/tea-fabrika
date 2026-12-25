import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { TreeId } from "@kalfa/git/Tree";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, type Position, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { digest } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

/** Only the runner may write here. `BranchWrites` reads it by attempt alone, so these rows share it. */
export const stream = "os/branch-outcomes";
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
    why: Schema.Literals([
      "exists",
      "empty",
      "path",
      "denied",
      "host",
      /** Not a verified edit that this sender may name. Every such edit gets this one answer. */
      "edit",
      /** The accepted edit can no longer be read. */
      "gone",
      /** The branch does not hold the files the edit was made on. */
      "stale",
      /** A commit needs a file mode that an edit cannot carry. */
      "mode",
    ]),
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
export const Row = Schema.TaggedUnion({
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
    /** The change's title, with the one the first commit gives when the request names none. Null for a push, which opens no change. */
    title: Schema.NullOr(Schema.String),
    /** Whether the first commit makes the branch or goes on top of it. */
    branchIs: Schema.Literals(["new", "held"]),
    parent: CommitId,
    /** The accepted edit it publishes. Null only for a propose that names no commits. */
    edit: Schema.NullOr(EntryId),
    /** Each commit it names, with what the branch must hold once it is made there. */
    commits: Schema.Array(
      Schema.Struct({ accepted: CommitId, tree: TreeId, message: Schema.String }),
    ),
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

/** What the rows and the tries of one request are named after. */
export const ownerOfRequest = ({
  project,
  name,
  id,
  request,
}: Pick<Place, "project" | "name" | "id"> & { readonly request: EntryId }) =>
  Effect.map(digest([project, name, id, request]), (hex) => EntryId.make(hex));

/** The id of one try to make a step's commit. `BranchWrites` saves it before anything is sent. */
export const attemptOf = (owner: EntryId, step: number, count: number) =>
  child(EntryName.make(["commit", step, count].join("-")), owner);
/** Tries are numbered from 1 with no gap. */
export const nextTry = (
  tx: Pick<Transaction, "get">,
  from: string,
  key: (count: number) => EntryId,
) => {
  let count = 1;
  while (Option.isSome(tx.get(from, key(count)))) count++;
  return count;
};
/** The count of the next try to make a step's commit. */
export const nextCommit = (tx: Pick<Transaction, "get">, owner: EntryId, step: number) =>
  nextTry(tx, "os/branch-writes", (count) => attemptOf(owner, step, count));

export const append = (tx: Transaction, key: EntryId, row: Row) =>
  tx.append(stream, key, { type: row._tag, body: row });

/** The saved row of one tag, or none. A row that does not read is a failure, never absence. */
export const get = <T extends Tag>(tx: Transaction, tag: T, key: EntryId) =>
  Result.gen(function* () {
    const entry = tx.get(stream, key);
    if (Option.isNone(entry)) return Option.none<Extract<Row, { readonly _tag: T }>>();
    return Option.some(yield* Schema.decodeUnknownResult(Row.cases[tag], strict)(entry.value.body));
  });

type View = Pick<Transaction, "read" | "head">;
const rowsOf = (tx: View) =>
  Result.gen(function* () {
    const found: Row[] = [];
    for (const entry of yield* rows(tx, stream))
      if (isTag(entry.type)) found.push(yield* decode(entry.body));
    return found;
  });

const readMail = Schema.decodeUnknownResult(ProcessLedger.Addressed, strict);

/** The process that sent this request, as the writer's inbox holds it. None when the inbox has no such request for this process. */
export const issuerOf = (
  tx: Transaction,
  at: Pick<Place, "name" | "id"> & { readonly request: EntryId },
) =>
  Result.gen(function* () {
    const saved = tx.get(InboxLedger.streamOf(at.name), at.request);
    if (Option.isNone(saved)) return Option.none<typeof Process.Id.Type>();
    const { to, send } = yield* readMail(saved.value.body);
    return to.id === at.id ? Option.some(send.issuer) : Option.none();
  });

/** Who asked for a publish: the job its request names, which is only the sender's word, and the process that sent it, which the project saved. */
interface From {
  readonly job: string;
  readonly issuer: typeof Process.Id.Type;
  /** Where the request was sent. */
  readonly sent: Position;
}

/** Every saved row of one repository with who asked for it, in order. A row whose request is not in its writer's inbox is left out. */
const requested = (view: View, at: Pick<Place, "project" | "repository">) =>
  Result.gen(function* () {
    const jobs = new Map<string, string>();
    const all: { readonly row: Exclude<Row, { _tag: "claimed" }>; readonly from: From }[] = [];
    for (const { type, body } of yield* rows(view, stream)) {
      if (!isTag(type)) continue;
      const row = yield* decode(body);
      if (Row.guards.claimed(row)) continue;
      if (row.project !== at.project || row.repository !== at.repository) continue;
      const key = JSON.stringify([row.name, row.id, row.request]);
      if (Row.guards.asked(row)) jobs.set(key, row.job);
      const job = jobs.get(key);
      const inbox = yield* rows(view, InboxLedger.streamOf(row.name));
      const request = inbox.find(({ id }) => id === row.request);
      if (job === undefined || !request) continue;
      const { to, send } = yield* readMail(request.body);
      if (to.id === row.id)
        all.push({ row, from: { job, issuer: send.issuer, sent: request.position } });
    }
    return all;
  });

/**
 * Each request of a project that has a saved row, under any repository name, in the order they came, with what the rows say of it. One that
 * was refused before its first write has no `asked` row, so nothing was written for it.
 */
export const requestsOf = (view: View, { project }: Pick<Place, "project">) =>
  Result.map(rowsOf(view), (all) => {
    const requests = new Map<
      string,
      Pick<Place, "name" | "id" | "repository" | "branch"> & {
        readonly request: EntryId;
        /** The job it names, which is only its sender's word, or none before it was `asked`. */
        job: string | undefined;
        /** The branch its change goes to, or none before it was `asked`. */
        target: typeof Ref.BranchName.Type | undefined;
        /** Each commit it makes and where the first one goes, or none before it was `asked`. */
        asked: Pick<Asked, "branchIs" | "parent" | "commits"> | undefined;
        /** How it ended, or none while it goes on. */
        answer: Answer | undefined;
        /** Every change it opened or pushed to. */
        readonly changes: Set<typeof ChangeRequest.ChangeNumber.Type>;
      }
    >();
    for (const row of all) {
      if (Row.guards.claimed(row)) continue;
      if (row.project !== project) continue;
      const { name, id, repository, branch, request } = row;
      const key = JSON.stringify([name, id, request]);
      const one = requests.get(key) ?? {
        name,
        id,
        repository,
        branch,
        request,
        job: undefined,
        target: undefined,
        asked: undefined,
        answer: undefined,
        changes: new Set(),
      };
      requests.set(key, one);
      if (Row.guards.asked(row)) {
        one.job = row.job;
        one.target = row.target;
        one.asked = row;
      }
      if (Row.guards.opened(row)) one.changes.add(row.change);
      if (Row.guards.answered(row)) {
        one.answer = row.answer;
        if (Answer.guards.pushed(row.answer)) one.changes.add(row.answer.change);
      }
    }
    return [...requests.values()];
  });

/** The first branch that one writer claimed, with its repository, or none. A claim is for good. */
export const claimedBy = (view: View, at: Pick<Place, "project" | "id">) =>
  Result.map(rowsOf(view), (all) => {
    const own = all.find(
      (row) => Row.guards.claimed(row) && row.project === at.project && row.id === at.id,
    );
    return Option.map(Option.fromUndefinedOr(own), ({ repository, branch }) => ({
      repository,
      branch,
    }));
  });

/** One accepted push, as the rows tell it so far. */
interface Published
  extends Pick<Place, "name" | "id" | "branch">, Pick<Asked, "request" | "job" | "turn" | "edit"> {
  /** How it ended, or none while it goes on. */
  readonly answer: Answer | undefined;
  /** Oldest first. `commit` is the one the bot made of it, once a row says so. */
  readonly commits: readonly (Pick<Asked["commits"][number], "accepted" | "tree"> & {
    readonly commit: CommitId | undefined;
  })[];
}
/**
 * Each accepted push of a repository, whoever asked for it and whatever became of it, oldest first. Its commits are known before the first
 * one can land, and by the ids they got once a row says so. A commit without its push is a failure.
 */
export const publishesOf = (view: View, at: Pick<Place, "project" | "repository">) =>
  Result.gen(function* () {
    const pushes = new Map<string, Published>();
    for (const row of yield* rowsOf(view)) {
      if (row.project !== at.project || row.repository !== at.repository) continue;
      if (Row.guards.claimed(row)) continue;
      const key = JSON.stringify([row.name, row.id, row.request]);
      const push = pushes.get(key);
      if (Row.guards.asked(row)) {
        const { name, id, branch, request, job, turn, edit } = row;
        const commits = row.commits.map(({ accepted, tree }) => ({
          accepted,
          tree,
          commit: undefined,
        }));
        pushes.set(key, {
          name,
          id,
          branch,
          request,
          job,
          turn,
          edit,
          answer: undefined,
          commits,
        });
      } else if (Row.guards.settled(row)) {
        const { step, commit } = row;
        const made = push?.commits[step - 1];
        if (!push || !made) return yield* Result.fail("a saved commit has no saved push");
        pushes.set(key, { ...push, commits: push.commits.with(step - 1, { ...made, commit }) });
      } else if (push && Row.guards.answered(row)) pushes.set(key, { ...push, answer: row.answer });
    }
    return [...pushes.values()];
  });

/** The same pushes by their commits alone, for whoever asks what the bot made and not who asked for it. */
export const commitsOf = (...at: Parameters<typeof publishesOf>) =>
  Result.map(publishesOf(...at), (all) =>
    all.map(({ branch, answer, commits }) => ({
      branch,
      answered: answer !== undefined,
      commits: commits.map(({ tree, commit }) => ({ tree, commit })),
    })),
  );

/** Each publish of a change that ended as pushed, with the commit the change had then, and where the first request that opened or published it was sent. */
export const pushedTo = (
  view: View,
  at: Pick<Place, "project" | "repository"> & {
    readonly change: typeof ChangeRequest.ChangeNumber.Type;
  },
) =>
  Result.map(requested(view, at), (all) => {
    const pushes: (From & { readonly commit: CommitId })[] = [];
    let first = Infinity;
    for (const { row, from } of all) {
      const pushed = Row.guards.answered(row) && Answer.guards.pushed(row.answer) && row.answer;
      const change = pushed ? pushed.change : Row.guards.opened(row) && row.change;
      if (change !== at.change) continue;
      first = Math.min(first, from.sent);
      if (pushed) pushes.push({ ...from, commit: pushed.commit });
    }
    return { pushes, first };
  });

/**
 * Who made the patch set that holds `commit`, by the saved rows: a push of the job that `isOurs` accepts, or somebody outside it. The host
 * account says nothing, since every job may push as the same one. `sets` are all of the change's, read before the rows: a push of ours has
 * its `asked` row before it writes. Unsure while such a push on this branch has no answer, and for a commit that no set holds.
 */
export const madeBy = <E>(
  view: View,
  at: Pick<Place, "project" | "repository" | "branch"> & {
    readonly change: typeof ChangeRequest.ChangeNumber.Type;
    readonly sets: readonly { readonly patchSet: number; readonly commit: CommitId }[];
    readonly commit: CommitId;
  },
  isOurs: (job: string, issuer: typeof Process.Id.Type) => Result.Result<boolean, E>,
) =>
  Result.gen(function* () {
    const set = at.sets.findLast(({ commit }) => commit === at.commit);
    if (!set) return "unsure" as const;
    const isFirst = at.sets.find(({ commit }) => commit === at.commit) === set;
    const requests = new Map<string, From & { settled: boolean; answer?: Answer }>();
    for (const { row, from } of yield* requested(view, at)) {
      if (row.branch !== at.branch) continue;
      const key = JSON.stringify([row.name, row.id, row.request]);
      const one = requests.get(key) ?? { ...from, settled: false };
      requests.set(key, one);
      if (Row.guards.settled(row) && row.commit === at.commit) one.settled = true;
      if (Row.guards.answered(row)) one.answer = row.answer;
    }
    let made = false;
    for (const { job, issuer, settled, answer } of requests.values()) {
      const isPushed = answer && Answer.guards.pushed(answer);
      const isMade = isPushed
        ? answer.change === at.change &&
          answer.patchSet === set.patchSet &&
          answer.commit === at.commit
        : // One that ended early names no set. The commit it left is its own where the change first held it.
          settled && isFirst;
      if ((answer && !isMade) || !(yield* isOurs(job, issuer))) continue;
      if (!answer) return "unsure" as const;
      made = true;
    }
    return made ? ("ours" as const) : ("outside" as const);
  });

/** Each request of one writer that its branch was written for, oldest first, with the commits it made there. No answer means it is still on its way. */
export const requestsOn = (
  view: View,
  at: Pick<Place, "project" | "repository" | "branch" | "id">,
) =>
  Result.map(rowsOf(view), (all) => {
    const requests = new Map<
      EntryId,
      { readonly asked: Asked; readonly landed: CommitId[]; answer?: Answer }
    >();
    for (const row of all) {
      if (Row.guards.claimed(row) || row.project !== at.project) continue;
      if (row.repository !== at.repository || row.branch !== at.branch || row.id !== at.id)
        continue;
      if (Row.guards.asked(row)) requests.set(row.request, { asked: row, landed: [] });
      const one = requests.get(row.request);
      if (!one) continue;
      if (Row.guards.settled(row)) one.landed.push(row.commit);
      if (Row.guards.answered(row)) one.answer = row.answer;
    }
    return [...requests.values()];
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
  Result.map(rowsOf(tx), (found): CommitId | null => standing(found, at).confirmed);

/** The writer and last confirmed commit of a change, withheld while a request of its branch is unanswered or it moved. */
export const ownerOf = (
  tx: Transaction,
  project: ProjectId,
  change: ChangeRequest.ChangeRequestId,
) =>
  Result.gen(function* () {
    const found = yield* rowsOf(tx);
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
