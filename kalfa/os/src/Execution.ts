import type { ProjectId } from "@kalfa/identity";
import { STREAM } from "@kalfa/identity/ledger";
import {
  child,
  EntryId,
  EntryName,
  type Ledger,
  type Placed,
  type Refusal,
  type Revision,
  RevisionConflict,
  type Transaction,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schedule, Schema } from "effect";

import { pauses, registration, waiting } from "./Pause.ts";
import { access } from "./Read.ts";
import { deliveryOf, evidence, failure, keyOf, stamp } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
type Guard = ReturnType<ProcessLedger.InstallationGuard["forJob"]>;
type Scope = { project: ProjectId; computer: typeof Process.Place.Type };
type Job = Guard["owner"];
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const refusal = "os/refusals";
const handoffs = "os/handoffs";
const address = Schema.decodeUnknownSync(ProcessLedger.Addressed, strict);

// An unreadable entry must keep its place. Never advance the cursor on a failed proof.
const checked = <A, E>(read: Effect.Effect<A, E>) =>
  read.pipe(
    Effect.catchDefect((cause) => Effect.fail(cause)),
    Effect.tapError(() => ProcessLedger.parked),
    Effect.retry(Schedule.spaced(recheck)),
    Effect.orDie,
  );

export const wake = (ledger: Ledger["Service"], after: Revision) =>
  Effect.andThen(
    ProcessLedger.parked,
    ledger.wait(pauses, after).pipe(Effect.timeoutOption(recheck), checked, Effect.asVoid),
  );

