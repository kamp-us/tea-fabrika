import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { rows, strict } from "./TreeLedger.ts";

/** Only the runner may write here. */
export const stream = "os/deliveries";
const positive = Schema.Int.check(Schema.isGreaterThan(0));

/** One delivery: its process, and the first message that asked for it. */
const delivery = {
  project: ProjectId,
  repository: RepositoryPath.RepositoryPath,
  name: Process.Name,
  id: Process.Id,
  request: EntryId,
};
const change = ChangeRequest.ChangeNumber;
/** How a delivery ends without a merge of its commit. */
export const End = Schema.TaggedUnion({
  /** Somebody outside its job put this commit in its place, as this patch set. A commit that is put back is a new patch set. */
  replaced: { commit: CommitId, change: ChangeRequest.ChangeNumber, patchSet: positive },
  /** Its own job did, and that push says so itself. */
  own: { commit: CommitId },
  /** The host's account that took it out or closed the change. Null: the host does not say. */
  withdrawn: { account: Schema.NullOr(Schema.NonEmptyString) },
  failed: { why: Schema.Literals(["conflict", "checks"]) },
});
export type End = typeof End.Type;
/** How it ends once its job is over, when there is nobody left to tell. Only the saved rows know these two. */
const Quiet = Schema.TaggedUnion({
  /** A person stopped its job, and its own entry is taken out. */
  stopped: {},
  /** Nobody took anything out, and nothing is left that can merge. */
  over: {},
});
export type Quiet = typeof Quiet.Type;
export const isQuiet = Schema.is(Quiet);
export const Row = Schema.TaggedUnion({
  /** The change this delivery follows, for good. */
  found: { ...delivery, change },
  /** One try to ask the host to queue the change, saved before it is sent. Every try has the same `ask`, the host's request id. */
  asked: {
    ...delivery,
    try: positive,
    change,
    commit: CommitId,
    ask: Schema.NonEmptyString,
    program: Schema.NonEmptyString,
    version: Schema.NonEmptyString,
    senders: Schema.Array(Reader),
  },
  /** What the host said to one try. `earlier`: it also settles each try before it, since the host looks a repeated id up first. */
  answered: { ...delivery, try: positive, said: Schema.NonEmptyString, earlier: Schema.Boolean },
  /** The host merged this very commit as `merged`, and that was verified. */
  landed: { ...delivery, commit: CommitId, merged: CommitId },
  /** An entry for this commit that another delivery or a person made, by the id of its request. An older row does not name the commit. */
  saw: {
    ...delivery,
    nth: positive,
    entry: Schema.NonEmptyString,
    commit: Schema.optionalKey(CommitId),
  },
  /** How it ends unless a merge wins, and the id of each request to queue that must be out of the queue first. */
  leaving: {
    ...delivery,
    end: Schema.Union([End, Quiet]),
    out: Schema.Array(Schema.NonEmptyString),
  },
  /** The host says that all of `out` is out, so none of it merges. */
  left: delivery,
});
export type Row = typeof Row.Type;
type Tag = Row["_tag"];

const keyOf = (tag: Tag, owner: EntryId, ...at: readonly number[]) =>
  child(EntryName.make([tag, ...at].join("-")), owner);

/** Saves a row once: the same row again is no second one. `owner` is the digest that names the delivery. */
export const append = (tx: Transaction, owner: EntryId, row: Row) => {
  const at = "try" in row ? [row.try] : "nth" in row ? [row.nth] : [];
  const key = keyOf(row._tag, owner, ...at);
  return Option.isSome(tx.get(stream, key))
    ? Result.void
    : Result.map(tx.append(stream, key, { type: row._tag, body: row }), () => undefined);
};

/** The saved row of one tag, or none. A row that does not read is a failure, never absence. */
const get = <T extends Tag>(tx: Transaction, tag: T, owner: EntryId, ...at: readonly number[]) =>
  Result.gen(function* () {
    const entry = tx.get(stream, keyOf(tag, owner, ...at));
    if (Option.isNone(entry)) return Option.none<Extract<Row, { readonly _tag: T }>>();
    return Option.some(yield* Schema.decodeUnknownResult(Row.cases[tag], strict)(entry.value.body));
  });

