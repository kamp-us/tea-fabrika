/**
 * A person's passkeys, on the project's side: who may add one, the two steps that add it, and an approval that only
 * checks that it works. The prompt's side is `PasskeyPrompt.ts`.
 */
import {
  Change,
  type HumanId,
  type KeyId,
  Presence,
  type Project,
  ProjectId,
  Signed,
} from "@kalfa/identity";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Context, Duration, Effect, Equal, Option, Result, Schema, type Scope } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import {
  type Approvable,
  approvals,
  DecideFailed,
  type Options,
  type Pages,
  passkeysOf,
  type Proof,
} from "./Approval.ts";
import { May, Operation, type Reply } from "./ApprovalWire.ts";
import { check, endings, typeCode, unusable, visible } from "./ApprovalWords.ts";
import type { ProjectHost } from "./Gateway.ts";
import { ConnectionFailed, storage } from "./ProjectFile.ts";
import { access } from "./Read.ts";
import { noWayBack } from "./Requests.ts";
import { restarting } from "./RestartOffer.ts";
import type { Binding, Outcome } from "./RoutingLedger.ts";
import { keyOf } from "./Send.ts";
import { submitSigned } from "./SignedChange.ts";
import { members } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

/**
 * The one rule for who may add a first passkey. Identity's own check still decides last. A passkey that was removed
 * counts too, until the person starts over.
 */
const mayAdd = (project: Project, human: HumanId): May => {
  const joins = Option.map(project.human(human), ({ joins }) => joins.length);
  const own = project.keys.filter((key) => key.human === human);
  if (!own.some((key) => key.kind === "human" && key.state._tag === "in"))
    return May.cases.no.make({ reason: "notMember" });
  return own.some((key) => key.kind === "passkey" && Option.contains(joins, key.join))
    ? May.cases.no.make({ reason: "held" })
    : May.cases.yes.make({});
};

export interface PageOptions extends Omit<Options, "project"> {
  readonly mayAdd?: typeof mayAdd;
}
/** The rows of `kalfa passkey check`: one for each approval that worked. */
const checks = "os/passkey-checks";
const Check = Schema.Struct({ project: ProjectId, request: EntryId });
const registration = Schema.toEquivalence(Presence.Registration);
interface Proposal {
  readonly by: KeyId;
  readonly code: string;
  made?: Presence.Registered;
}

