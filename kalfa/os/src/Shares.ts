import { isName } from "@kalfa/fabsh";
import { AgentId } from "@kalfa/identity";
import type { Transaction } from "@kalfa/ledger";
import { Clock, Effect, Equal, Result, Schema } from "effect";

import { homeGate, readersOf } from "./Access.ts";
import type { Link } from "./Connection.ts";
import { Saved, commit, current, verifyFiles, type State, type LocalOffer } from "./FileLedger.ts";
import type { Host } from "./Files.ts";
import { transaction } from "./PostLedger.ts";
import { fingerprint, type Binding } from "./RoutingLedger.ts";
import { authenticate, failure, type SendFailed } from "./Send.ts";
import { type Operation, type Outcome, Reply, type Recipient } from "./Share.ts";
import { SendDoor } from "./Tree.ts";
import { strict } from "./TreeLedger.ts";

const word = Schema.NonEmptyString;
const Choice = Schema.TaggedUnion({ share: { offer: word }, cancel: { offer: word } });
const Contribution = Schema.Struct({
  receipt: word,
  file: Saved,
  script: word,
  import: word,
  agent: AgentId,
  reference: word,
});
const waiting = { _tag: "waiting" } as const;
const ended = { _tag: "ended" } as const;
const invalid = (cause: unknown) => failure("invalid", cause);
type Step = {
  state: State;
  save: (item: LocalOffer) => void;
  read: (r: Recipient, file: Saved) => Result.Result<string, SendFailed>;
};
export function installShares(host: Host, sealed: (tx: Transaction) => State) {
  const { ledger, content, computer, senders, issuer, prepared } = host;
  const local = <A>(step: (data: Step) => Result.Result<A, SendFailed>) =>
    Effect.gen(function* () {
      if (senders.length !== 1) return yield* failure("unauthenticated");
      const proof = yield* SendDoor;
      const sentAt = yield* Clock.currentTimeMillis;
      return yield* transaction(ledger, (tx) =>
        Result.gen(function* () {
          const verified = yield* authenticate(tx, proof, computer, senders);
          const state = sealed(tx);
          const save = (item: LocalOffer) => {
            const shares = [...(state.shares ?? []).filter((o) => o.offer !== item.offer), item];
            commit(tx, content, { ...state, shares }, "share", sentAt);
          };
          const read = (r: Recipient, file: Saved) =>
            Result.gen(function* () {
              if (
                r.project !== computer.project ||
                r.issuer !== issuer ||
                r.requester !== computer.owner ||
                !Equal.equals(r.senders.at(-1), senders[0]) ||
                !isName(r.name) ||
                file.room !== "home-bin" ||
                file.name !== r.name + ".fab"
              )
                return yield* Result.fail(failure("denied"));
              const gate = homeGate(computer.owner, readersOf(r.senders));
              const checks = [gate, verified].flatMap((g) => [
                g.check(file.room, "read"),
                g.check(file.room, "write"),
              ]);
              const refusals = checks.filter(Result.isFailure);
              const denied = refusals.find((r) => r.failure.reason !== "unavailable");
              if (denied) return yield* Result.fail(failure("denied", denied.failure));
              if (refusals.length)
                return yield* Result.fail(failure("unavailable", refusals[0]!.failure));
              verifyFiles(state, content);
              const found = current(state, content, file);
              if (!found || !Equal.equals({ ...file, text: found.text }, found))
                return yield* Result.fail(failure("conflict"));
              return found.text;
            });
          return yield* step({ state, save, read });
        }),
      );
    });
  const contribution = Effect.fnUntraced(function* (input: typeof Contribution.Type) {
    const c = yield* Schema.decodeUnknownEffect(
      Contribution,
      strict,
    )(input).pipe(Effect.mapError(invalid));
    return yield* local(({ state }) => {
      const item = state.shares?.find(
        (o) =>
          typeof o.status !== "string" &&
          o.status._tag === "delivered" &&
          o.status.receipt === c.receipt,
      );
      const r = item?.recipient;
      return r &&
        c.script === r.name &&
        c.import === r.name &&
        c.reference === r.reference &&
        c.agent === r.agent.id &&
        Equal.equals(c.file, item?.file)
        ? Result.succeed([r.agent, ...r.senders] as const)
        : Result.fail(failure("denied"));
    });
  }, Effect.withTracerEnabled(false));
  const shares = (link: Link, binding: Binding) => {
    const owner = fingerprint(binding);
    const access = <A>(step: (d: Step) => Result.Result<A, SendFailed>) =>
      local((d) =>
        Equal.equals(binding, link.binding) &&
        binding.issuer === issuer &&
        binding.project === computer.project &&
        binding.grant === prepared.grant &&
        Equal.equals(binding.sender, senders[0])
          ? step(d)
          : Result.fail(failure("unauthenticated")),
      );
    const exchange = Effect.fnUntraced(function* (op: Operation) {
      const reply = yield* link
        .exchange(op)
        .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
      if (reply._tag === "failed") return yield* failure(reply.reason);
      return yield* Schema.decodeUnknownEffect(Reply, strict)(reply).pipe(Effect.mapError(invalid));
    });
    const preview = Effect.fnUntraced(function* (key: string, input: Saved) {
      const reference = yield* Schema.decodeUnknownEffect(word)(key).pipe(Effect.mapError(invalid));
      const file = yield* Schema.decodeUnknownEffect(
        Saved,
        strict,
      )(input).pipe(Effect.mapError(invalid));
      yield* access(() => Result.void);
      const reply = yield* exchange({ _tag: "openShare", reference });
      if (reply._tag !== "shareOffer") return yield* failure("unavailable");
      const { recipient: r, offer, since } = reply;
      if (reference !== r.reference) return yield* failure("conflict");
      return yield* access(({ state, save, read }) =>
        Result.gen(function* () {
          const text = yield* read(r, file);
          if (state.shares?.some((o) => o.offer === offer))
            return yield* Result.fail(failure("conflict"));
          save({
            owner,
            offer,
            since,
            recipient: r,
            file,
            comparison: fingerprint([r, file, text]),
            status: "open",
          });
          const { name, requester, room, start, role, job, session, delivery } = r;
          return {
            offer,
            file,
            text,
            name,
            requester,
            room,
            agent: r.agent.id,
            start,
            role,
            job,
            session,
            reference,
            delivery,
          };
        }),
      );
    }, Effect.withTracerEnabled(false));
    type Next = Outcome | Exclude<Operation, { _tag: "openShare" }>;
    const decide = Effect.fnUntraced(
      function* (
        offer: string,
        action: "cancel" | "share" | "lookup",
      ): Effect.fn.Return<Outcome, SendFailed, SendDoor> {
        const step = (reply?: Reply, operation?: Operation["_tag"]) =>
          access<Next>(({ state, save, read }) => {
            const item = state.shares?.find((o) => o.offer === offer && o.owner === owner);
            if (!item) return Result.fail(failure("conflict"));
            const { status, comparison, file, recipient } = item;
            if (typeof status !== "string") return Result.succeed(status);
            const finish = (result: Outcome) => {
              if (result._tag !== "waiting") save({ ...item, status: result });
              return Result.succeed(result);
            };
            if (reply?._tag === "shareResult") {
              if (reply.result._tag !== "waiting") return finish(reply.result);
              // An explicit wait proves that this attempt did not deliver. A
              // lost transfer reply must stay in settlement.
              if (status === "sending" && operation !== "transferShare")
                return Result.succeed(waiting);
              const local = read(recipient, file);
              if (Result.isFailure(local) && local.failure.reason !== "unavailable")
                return finish(ended);
              if (status === "sending") save({ ...item, status: "accepted" });
              return Result.succeed(waiting);
            }
            if (status === "sending")
              return Result.succeed(
                action === "lookup"
                  ? ({ _tag: "settleShare", offer, comparison } as const)
                  : waiting,
              );
            if (action === "lookup") return Result.succeed(waiting);
            if (action === "cancel")
              return status === "open" ? finish(ended) : Result.succeed(waiting);
            const found = read(recipient, file);
            if (Result.isFailure(found))
              return finish(found.failure.reason === "unavailable" ? waiting : ended);
            if (fingerprint([recipient, file, found.success]) !== comparison) return finish(ended);
            if (!reply) {
              if (status === "open") save({ ...item, status: "accepted" });
              return Result.succeed({ _tag: "verifyShare", offer, comparison } as const);
            }
            if (reply._tag !== "verifiedShare" || status !== "accepted")
              return Result.fail(failure("conflict"));
            save({ ...item, status: "sending" });
            return Result.succeed({
              _tag: "transferShare",
              offer,
              comparison,
              file,
              text: found.success,
            } as const);
          });
        let next = yield* step();
        while ("offer" in next) {
          const attempt = exchange(next);
          const reply = yield* next._tag === "verifyShare"
            ? attempt.pipe(
                Effect.catchTag("SendFailed", (e) =>
                  e.reason === "unavailable"
                    ? Effect.succeed(Reply.cases.shareResult.make({ result: waiting }))
                    : Effect.fail(e),
                ),
              )
            : attempt;
          if (next._tag !== "verifyShare" && reply._tag !== "shareResult")
            return yield* failure("invalid");
          next = yield* step(reply, next._tag);
        }
        return next;
      },
      Effect.catchTag("SendFailed", (e) =>
        e.reason === "unavailable" ? Effect.succeed(waiting) : Effect.fail(e),
      ),
      Effect.withTracerEnabled(false),
    );
    const choose = Effect.fnUntraced(function* (input: typeof Choice.Type) {
      const { offer, _tag } = yield* Schema.decodeUnknownEffect(
        Choice,
        strict,
      )(input).pipe(Effect.mapError(invalid));
      return yield* decide(offer, _tag);
    });
    const lookup = (offer: string) =>
      Schema.is(word)(offer) ? decide(offer, "lookup") : Effect.fail(failure("invalid"));
    return { preview, choose, lookup };
  };
  return { shares, contribution };
}
