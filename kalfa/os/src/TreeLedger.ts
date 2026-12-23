import { Change, Kept, Project, ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Directory, TreeChange as ChangeSchema, TreeRefused } from "@kalfa/kernel";
import { Entry, type LedgerAdmission, Position, Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Option, Redacted, Result, Schema } from "effect";

import { permissions } from "./Access.ts";
import { ProgramVersion } from "./version.ts";

export const stream = "os/tree";
/** The approvals that a project applied, oldest first. */
export const accessStream = "os/access";
/** These say themselves who may write a row, in `TreeAdmission.ts`: only the installer, before or outside the host's own writers. */
export const settled = new Set([stream, Permissions.STREAM, accessStream]);
export const strict = { onExcessProperty: "error" } as const;
const readStamp = Schema.decodeUnknownOption(
  Schema.TaggedStruct("stamped", {
    senders: Schema.Tuple([Sender.cases.command]),
  }),
  strict,
);
const scope = Schema.decodeUnknownOption(
  Schema.Struct({ project: ProjectId, sentAt: Schema.Int }),
  strict,
);
export const author = (entry: LedgerAdmission.Incoming, project: ProjectId) => {
  if (!Option.exists(scope(entry.metadata.tree), (s) => s.project === project)) return undefined;
  return Option.getOrUndefined(readStamp(entry.metadata.identity))?.senders[0];
};

export const unavailable = (cause?: unknown) =>
  new TreeRefused({ reason: "unavailable", cause: Redacted.make(cause) });

/** The OS knows which program versions may be installed in the kernel's tree. */
export const TreeChange = ChangeSchema.check(
  Schema.makeFilter(
    (change) =>
      change._tag !== "added" ||
      change.entry.kind !== "program" ||
      Schema.is(ProgramVersion)(change.entry.id),
  ),
);
const decode = Schema.decodeUnknownResult(TreeChange, strict);
export const apply = (view: Directory, entry: LedgerAdmission.Incoming) => {
  const change = decode(entry.body);
  if (Result.isFailure(change)) return Result.fail(unavailable(change.failure));
  if (entry.type !== "changed") return Result.fail(unavailable());
  return view.apply(change.success);
};

/**
 * A stream may skip positions, never revisions. A frozen read can stop at an earlier inclusive revision. A read that goes on from `last`, a row it had
 * before, gives only what follows it.
 */
export const rows = (
  tx: Pick<Transaction, "read" | "head">,
  name: string,
  through?: Revision,
  last?: Entry,
) =>
  Result.gen(function* () {
    const head = tx.head(name);
    let after = last?.revision ?? Revision.make(0);
    let position = last?.position ?? Position.make(0);
    const entries: Entry[] = [];
    if (through !== undefined && through > head.revision) return yield* Result.fail(unavailable());
    const bound = through !== undefined && through < head.revision ? through : undefined;
    if (bound === 0 || (last && after === head.revision && position === head.position))
      return entries;
    while (true) {
      const page = tx.read(name, after, bound === undefined ? undefined : { limit: bound - after });
      for (const e of page.entries) {
        if (
          !Schema.is(Entry)(e) ||
          e.stream !== name ||
          e.revision !== after + 1 ||
          e.position <= position
        )
          return yield* Result.fail(unavailable());
        entries.push(e);
        after = e.revision;
        position = e.position;
        if (after === bound) return entries;
      }
      if (Option.isNone(page.next)) break;
      if (!page.entries.length || page.next.value !== after || after >= head.revision)
        return yield* Result.fail(unavailable());
    }
    if (head.revision !== after || head.position !== position)
      return yield* Result.fail(unavailable());
    return entries;
  });

const decodeMember = Schema.decodeUnknownResult(Schema.toCodecJson(Kept.Kept), strict);
export const take = (project: Project | undefined, row: Entry) =>
  Result.gen(function* () {
    const kept = yield* Result.mapError(decodeMember(row.body), unavailable);
    const change = yield* Result.mapError(Change.readKept(kept.signed.body), unavailable);
    if (change._tag !== row.type || Identity.entryId(kept.signed) !== row.id)
      return yield* Result.fail(unavailable());
    return yield* Result.mapError(
      project ? project.apply(kept) : Project.created(kept.signed),
      unavailable,
    );
  });

/** The key a kept grant lets in, for the time the Ledger gave its entry. */
export const grantOfPasskey = (body: Schema.Json) =>
  Option.flatMap(Result.getSuccess(decodeMember(body)), ({ signed }) =>
    Option.flatMap(Result.getSuccess(Change.readKept(signed.body)), (change) =>
      change._tag === "granted" && change.kind === "passkey"
        ? Option.some(change.key)
        : Option.none(),
    ),
  );
/** The project as this transaction sees it, with the membership entries it came from. */
export const members = (tx: Pick<Transaction, "read" | "head">) =>
  Result.gen(function* () {
    const entries = yield* rows(tx, Identity.STREAM);
    let project: Project | undefined;
    for (const entry of entries) project = yield* take(project, entry);
    return project ? { project, entries } : yield* Result.fail(unavailable());
  });

export function layout() {
  const view = new Directory();
  let grants = permissions.empty;
  return {
    view,
    get grants() {
      return grants;
    },
    advance: (row: Entry, project: ProjectId) =>
      Result.gen(function* () {
        if (!author(row, project)) return yield* Result.fail(unavailable());
        if (row.stream === stream) yield* Result.mapError(apply(view, row), unavailable);
        else grants = yield* Result.mapError(permissions.step(grants, row), unavailable);
      }),
  };
}

export const changes = (tx: Pick<Transaction, "read" | "head">) =>
  Result.gen(function* () {
    const tree = yield* rows(tx, stream);
    const rules = yield* rows(tx, Permissions.STREAM);
    return [...tree, ...rules].sort((a, b) => a.position - b.position);
  });
