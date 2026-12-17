// Throwaway storage check. A close was recorded and its reply got lost. Is a retry still safe after a reopen?
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as SQLite from "@kalfa/ledger/sqlite";
import { Effect, Stream } from "effect";

const scratch = mkdtempDisposableSync(join(tmpdir(), "tracker-prototype-"));
const file = join(scratch.path, "ledger.sqlite");
try {
  for (const phase of ["before", "after"]) {
    const db = new DatabaseSync(file);
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const ledger = yield* Ledger;
          const stream = "ticket/7";
          const history = () => Stream.runCollect(ledger.read(stream, Revision.make(0)));
          const write = (id, type, revision, body) =>
            ledger.append(stream, EntryId.make(id), { type, body }, { expectedRevision: Revision.make(revision) }).pipe(
              Effect.catchTag("RevisionConflict", () => Effect.succeed({ _tag: "RevisionConflict" })),
              Effect.catchTag("IdReused", () => Effect.succeed({ _tag: "IdReused" })),
            );
          const record = Effect.fnUntraced(function* (label, operation) {
            const result = yield* operation;
            const log = [...(yield* history())].map((entry) => entry.type);
            console.log(label, result._tag, result.revision ?? "", log.join(" -> "));
          });
          const close = (id, revision, head = "c11") =>
            write(id, "Closed", revision, { flow: "t7", head, opening: "first" });
          if (phase === "before") {
            yield* record("File", write("file", "Filed", 0, { title: "Fix the footer", opening: "first" }));
            yield* record("Close, reply lost", close("original", 1));
          } else {
            console.log("Reopened the database. The following events stand in for checked inputs.");
            yield* record("Noor reopens", write("edit9", "Reopened", 2, { opening: "second", why: "still broken" }));
            yield* record("Same close", close("original", 1));
            yield* record("New id, stale revision", close("retry", 1));
            yield* record("Same id, changed head", close("original", 3, "c12"));
            yield* record("Unsafe retry with new id and latest revision", close("unsafe", 3));
          }
        }).pipe(Effect.provide(SQLite.layer(SQLite.fromNodeSqlite(db)))),
      );
    } finally {
      db.close();
    }
  }
} finally {
  scratch.remove();
}