/** The same host, answering what a laptop asks about passkeys, and the pages it opens. */
export const withPage = Effect.fnUntraced(function* (
  host: ProjectHost,
  options: PageOptions,
): Effect.fn.Return<{ readonly host: ProjectHost; readonly pages: Pages }, never, Scope.Scope> {
  const { ledger, policy } = options;
  const { project } = host;
  const name = visible(options.name);
  const rule = options.mayAdd ?? mayAdd;
  const scope = yield* Effect.scope;
  const random = yield* SecureRandom.SecureRandom.pipe(Effect.provide(SecureRandom.layerWebCrypto));
  const { service, pages, open, look } = yield* approvals({ ...options, project });
  const restarts = restarting(host, name, { service, ledger });
  const adding = endings(false, Duration.toMillis(options.wait));
  /** What each open request to add a passkey led to. The id holds the computer that asked, so only it can finish. */
  const proposals = new Map<EntryId, Proposal>();

  const read = ledger
    .transaction((tx) => members(tx))
    .pipe(Effect.flatMap(Effect.fromResult), Effect.mapError(storage));
  const own = Effect.fnUntraced(function* (human: HumanId) {
    const state = yield* read;
    const keys = passkeysOf(state, human);
    return {
      keys,
      may: rule(state.project, human),
      shown: { name, keys: keys.map(({ added, in: live }) => ({ added, in: live })) },
    };
  });

  const add = Effect.fnUntraced(function* (
    { sender }: Binding,
    id: EntryId,
  ): Effect.fn.Return<Reply, ConnectionFailed> {
    const { may, shown } = yield* own(sender.actsFor);
    if (May.guards.no(may)) return { _tag: "cannotAdd", may, ...shown };
    // A new id each time: with a fixed one, a second try could replace the passkey the project just took.
    const user = Base64Url.encode(yield* random.randomBytes(32));
    const challenge = Base64Url.encode(yield* random.randomBytes(32));
    const opened = yield* open({
      human: sender.actsFor,
      request: id,
      stream: "os/passkeys",
      id,
      body: "",
      added: [],
      endings: adding,
      view: () => ({
        kind: "add",
        name,
        rpId: policy.rpId,
        challenge,
        user: { id: user, name: visible(sender.actsFor) },
      }),
      act: (payload, code) =>
        Option.map(Schema.decodeUnknownOption(Presence.RegistrationResponse)(payload), (answer) =>
          Effect.sync(() => {
            const made = Presence.registered(policy, challenge, answer);
            if (Result.isFailure(made)) return unusable;
            const proposal = proposals.get(id);
            if (proposal) proposal.made = made.success;
            // No prompt hears this line, as `state` says.
            return { page: { ...typeCode, code }, line: adding.closed.line };
          }),
        ),
    }).pipe(Effect.option);
    if (Option.isNone(opened)) return { _tag: "gone" };
    const { link, until, code } = opened.value;
    if (!proposals.has(id)) {
      proposals.set(id, { by: sender.key, code });
      // As long as the page's own ending is kept.
      yield* Effect.sleep(Duration.times(options.wait, 2)).pipe(
        Effect.andThen(Effect.sync(() => proposals.delete(id))),
        Effect.forkIn(scope),
      );
    }
    return { _tag: "addPage", link, until };
  });

  const state = Effect.fnUntraced(function* (human: HumanId, id: EntryId): Effect.fn.Return<Reply> {
    const now = yield* look(human, id);
    if (now._tag === "waiting" || now._tag === "gone") return { _tag: now._tag } as const;
    // The page did its part, and the prompt still has to type the code.
    if (proposals.get(id)?.made) return { _tag: "waiting" } as const;
    // Its grant was taken, or it was forgotten. The laptop knows whether it sent one, and asks about that.
    if (now.told.page.code) return { _tag: "gone" } as const;
    return {
      _tag: "over",
      line: now.told.line,
      ...(now._tag === "unknown" ? { unknown: true as const } : {}),
    } as const;
  });

  const trade = Effect.fnUntraced(function* ({ sender }: Binding, id: EntryId, code: string) {
    const proposal = proposals.get(id);
    if (!proposal) return { _tag: "gone" } as const;
    if (!proposal.made) return yield* state(sender.actsFor, id);
    if (proposal.code !== code) return { _tag: "wrongCode" } as const;
    return { _tag: "registered", ...proposal.made } as const;
  });

  /** A grant is taken once, for a passkey this computer's own page made, signed by this computer's own device. */
  const grant = Effect.fnUntraced(function* (
    binding: Binding,
    text: string,
  ): Effect.fn.Return<Reply, ConnectionFailed> {
    const { sender } = binding;
    const human = sender.actsFor;
    const gone = { _tag: "gone" } as const;
    const signed = Option.getOrUndefined(Schema.decodeUnknownOption(Signed.Json)(text));
    const change = signed && Option.getOrUndefined(Result.getSuccess(Change.read(signed.body)));
    if (
      !signed ||
      signed.key !== (yield* host.prepared(sender.key)).author ||
      change?._tag !== "granted" ||
      change.kind !== "passkey" ||
      change.project !== project
    )
      return gone;
    const saved = Effect.map(own(human), ({ keys }) => keys.find(({ key }) => key === change.key));
    const answer = ({ added }: { readonly added: number }) =>
      ({ _tag: "granted", human, added }) as const;
    const made = Array.from(proposals).find(
      ([, { by, made }]) =>
        by === sender.key &&
        made?.key === change.key &&
        change.passkey !== undefined &&
        registration(made.passkey, change.passkey),
    );
    // With no page open for it, the only good answer is a grant that was already taken, for a reply that was lost.
    const kept = yield* saved;
    if (kept?.in) return answer(kept);
    if (!made) return gone;
    const { may, shown } = yield* own(human);
    if (May.guards.no(may)) return { _tag: "cannotAdd", may, ...shown };
    const submitted = yield* Effect.result(submitSigned(ledger, binding, signed));
    if (Result.isFailure(submitted)) {
      if (submitted.failure.reason !== "access") return yield* submitted.failure;
      // Another of this person's computers may have been first.
      const now = yield* own(human);
      return May.guards.no(now.may)
        ? { _tag: "cannotAdd", may: now.may, ...now.shown }
        : yield* submitted.failure;
    }
    proposals.delete(made[0]);
    const now = yield* saved;
    return now ? answer(now) : yield* storage();
  });

  const approved = (tx: Pick<Transaction, "get">, id: EntryId) => Option.isSome(tx.get(checks, id));
  const checked = (id: EntryId) =>
    ledger.transaction((tx) => approved(tx, id)).pipe(Effect.mapError(storage));
  const passes = { _tag: "over", line: check.approved.line } as const;
  const ask = Effect.fnUntraced(function* (
    { sender }: Binding,
    id: EntryId,
  ): Effect.fn.Return<Reply, ConnectionFailed> {
    if (yield* checked(id)) return passes;
    const { runner } = yield* Effect.scoped(
      stamped(Context.make(Ledger, ledger), [sender], host.build),
    );
    const value = { project, request: id } satisfies Approvable;
    const decide = (proof: Proof<Approvable>) =>
      runner
        .transaction((tx) =>
          Result.gen(function* () {
            if (approved(tx, id)) return "approved" as const;
            if (Result.isFailure(access(tx, project, [sender]))) return "notMember" as const;
            const now = yield* members(tx);
            if (Result.isFailure(proof.check(now.project, value))) return "refused" as const;
            yield* tx.append(checks, id, {
              type: "checked",
              body: { human: sender.actsFor, request: id, proof: proof.kept },
            });
            return "approved" as const;
          }),
        )
        .pipe(
          Effect.flatMap(Effect.fromResult),
          Effect.mapError((cause) => new DecideFailed({ cause: storage(cause).cause! })),
        );
    const opened = yield* Effect.result(
      service.open({
        human: sender.actsFor,
        stream: checks,
        id,
        schema: Check,
        value,
        words: () => check.words,
        decide,
        result: (answer) => check[answer],
      }),
    );
    if (Result.isFailure(opened))
      return opened.failure.reason === "noPasskey"
        ? { _tag: "noPasskey" }
        : yield* storage(opened.failure);
    return { _tag: "checkPage", name, ...opened.success };
  });
  const see = Effect.fnUntraced(function* (
    { sender }: Binding,
    id: EntryId,
  ): Effect.fn.Return<Reply, ConnectionFailed> {
    const now = yield* state(sender.actsFor, id);
    const lost = now._tag === "gone" || (now._tag === "over" && now.unknown);
    return lost && (yield* checked(id)) ? passes : now;
  });

  const answer = Effect.fnUntraced(function* (
    binding: Binding,
    op: Operation,
  ): Effect.fn.Return<Reply, ConnectionFailed> {
    // A removed computer may still hold a connection.
    if (!Equal.equals(yield* host.current(binding.sender.key), binding))
      return yield* new ConnectionFailed({ reason: "access" });
    const id = (request: Program.DeliveryId) => keyOf({ issuer: binding.issuer, local: request });
    switch (op._tag) {
      case "passkeys": {
        const { may, shown } = yield* own(binding.sender.actsFor);
        return { _tag: "passkeys", may, ...shown };
      }
      case "addPasskey":
        return yield* add(binding, id(op.request));
      case "newPasskey":
        return yield* trade(binding, id(op.request), op.code);
      case "grantPasskey":
        return yield* grant(binding, op.signed);
      case "checkPasskey":
        return yield* ask(binding, id(op.request));
      case "lookPasskey":
        return yield* see(binding, id(op.request));
      case "restarts":
        return yield* restarts.list;
      case "restart":
        return yield* restarts.ask(binding, op, id(op.request));
    }
  });
  /** Here a member can approve a restart, so `ps` says that instead. */
  const offered = (outcome: Outcome): Outcome =>
    outcome._tag === "requests"
      ? {
          ...outcome,
          snapshot: {
            ...outcome.snapshot,
            jobs: outcome.snapshot.jobs.map((job) =>
              job.next === noWayBack ? { ...job, next: "restart" } : job,
            ),
          },
        }
      : outcome;
  return {
    pages,
    host: {
      ...host,
      exchange: (binding, op) =>
        Schema.is(Operation)(op)
          ? answer(binding, op).pipe(
              Effect.catch(({ reason }) =>
                Effect.succeed(
                  reason === "storage"
                    ? ({ _tag: "busy" } as const)
                    : ({ _tag: "failed", reason: "unauthenticated" } as const),
                ),
              ),
            )
          : Effect.map(host.exchange(binding, op), offered),
    },
  };
});
