import { child, EntryName, type Transaction } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Result, Schema } from "effect";

import { lookup } from "./BuiltProof.ts";
import { Change, ChangeResult, fail, type Start, type StartupHost } from "./Start.ts";
import { book, history, refusalOf, registration, transaction } from "./StartLedger.ts";
import { rows, strict } from "./TreeLedger.ts";

type Host = Omit<StartupHost["Service"], "relationships">;
type Registry = Effect.Success<ReturnType<Host["registry"]>>;
type Check = Parameters<Parameters<Registry["change"]>[0]["decide"]>[0];
type Book = ReturnType<typeof book>;

const prior = (saved: Book, change: Change) => {
  const answer = saved.changes.get(change.request);
  if (answer && !Equal.equals(Schema.decodeUnknownSync(Change)(answer), change))
    throw fail("conflict")();
  return answer;
};
const refuse = (tx: Transaction, saved: Book, change: Change, reason: string) => {
  const answer = ChangeResult.cases.refused.make({ ...change, reason });
  const row = tx.append("os/code", child(EntryName.make("refused"), change.request), {
    type: "code.refused",
    body: refusalOf(answer),
  });
  if (Result.isFailure(row)) throw history(row.failure);
  saved.write({ _tag: "changed", answer });
  return answer;
};

export const changeService = <H extends Host>(
  host: H,
  registry: Registry,
  allowed: (tx: Transaction, host: H, start: Start) => boolean | undefined,
) =>
  Effect.fn("os.startup.changeService")(function* (input: Change) {
    const change = yield* Schema.decodeUnknownEffect(
      Change,
      strict,
    )(input).pipe(Effect.mapError(fail("invalid")));
    const { name, id, registration: program, from, to, request } = change;
    const runner = host.ledger;
    const run = <A>(body: (tx: Transaction, saved: Book) => A) =>
      transaction(runner, (tx) => body(tx, book(tx, host)));
    const facts = ProcessLedger.streamOf(name);
    const inbox = "inbox/" + name;
    const journal = "journal/" + name + "#" + id;
    const entry = [...host.installation.entries.values(), ...(host.replacements ?? [])].find(
      (e) => e.source.registration === program && e.version === to,
    );
    const target = (tx: Transaction, saved: Book, check?: Check) => {
      const start = saved.actual.get(name);
      if (
        !start ||
        start.id !== id ||
        start.version !== from ||
        start.program !== program ||
        program.startsWith("/bin/") ||
        start.launch ||
        from === to ||
        !entry ||
        entry.plan ||
        entry.source.room !== start.room ||
        entry.declaration.needs.some(
          (n) => !start.bindings.some((b) => b.role === n.contract.role),
        ) ||
        !host.available({ head: tx.head, read: tx.read, get: tx.get }) ||
        !allowed(tx, host, { ...start, version: to })
      )
        return;
      const { life, holder, first } = registration(tx, name, id);
      if (
        holder?.id !== id ||
        holder.version !== from ||
        life.fate._tag !== "live" ||
        life.stopping ||
        !first ||
        (check && (!check.current() || life.fate.pid !== check.pid))
      )
        return;
      return first;
    };
    const answer = yield* run(
      (tx, saved) =>
        prior(saved, change) ??
        (target(tx, saved)
          ? undefined
          : refuse(tx, saved, change, "Service or replacement unavailable.")),
    );
    if (answer) return answer;

    const heads = (tx: Transaction) => ({
      facts: tx.head(facts).revision,
      journalRevision: tx.head(journal).revision,
      inboxRevision: tx.head(inbox).revision,
    });
    const decide = Effect.fnUntraced(function* (check: Check) {
      const snapshot = yield* run((tx, saved) => {
        const old = prior(saved, change);
        if (old) return;
        const first = target(tx, saved, check);
        if (!first) return;
        const open = Result.getOrThrow(rows(tx, journal)).findLast((row) => row.type === "opened");
        if (!Equal.equals(open?.body, { record: { _tag: "opened", ...check.open } })) return;
        return { first, heads: heads(tx), entries: Result.getOrThrow(rows(tx, inbox)) };
      });
      const fits =
        snapshot &&
        (yield* check.fits(snapshot.entries, snapshot.first, lookup(entry!.program, program, to)));
      return yield* run((tx, saved) => {
        if (prior(saved, change)) return "refused" as const;
        if (
          !snapshot ||
          !fits ||
          !target(tx, saved, check) ||
          !Equal.equals(heads(tx), snapshot.heads)
        ) {
          refuse(tx, saved, change, "The service or its saved work does not fit this version.");
          return "refused" as const;
        }
        const { journalRevision, inboxRevision } = snapshot.heads;
        const body = ProcessLedger.Selected.make({
          process: name,
          id,
          program,
          change: request,
          from,
          version: to,
          waits: check.waits,
          journalRevision,
          inboxRevision,
        });
        const wrote = tx.append(facts, child(EntryName.make("selected"), request), {
          type: "selected",
          body,
        });
        if (Result.isFailure(wrote)) throw history(wrote.failure);
        saved.write({ _tag: "changed", answer: ChangeResult.cases.selected.make(change) });
        return "selected" as const;
      });
    });
    // A lost append reply must never let the old writer resume after commit.
    let uncertain: unknown;
    const took = yield* registry.change({
      name,
      id,
      from,
      to,
      program: entry!.program,
      decide: (check) =>
        decide(check).pipe(
          Effect.catch(() =>
            run((_, saved) => prior(saved, change)?._tag ?? ("refused" as const)).pipe(
              Effect.catch((cause) =>
                Effect.sync(() => {
                  uncertain = cause;
                  return "park" as const;
                }),
              ),
            ),
          ),
        ),
    });
    if (uncertain) return yield* fail("unavailable")(uncertain);
    return yield* run((tx, saved) => {
      const result = prior(saved, change);
      if (result) return result;
      if (took) throw fail("unavailable")();
      return refuse(tx, saved, change, "The service is no longer running.");
    });
  });
