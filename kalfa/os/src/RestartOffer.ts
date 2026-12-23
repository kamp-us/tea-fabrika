/**
 * The restart that a member approves with a passkey, for the project's own service or its root program once it ran out
 * of its own restarts. An offer is read from the facts each time and never saved. One transaction saves the approval,
 * under one key for one failure, so two people, two links or a lost reply still give one attempt.
 */
import { ProjectId, type Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Context, Effect, Option, Redacted, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { type approvals, DecideFailed, type Proof } from "./Approval.ts";
import { Offer, type Operation, type Reply } from "./ApprovalWire.ts";
import { check, restart as words } from "./ApprovalWords.ts";
import type { ProjectHost } from "./Gateway.ts";
import { registration } from "./Pause.ts";
import { type ConnectionFailed, storage } from "./ProjectFile.ts";
import { access } from "./Read.ts";
import { approve, keyOf, memberRow, restarts, save } from "./Restart.ts";
import type { Binding } from "./RoutingLedger.ts";
import { book } from "./StartLedger.ts";
import { members, rows } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

type Name = typeof Process.Name.Type;
type Computer = Pick<ProjectHost, "project" | "root" | "place">;
type Start = ProcessLedger.Starting;
const rootName = Process.Name.make("root");

/** What a passkey signs: the exact failure, and the request of the person who asked. */
const Approval = Schema.Struct({ project: ProjectId, request: EntryId, offer: Offer });
type Approval = typeof Approval.Type;

/** A service has the id its start line got. The root program has the project's own, and no start line names it. */
const idsOf = (tx: Transaction, { project, root, place }: Computer) => {
  const { actual } = book(tx, { root, computer: { project, place } });
  return new Map([
    [rootName, root],
    ...Array.from(actual.values(), ({ name, id }) => [name, id] as const),
  ]);
};
const holderOf = (tx: Transaction, name: Name, id: typeof Process.Id.Type | undefined) => {
  if (id === undefined) return;
  const { life } = registration(tx, { name, id });
  const { holder } = life;
  return holder?.id === id && !life.closing && life.stopping === undefined
    ? { life, start: holder, last: life.started?.pid }
    : undefined;
};
const offerOf = (tx: Transaction, host: Computer, name: Name, id?: typeof Process.Id.Type) => {
  const found = holderOf(tx, name, id);
  // A room's flow is held too, and never waits for a person.
  if (!found?.last || !ProcessLedger.isHeld(found.life) || ProcessLedger.isShared(name)) return;
  const { start, last } = found;
  const ended = Option.getOrUndefined(
    tx.get(ProcessLedger.streamOf(name), child(EntryName.make("ended"), EntryId.make(last))),
  );
  if (!ended) return;
  const offer = Offer.make({
    project: host.project,
    computer: host.place,
    name,
    id: start.id,
    failed: last,
    since: ended.arrivedAt,
  });
  return { offer, start };
};
/** Every restart that waits for a member now. */
const offers = (tx: Transaction, host: Computer) =>
  Array.from(idsOf(tx, host)).flatMap(([name, id]) => {
    const found = offerOf(tx, host, name, id);
    return found && Option.isNone(tx.get(restarts, keyOf(found.start, found.offer.failed)))
      ? [found.offer]
      : [];
  });

type Asked = Extract<Operation, { readonly _tag: "restart" }>;
type Attempt = NonNullable<ReturnType<typeof memberRow>>;
type Found =
  | { readonly _tag: "attempt"; readonly row: Attempt; readonly start?: Start }
  | { readonly _tag: "offer"; readonly offer: Offer; readonly start: Start }
  | { readonly _tag: "nothing" };
/** What a request meets now: the attempt it was for, else the open offer. */
const find = (tx: Transaction, host: Computer, asked: Asked, request: EntryId): Found => {
  const saved = Result.getOrThrow(rows(tx, restarts)).flatMap((row) => memberRow(row) ?? []);
  const mine = saved.find((row) => row.by.request === request);
  if (mine) return { _tag: "attempt", row: mine };
  const { name } = asked;
  const id = idsOf(tx, host).get(name);
  const found = holderOf(tx, name, id);
  if (!found?.last) return { _tag: "nothing" };
  const { start, last } = found;
  const named = saved.find((row) => row.id === id && keyOf(start, row.failed) === asked.offer);
  if (named) return { _tag: "attempt", row: named };
  // The approval of the last life comes after the one that gave that life.
  const given = saved.findLast(
    (row) => row.id === id && (row.failed === last || row.next === last),
  );
  const open = offerOf(tx, host, name, id);
  if (open && given?.failed !== last)
    return asked.offer === undefined || asked.offer === keyOf(start, last)
      ? { _tag: "offer", ...open }
      : { _tag: "nothing" };
  return given && asked.offer === undefined
    ? { _tag: "attempt", row: given, start }
    : { _tag: "nothing" };
};

type Decided =
  | { readonly _tag: "approved"; readonly next: typeof Process.Pid.Type }
  | { readonly _tag: "same"; readonly row: Attempt }
  | { readonly _tag: "nothing" | "missing" | "mayNot" | "refused" };

type Service = Effect.Success<ReturnType<typeof approvals>>["service"];
/** What the project's computer answers a member about restarts. Only a host with an approval page makes one. */
export const restarting = (
  host: ProjectHost,
  name: string,
  { service, ledger }: { readonly service: Service; readonly ledger: Ledger["Service"] },
) => {
  const { project } = host;
  const read = <A>(f: (tx: Transaction) => A) =>
    ledger
      .transaction((tx) => ({ value: f(tx) }))
      .pipe(
        Effect.map(({ value }) => value),
        Effect.mapError(storage),
        Effect.catchDefect((defect) => Effect.fail(storage(defect))),
      );
  const list = Effect.map(
    read((tx) => offers(tx, host)),
    (open): Reply => ({ _tag: "restarts", name, offers: open }),
  );

  /** Everything is read again here: who asks, the row, the failure and any stop. Then the proof is for that very offer. */
  const decide = (
    tx: Transaction,
    sender: Sender,
    asked: Asked,
    { request, offer }: Approval,
    proof: Proof<Approval>,
    next: typeof Process.Pid.Type,
  ): Decided => {
    if (Result.isFailure(access(tx, project, [sender]))) return { _tag: "mayNot" };
    const now = find(tx, host, { ...asked, offer: keyOf(offer, offer.failed) }, request);
    if (now._tag === "nothing") return { _tag: "nothing" };
    if (now._tag === "attempt")
      return now.row.by.request === request
        ? { _tag: "approved", next: now.row.next }
        : { _tag: "same", row: now.row };
    const { start } = now;
    const present = proof.check(Result.getOrThrow(members(tx)).project, {
      project,
      request,
      offer: now.offer,
    });
    if (Result.isFailure(present)) return { _tag: "refused" };
    if (!host.executable?.(start)) return { _tag: "missing" };
    const { id, failed } = now.offer;
    const row = {
      id,
      failed,
      next,
      ...(start.version === undefined ? {} : { version: start.version }),
      by: { _tag: "member", human: present.success.human, request, proof: proof.kept },
    } as const;
    save(tx, start, row);
    approve(tx, start, row);
    return { _tag: "approved", next };
  };

  const ask = Effect.fnUntraced(function* (
    { sender }: Binding,
    asked: Asked,
    request: EntryId,
  ): Effect.fn.Return<Reply, ConnectionFailed> {
    const { name: process } = asked;
    const found = yield* read((tx) => find(tx, host, asked, request));
    if (found._tag === "attempt") {
      const { row, start } = found;
      const mine = row.by.request === request;
      // Once the work that failed is done, the attempt is over and the service just runs.
      const settled =
        start === undefined
          ? 0
          : yield* ProcessLedger.settled(ledger, start).pipe(Effect.mapError(storage));
      if (settled > row.position) return { _tag: "noRestart", name: process, reason: "nothing" };
      const { by, at, next } = row;
      return { _tag: "restarted", name: process, human: by.human, at, next, mine };
    }
    if (found._tag === "nothing") return { _tag: "noRestart", name: process, reason: "nothing" };
    const { offer, start } = found;
    if (!host.executable?.(start)) return { _tag: "noRestart", name: process, reason: "missing" };
    const { runner } = yield* Effect.scoped(
      stamped(Context.make(Ledger, ledger), [sender], host.build),
    );
    const next = Process.Pid.make(SecureRandom.uuidV4Unsafe());
    const value: Approval = { project, request, offer };
    const opened = yield* Effect.result(
      service.open({
        human: sender.actsFor,
        stream: restarts,
        id: keyOf(offer, offer.failed),
        schema: Approval,
        value,
        words: () => words.words(name, offer),
        decide: (proof) =>
          runner
            .transaction((tx) => ({
              answer: decide(tx, sender, asked, value, proof, next),
            }))
            .pipe(
              Effect.flatMap(({ answer }) =>
                Effect.map(Clock.currentTimeMillis, (now) => ({ answer, now })),
              ),
              Effect.catchDefect((defect) => Effect.fail(defect)),
              Effect.mapError((cause) => new DecideFailed({ cause: Redacted.make(cause) })),
            ),
        result: ({ answer, now }) => {
          if (answer._tag === "approved") return words.approved(process, answer.next);
          if (answer._tag === "same") {
            const { by, at, next } = answer.row;
            return words.same(process, by.human, now - at, next);
          }
          return answer._tag === "refused" ? check.refused : words[answer._tag](process);
        },
      }),
    );
    if (Result.isFailure(opened))
      return opened.failure.reason === "noPasskey"
        ? { _tag: "noPasskey" }
        : yield* storage(opened.failure);
    return { _tag: "restartPage", name, offer, ...opened.success };
  });
  return { list, ask };
};
