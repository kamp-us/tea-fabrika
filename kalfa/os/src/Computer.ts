import { DatabaseSync } from "node:sqlite";

import { HumanId, ProjectId } from "@kalfa/identity";
import { StartRefused } from "@kalfa/kernel";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Equal, Option, Predicate, Redacted, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

export const Computer = Schema.TaggedUnion({
  project: { project: ProjectId, place: Process.Place },
  personal: { project: ProjectId, place: Process.Place, owner: HumanId },
});

export class OpenFailed extends Schema.TaggedError<OpenFailed>()("OpenFailed", {
  reason: Schema.Literals(["busy", "computer", "history", "program", "storage"]),
  cause: StartRefused.fields.cause,
}) {}

export const failed = (reason: OpenFailed["reason"]) => (cause: unknown) =>
  new OpenFailed({ reason, cause: Redacted.make(cause) });

const storage = (cause: unknown) =>
  failed(
    Predicate.hasProperty(cause, "errcode") && (cause.errcode === 5 || cause.errcode === 6)
      ? "busy"
      : "storage",
  )(cause);

/** Requesting exclusive mode does not take the lock. Keep it past the first commit until close. */
export const acquire = Effect.fnUntraced(function* (file: string) {
  if (!file.trim() || file === ":memory:" || file.startsWith("file:") || file.includes("\0"))
    return yield* new OpenFailed({ reason: "storage" });
  const db = yield* Effect.acquireRelease(
    Effect.try({ try: () => new DatabaseSync(file), catch: storage }),
    (db) => Effect.sync(() => db.close()),
  );
  const locked = yield* Effect.try({
    try: () => {
      if (
        !db.location() ||
        db.prepare("PRAGMA locking_mode=EXCLUSIVE").get()?.locking_mode !== "exclusive"
      )
        return false;
      db.exec("BEGIN EXCLUSIVE; COMMIT");
      return true;
    },
    catch: storage,
  });
  if (!locked) return yield* new OpenFailed({ reason: "storage" });
  const other = yield* Effect.try({
    try: () =>
      db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name <> 'ledger_entries' LIMIT 1",
        )
        .get(),
    catch: storage,
  });
  if (other) return yield* new OpenFailed({ reason: "history" });
  return db;
});

const History = Schema.Struct({ computer: Computer, root: Process.Id });
const stream = "computer";
const key = EntryId.make("owner");

/** Only an empty Ledger can take a new computer and root issuer. */
export const owner = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  computer: typeof Computer.Type,
) {
  const entries = yield* Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(
    Effect.mapError(failed("history")),
  );
  const [first] = entries;
  if (!first) {
    const streams = yield* Stream.runHead(ledger.streams("")).pipe(
      Effect.mapError(failed("storage")),
    );
    if (Option.isSome(streams)) return yield* new OpenFailed({ reason: "history" });
    const root = Process.Id.make(SecureRandom.uuidV4Unsafe());
    yield* ledger
      .append(
        stream,
        key,
        { type: "computer", body: { computer, root } },
        { expectedRevision: Revision.make(0) },
      )
      .pipe(Effect.mapError(failed("storage")));
    return root;
  }
  if (entries.length !== 1 || first.id !== key || first.type !== "computer" || first.position !== 1)
    return yield* new OpenFailed({ reason: "history" });
  const saved = yield* Schema.decodeUnknownEffect(History, { onExcessProperty: "error" })(
    first.body,
  ).pipe(Effect.mapError(failed("history")));
  if (!Equal.equals(saved.computer, computer)) return yield* new OpenFailed({ reason: "computer" });
  return saved.root;
});
