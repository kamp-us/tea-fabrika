import type { LedgerAdmission, Revision, Transaction } from "@kalfa/ledger";
import { Brand, Context, Option, Result, Schema } from "effect";

import { Addressed } from "./addressed.ts";
import * as facts from "./facts.ts";
import { Name } from "./schemas.ts";
import { INBOX, PROCESSES } from "./streams.ts";
import { walk } from "./walk.ts";

/**
 * Program's live-name admission: an entry on `inbox/<name>` is let in only while the name is live or owed a restart, folded from
 * `processes/<name>` inside the append. A down name refuses with `down`, any other with `no process`. Any stream not under `inbox/` passes.
 * A name kept after its last restart takes only mail addressed to that start: a person may still give it another life, which reads it.
 *
 * @category services
 */
export class LiveNameAdmission extends Context.Service<
  LiveNameAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/ledger/InboxLedger.LiveNameAdmission") {}

const zero = Brand.nominal<Revision>()(0);

interface Summary {
  readonly life: facts.Life;
  readonly program: string | undefined;
  readonly unreadable: boolean;
}

const empty: Summary = { life: facts.empty, program: undefined, unreadable: false };

interface Cached {
  readonly through: Revision;
  readonly summary: Summary;
}

/** The view selects only entries typed started. Liveness reads all facts and also checks the process name. */
export const history = (mode: "view" | "live") => {
  const cache = new WeakMap<object, Map<string, Cached>>();
  const types = mode === "view" ? (["started"] as const) : facts.TYPES;
  return (name: string, tx: Transaction, prefix?: LedgerAdmission.Prefix): Summary => {
    const stream = PROCESSES + name;
    const base = prefix?.(stream);
    const committed = base?.committed ?? zero;
    const saved = base && cache.get(base.ledger)?.get(stream);
    const current = saved && saved.through <= committed ? saved : undefined;
    if (base && saved && !current) cache.get(base.ledger)?.delete(stream);
    const after = current?.through ?? zero;
    let summary = current?.summary ?? empty;
    if (tx.head(stream).revision === after) return summary;

    // Only the committed part survives a refusal or throw. A later admission can still see the draft.
    let durable = summary;
    for (const entry of walk(after, (at) => tx.read(stream, at, { types }))) {
      const fact = Option.getOrUndefined(facts.decode(entry.body));
      if (
        fact === undefined ||
        fact._tag !== entry.type ||
        (mode === "live" && !facts.accepts(summary.life, fact, name))
      ) {
        summary = { ...summary, unreadable: true };
      } else {
        summary = {
          life: facts.advance(summary.life, fact),
          program:
            entry.type === "started" && fact._tag === "started" ? fact.program : summary.program,
          unreadable: summary.unreadable,
        };
      }
      if (entry.revision <= committed) durable = summary;
    }
    if (base && committed > after) {
      const streams = cache.get(base.ledger) ?? new Map<string, Cached>();
      streams.set(stream, { through: committed, summary: durable });
      cache.set(base.ledger, streams);
    }
    return summary;
  };
};

const validName = Schema.is(Name);
const validAddress = Schema.is(Addressed);

export const liveName = (read: ReturnType<typeof history>) =>
  LiveNameAdmission.of({
    admit: (entry, tx, prefix) => {
      if (!entry.stream.startsWith(INBOX)) return Result.void;
      const name = entry.stream.slice(INBOX.length);
      if (!validName(name)) return Result.fail("no process");
      const summary = read(name, tx, prefix);
      if (summary.unreadable) return Result.fail(`the facts of ${name} do not read`);
      const { holder, fate } = summary.life;
      if (summary.life.stopping && !entry.type.startsWith("exit:"))
        return Result.fail("no process");
      if (
        entry.type === "addressed" &&
        (!validAddress(entry.body) ||
          !holder ||
          entry.body.to.id !== holder.id ||
          entry.body.to.name !== name ||
          entry.body.to.room !== holder.room ||
          entry.body.to.computer !== holder.place)
      )
        return Result.fail("no process");
      if (entry.type.startsWith("down:") && entry.type.slice(5) !== holder?.id)
        return Result.fail("no process");
      if (
        entry.type.startsWith("exit:") &&
        (fate._tag !== "live" || entry.type.slice(5) !== fate.pid)
      )
        return Result.fail("no process");
      switch (fate._tag) {
        case "live":
        case "owed":
          return Result.void;
        case "down":
          return Result.fail("down");
        case "gone":
          // Mail for this exact start waits for the life a person may still give it.
          return entry.type === "addressed" && facts.isHeld(summary.life)
            ? Result.void
            : Result.fail("no process");
      }
    },
  });
