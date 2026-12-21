import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";

import { write } from "../ledger/history.ts";
import { Work } from "../program/agent.ts";
import { key, type Origin, type PreparedIssue } from "../program/work.ts";
import { NoSession, Session } from "../values.ts";
import { Place } from "./worker.ts";

const Binding = Schema.Struct({
  start: Process.Id,
  work: Work,
  caller: Schema.NonEmptyString,
  place: Place,
  permissions: Session.fields.permissions,
});
const decode = Schema.decodeUnknownOption(Binding, { onExcessProperty: "error" });
const same = Schema.toEquivalence(Binding);
const matches = Schema.toEquivalence(Place);
const stream = "agents/allocations";

// One entry owns both the work and the worker. Every retained worker must
// still be in the inspected pool, whose accounts and roots are disjoint.
// Scanning inside the transaction also sees a racing provider's allocation.
export const bind = Effect.fnUntraced(
  function* (
    book: Ledger["Service"],
    origin: Origin,
    place: Place,
    permissions: typeof Session.Type.permissions,
    pool: readonly Place[],
    clean: boolean,
    issue?: PreparedIssue,
  ) {
    const { start, caller, work } = origin;
    const binding = { start, caller, work, place, permissions };
    if (!Schema.is(Binding)(binding)) return yield* new NoSession();
    const name = key(origin);
    const digest = yield* Digest.Digest;
    const id = EntryId.make(yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(name)));
    const ok = yield* write(
      book.transaction((tx) => {
        const saved = tx.get(stream, id);
        let after = Revision.make(0);
        const claimed = new Set<string>();
        while (after < tx.head(stream).revision) {
          const page = tx.read(stream, after);
          if (!page.entries.length) return false;
          for (const row of page.entries) {
            if (row.stream !== stream || row.type !== "allocated" || row.revision !== after + 1)
              return false;
            after = row.revision;
            const prior = decode(row.body);
            if (Option.isNone(prior)) return false;
            const old = prior.value;
            if (!pool.some((p) => matches(p, old.place)) || claimed.has(old.place.setup))
              return false;
            claimed.add(old.place.setup);
            if (key(old) === name || old.place.setup === place.setup || row.id === id) {
              if (row.id !== id || Option.isNone(saved) || !same(binding, old)) return false;
            }
          }
        }
        if (Option.isSome(saved)) {
          const row = saved.value;
          if (
            row.type !== "allocated" ||
            row.stream !== stream ||
            row.id !== id ||
            !claimed.has(place.setup) ||
            !Option.exists(decode(row.body), (old) => same(binding, old))
          )
            return false;
        } else {
          if (!issue || !clean) return false;
          const allocated = tx.append(stream, id, {
            type: "allocated",
            body: Schema.encodeSync(Binding)(binding),
          });
          if (Result.isFailure(allocated)) throw allocated.failure;
        }
        // The Ledger rolls back the whole step on a thrown refusal.
        if (issue) {
          const issued = tx.append(issue.stream, issue.id, issue.entry);
          if (Result.isFailure(issued)) throw issued.failure;
        }
        return true;
      }),
    );
    if (!ok) return yield* new NoSession();
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.withTracerEnabled(false),
);
