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
});
export type Row = typeof Row.Type;
type Tag = Row["_tag"];

const keyOf = (tag: Tag, owner: EntryId, ...at: readonly number[]) =>
  child(EntryName.make([tag, ...at].join("-")), owner);

/** Saves a row once: the same row again is no second one. `owner` is the digest that names the delivery. */
export const append = (tx: Transaction, owner: EntryId, row: Row) => {
  const key = "try" in row ? keyOf(row._tag, owner, row.try) : keyOf(row._tag, owner);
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
    return {
      change: Option.map(found, (row) => row.change),
      landed: Option.map(landed, (row) => row.merged),
      tries,
      open,
    };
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