/** The wait happens after the transaction. Only the retry decides whether the job can proceed. */
export function guardFor(
  ledger: Ledger["Service"],
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  root: Id,
): ProcessLedger.InstallationGuard {
  const scope = { project: computer.project, computer: computer.place };
  const forJob: ProcessLedger.InstallationGuard["forJob"] = (job, parked) => {
    const wait = (after: Revision) => wake(ledger, after);
    // An init has no Step. Its authority comes from the exact saved start, even on a different opener.
    function initial(owner: Job, before = Infinity): Effect.Effect<Program.Metadata | undefined> {
      return ledger
        .transaction((tx) => {
          const row = Option.getOrThrow(
            tx.get(ProcessLedger.streamOf(owner.name), EntryId.make("starting:" + owner.id)),
          );
          const { original } = registration(tx, owner);
          if (
            !original ||
            row.position >= before ||
            row.type !== "starting" ||
            !Equal.equals(row.body, original) ||
            !Equal.equals(row.metadata.writer, { _tag: "runner" })
          )
            throw new Error("invalid initial authority");
          const source = row.metadata.initiator;
          if (source !== undefined)
            return { resolve: Effect.succeed(Schema.decodeUnknownSync(Program.Metadata)(source)) };
          const { parent, request } = original;
          if (parent?.id && (parent.process !== "root" || parent.id !== root)) {
            const name = Process.Name.make(parent.process);
            const { id } = parent;
            return {
              resolve: ProcessLedger.childOrigin(tx, name, id, request).pipe(
                Effect.flatMap((value) =>
                  value === "init" ? initial({ name, id }, row.position) : Effect.succeed(value),
                ),
              ),
            };
          }
          return {
            resolve: Effect.succeed(
              tx.head(STREAM).revision === 0 ? { ...row.metadata, delegated: true } : row.metadata,
            ),
          };
        })
        .pipe(
          Effect.flatMap(({ resolve }) => resolve),
          checked,
        );
    }
    const timer: Guard["timer"] = (origin) =>
      origin.pipe(
        Effect.flatMap((source) => (source === "init" ? initial(job) : Effect.succeed(source))),
        Effect.flatMap((source) =>
          source && Option.isSome(stamp(source.identity))
            ? Effect.succeed(source)
            : Effect.fail(failure("unavailable", new Error("missing timer authority"))),
        ),
        checked,
      );
    const loop = Effect.fnUntraced(function* <A = never>(
      attempt: (tx: Transaction) => boolean | Revision,
      receive?: (after: Revision) => Effect.Effect<A | undefined>,
    ) {
      for (;;) {
        const result = yield* ledger.transaction(attempt).pipe(checked);
        if (typeof result === "boolean") return result;
        if (!receive) yield* wait(result);
        else {
          const reply = yield* receive(result);
          if (reply !== undefined) return reply;
        }
      }
    });
    const input: Guard["input"] = Effect.fnUntraced(function* (message, outstanding) {
      const { id, inbox, metadata } = message;
      const stream = InboxLedger.streamOf(job.name);
      const receive =
        outstanding &&
        Effect.fnUntraced(function* (after: Revision) {
          // Only a matching answer may overtake held work. The same draft pins the inbox wake.
          const page = yield* ledger
            .transaction((tx) => {
              for (const mail of Result.getOrThrow(rows(tx, stream))) {
                if (mail.revision <= outstanding.after || mail.type !== "addressed") continue;
                const route = address(mail.body);
                if (
                  route.to.id !== job.id ||
                  route.to.name !== job.name ||
                  !outstanding.matches(route.message)
                )
                  continue;
                return {
                  route,
                  reply: {
                    id: Program.DeliveryId.make(mail.id),
                    metadata: mail.metadata,
                    message: route.message,
                  },
                };
              }
              return { revision: tx.head(stream).revision };
            })
            .pipe(checked);
          if (page.reply) {
            yield* deliveryOf(ledger, page.route, page.reply, page.reply.message, computer).pipe(
              checked,
            );
            return page.reply;
          }
          yield* Effect.raceFirst(wait(after), ledger.wait(stream, page.revision).pipe(checked));
        });
      const check = (attempt: (tx: Transaction) => boolean | Revision) => loop(attempt, receive);
      if (inbox === undefined)
        return yield* check(
          (tx) => waiting(tx, job, scope, root) ?? allowed(tx, job, scope, metadata),
        );
      const key = EntryId.make(id);
      const mail = yield* ledger
        .transaction((tx) => Option.getOrThrow(tx.get(stream, key)))
        .pipe(checked);
      if (mail.type !== "addressed")
        return yield* check(
          (tx) => waiting(tx, job, scope, root) ?? allowed(tx, job, scope, metadata),
        );
      const route = address(mail.body);
      yield* deliveryOf(ledger, route, message, message.message, computer).pipe(checked);
      return yield* check((tx) => {
        const { send, to } = route;
        const receipt = keyOf(send);
        const record = evidence(tx, Option.getOrThrow(tx.get("os/sends", receipt)));
        const { decision } = record.saved;
        const current = Option.getOrThrow(tx.get(stream, key));
        if (
          to.id !== job.id ||
          to.name !== job.name ||
          decision._tag !== "accepted" ||
          decision.revision !== inbox ||
          !Equal.equals(current, mail) ||
          !Equal.equals(current.metadata, metadata) ||
          !Equal.equals(current.metadata.writer, { _tag: "runner" })
        )
          throw new Error("invalid input receipt");
        const refused = Option.getOrUndefined(tx.get(refusal, receipt));
        const body = { send, to, entry: key, revision: inbox, reason: "denied" };
        if (refused) {
          if (
            refused.type !== "refused" ||
            !Equal.equals(refused.body, body) ||
            !Equal.equals(refused.metadata.writer, { _tag: "runner" })
          )
            throw new Error("invalid refusal");
          return false;
        }
        const after = waiting(tx, job, scope, root);
        if (typeof after === "number") return after;
        if (after !== false && allowed(tx, job, scope, metadata)) return true;
        Result.getOrThrow(tx.append(refusal, receipt, { type: "refused", body }));
        return false;
      });
    });
    const handoff: Guard["handoff"] = (work, metadata) =>
      loop((tx) => {
        const key = child(EntryName.make(job.id), EntryId.make(work.key));
        const prior = Option.getOrUndefined(tx.get(handoffs, key));
        const { id, tool, params, use, token } = work;
        const original =
          metadata ??
          Option.getOrThrow(tx.get(InboxLedger.streamOf(job.name), EntryId.make(id))).metadata;
        const body = {
          job: { ...job },
          ...scope,
          source: original,
          id,
          tool,
          params,
          use,
          key: work.key,
          ...(token ? { token } : {}),
        };
        if (prior) {
          if (
            prior.type !== "admitted" ||
            !Equal.equals(prior.body, body) ||
            !Equal.equals(prior.metadata.writer, { _tag: "runner" })
          )
            throw new Error("handoff changed during replay");
          return true;
        }
        const after = waiting(tx, job, scope, root);
        if (after !== undefined) return after;

        if (!allowed(tx, job, scope, original)) return false;
        Result.getOrThrow(tx.append(handoffs, key, { type: "admitted", body }));
        return true;
      });
    const retry: Guard["retry"] = (metadata) =>
      loop((tx) => waiting(tx, job, scope, root) ?? allowed(tx, job, scope, metadata));
    return { owner: job, timer, input, handoff, retry, parked };
  };
  const claim: ProcessLedger.InstallationGuard["claim"] = (
    job,
    stream,
    key,
    entry,
    expected,
    metadata,
  ) =>
    ledger
      .transaction<
        Result.Result<Placed | "denied" | { _tag: "waiting"; wake: Effect.Effect<void> }, Refusal>
      >((tx) => {
        const actual = tx.head(stream).revision;
        if (actual !== expected) return Result.fail(new RevisionConflict({ expected, actual }));
        const after = waiting(tx, job, scope, root);
        if (after === false) return Result.succeed("denied");
        if (after !== undefined)
          return Result.succeed({ _tag: "waiting", wake: wake(ledger, after) });
        if (!metadata || !allowed(tx, job, scope, metadata)) return Result.succeed("denied");
        return tx.append(stream, key, {
          ...entry,
          metadata: { ...entry.metadata, initiator: metadata },
        });
      })
      .pipe(Effect.flatMap(Effect.fromResult));
  return { forJob, claim };
}

function allowed(tx: Transaction, job: Job, scope: Scope, metadata: Program.Metadata) {
  const { holder } = registration(tx, job);
  if (!holder?.room || holder.id !== job.id) return false;
  const senders = Option.getOrUndefined(stamp(metadata.identity))?.senders;
  // A stand-alone installation can delegate its door to another membership provider.
  if (tx.head(STREAM).revision === 0)
    return (
      metadata.delegated === true && Equal.equals(metadata.writer, { _tag: "runner" }) && !!senders
    );
  if (!senders) return false;
  const current = access(tx, scope.project, senders);
  if (Result.isFailure(current)) {
    if (current.failure.reason === "unavailable") throw current.failure;
    return false;
  }
  return Result.isSuccess(current.success.gate.check(holder.room, "use"));
}