/** What is saved of one delivery. */
export const saved = (tx: Transaction, owner: EntryId) =>
  Result.gen(function* () {
    const found = yield* get(tx, "found", owner);
    const landed = yield* get(tx, "landed", owner);
    let tries = 0;
    // Whether a try is out whose answer nobody has.
    let open = false;
    while (Option.isSome(yield* get(tx, "asked", owner, tries + 1))) {
      tries++;
      const answer = yield* get(tx, "answered", owner, tries);
      open = Option.match(answer, {
        onNone: () => true,
        onSome: ({ earlier }) => open && !earlier,
      });
    }
    const saw: string[] = [];
    for (;;) {
      const seen = yield* get(tx, "saw", owner, saw.length + 1);
      if (Option.isNone(seen)) break;
      saw.push(seen.value.entry);
    }
    const leaving = yield* get(tx, "leaving", owner);
    const left = yield* get(tx, "left", owner);
    return {
      change: Option.map(found, (row) => row.change),
      landed: Option.map(landed, (row) => row.merged),
      tries,
      open,
      saw: saw as readonly string[],
      leaving,
      /** The end, once nothing of this delivery can merge any more. */
      end: Option.isSome(left) ? Option.map(leaving, ({ end }) => end) : Option.none<End | Quiet>(),
    };
  });

type Owner = Pick<Row, "project" | "name" | "id">;
const isBy = (row: Owner, { project, name, id }: Owner) =>
  row.project === project && row.name === name && row.id === id;
const readRow = Schema.decodeUnknownResult(Row, strict);
/**
 * How the delivery that one message began has ended, or none while it can still end in another way. None too when it ended after its job was
 * over, in a way that only the saved rows know.
 */
export const endOf = (view: Pick<Transaction, "read" | "head">, at: Owner & Pick<Row, "request">) =>
  Result.gen(function* () {
    type Ended = End | { readonly _tag: "landed"; readonly commit: CommitId };
    let leaving = Option.none<Ended>();
    for (const { type, body } of yield* rows(view, stream)) {
      if (type !== "leaving" && type !== "left" && type !== "landed") continue;
      const row = yield* readRow(body);
      if (!isBy(row, at) || row.request !== at.request) continue;
      if (Row.guards.leaving(row))
        leaving = isQuiet(row.end) ? Option.none() : Option.some(row.end);
      else if (Row.guards.landed(row))
        return Option.some<Ended>({ _tag: "landed", commit: row.merged });
      else if (Row.guards.left(row)) return leaving;
    }
    return Option.none<Ended>();
  });
/** Whether this very process sent the request to queue that has this id on the host, for whichever of its deliveries. */
export const isOwnAsk = (view: Pick<Transaction, "read" | "head">, at: Owner, ask: string) =>
  Result.gen(function* () {
    for (const { type, body } of yield* rows(view, stream)) {
      if (type !== "asked") continue;
      const row = yield* readRow(body);
      if (Row.guards.asked(row) && row.ask === ask && isBy(row, at)) return true;
    }
    return false;
  });

const isTag = Schema.is(Schema.Literals(["found", "landed"]));

/** The one change whose verified merge this commit is, and the commit the host was asked to land, or none. Two deliveries of one merge name the same. */
export const landedAs = (
  view: Pick<Transaction, "read" | "head">,
  at: Pick<Row, "project" | "repository"> & { readonly merged: CommitId },
) =>
  Result.gen(function* () {
    const followed = new Map<string, typeof change.Type>();
    const landed = new Map<string, CommitId>();
    for (const entry of yield* rows(view, stream)) {
      if (!isTag(entry.type)) continue;
      const row = yield* Schema.decodeUnknownResult(Row, strict)(entry.body);
      if (row.project !== at.project || row.repository !== at.repository) continue;
      const owner = JSON.stringify([row.name, row.id, row.request]);
      if (Row.guards.found(row)) followed.set(owner, row.change);
      if (Row.guards.landed(row) && row.merged === at.merged) landed.set(owner, row.commit);
    }
    let only: { readonly change: typeof change.Type; readonly commit: CommitId } | undefined;
    for (const [owner, commit] of landed) {
      const number = followed.get(owner);
      if (number === undefined) return Option.none();
      if (only && (only.change !== number || only.commit !== commit)) return Option.none();
      only = { change: number, commit };
    }
    return Option.fromUndefinedOr(only);
  });
