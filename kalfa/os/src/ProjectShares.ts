import { isName } from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Saved } from "./FileLedger.ts";
import { continuity } from "./MentionAccess.ts";
import type { PrivateRows } from "./PostContent.ts";
import { transaction } from "./PostLedger.ts";
import { Binding, fingerprint } from "./RoutingLedger.ts";
import { failure, type SendFailed } from "./Send.ts";
import { Offer, type Operation, type Outcome, Recipient, type Reply } from "./Share.ts";
import { stream as tree, rows, strict } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

const stream = "os/shares";
const key = "shares/state";
const Target = Schema.Struct({
  agent: Sender.cases.agent,
  start: Process.Id,
  room: Schema.NonEmptyString,
  requires: Schema.Array(Schema.NonEmptyString),
});
type Target = typeof Target.Type;
type Live = { readonly active: () => boolean; readonly value: Recipient };
type Provider = (reference: string) => Effect.Effect<Live | undefined>;
const Delivery = Schema.Struct({
  ...Offer.fields,
  binding: Binding,
  target: Target,
  comparison: Schema.optionalKey(Schema.NonEmptyString),
  result: Schema.optionalKey(
    Schema.Union([
      Schema.TaggedStruct("ended", {}),
      Schema.TaggedStruct("delivered", { receipt: Schema.NonEmptyString }),
    ]),
  ),
  copy: Schema.optionalKey(Schema.Struct({ file: Saved, text: Schema.String })),
});
type Delivery = typeof Delivery.Type;
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ offers: Schema.Array(Delivery), seal: Schema.String })),
  strict,
);
const comparison = (r: Recipient, file: Saved, text: string) => fingerprint([r, file, text]);
const answer = (result: Outcome): Reply => ({ _tag: "shareResult", result });
const waiting = answer({ _tag: "waiting" });
const ended = { _tag: "ended" } as const;
const check = (binding: Binding, r: Recipient) =>
  r.project === binding.project &&
  r.issuer === binding.issuer &&
  r.requester === binding.sender.actsFor &&
  Equal.equals(r.senders.at(-1), binding.sender) &&
  isName(r.name);
const random = () => SecureRandom.uuidV4Unsafe();
function book(tx: Transaction, content: PrivateRows) {
  const facts = Result.getOrThrow(rows(tx, stream));
  const previous = facts.map((f) => [f.id, f.type, f.position, f.metadata.identity ?? null]);
  const saved = content.get(key);
  const { offers, seal } =
    !saved && !facts.length ? { offers: [], seal: undefined } : decode(saved);
  const broken = () => {
    throw new Error("damaged private delivery");
  };
  if (
    (saved !== undefined && (!facts.length || seal !== fingerprint([offers, previous]))) ||
    new Set(offers.map((o) => o.offer)).size !== offers.length
  )
    broken();
  const owners = new Map(offers.map((o) => [o.offer, o]));
  for (const fact of facts) {
    const item =
      owners.get(fact.id) ??
      offers.find((o) => o.result?._tag === "delivered" && o.result.receipt === fact.id);
    if (
      !Equal.equals(fact.metadata.writer, { _tag: "runner" }) ||
      !Equal.equals(fact.body, {}) ||
      (item &&
        !Equal.equals(fact.metadata.identity, { _tag: "stamped", senders: [item.binding.sender] }))
    )
      broken();
  }
  for (const o of offers) {
    const { recipient: r, copy, result } = o;
    if (
      !check(o.binding, r) ||
      !facts.some((f) => f.position === o.since && f.id === o.offer && f.type === "offered") ||
      (result?._tag === "delivered" &&
        !facts.some(
          (f) => f.id === result.receipt && f.type === "delivered" && f.position > o.since,
        )) ||
      (copy &&
        (result?._tag !== "delivered" || o.comparison !== comparison(r, copy.file, copy.text)))
    )
      broken();
  }
  // Only the opaque event id and the authenticated laptop stamp are public.
  const save = (
    binding: Binding,
    type: string,
    id: string,
    update: (position: typeof Offer.Type.since) => Delivery,
  ) =>
    content.stage((draft) => {
      const { position } = Result.getOrThrow(
        tx.append(stream, EntryId.make(id), { type, body: {} }),
      );
      const next = update(position);
      const items = [...offers.filter((o) => o.offer !== next.offer), next];
      const after = [
        ...previous,
        [id, type, position, { _tag: "stamped", senders: [binding.sender] }],
      ];
      if (saved) draft.remove(key);
      draft.put(key, JSON.stringify({ offers: items, seal: fingerprint([items, after]) }));
      return next;
    });
  return { offers, save };
}

export function projectShares(
  ledger: Ledger["Service"],
  place: typeof Process.Place.Type,
  content: PrivateRows,
  host?: Schema.Json,
) {
  const writer = (binding: Binding) =>
    Effect.scoped(stamped(Context.make(Ledger, ledger), [binding.sender], host));
  let installed:
    | { provider: Provider; targets: readonly Target[]; pending: () => readonly string[] }
    | undefined;
  const locate = Effect.fnUntraced(function* (reference: string) {
    if (!installed) return;
    const live = yield* installed.provider(reference);
    if (!live) return;
    const value = yield* Schema.decodeUnknownEffect(
      Recipient,
      strict,
    )(live.value).pipe(Effect.mapError((cause) => failure("invalid", cause)));
    if (value.reference !== reference || !live.active()) return;
    return { value, active: live.active };
  });
  const verify = (tx: Transaction, r: Recipient, target: Target, since: number) => {
    const name = Process.Name.make(r.agent.actsFor + "/" + r.agent.name);
    const to = { name, room: target.room, computer: place, id: r.start };
    const result = continuity(
      tx,
      { project: r.project, room: r.room, senders: [r.agent, ...r.senders] },
      since,
      to,
      { _tag: "agent", agent: r.agent, room: target.room, requires: target.requires },
      true,
    );
    if (result === "denied") return result;
    const registration = Result.getOrThrow(ProcessLedger.registration(tx, name, r.start));
    const original = registration.original;
    const starts = registration.starts.filter(({ start }) => start.id === r.start);
    const entry = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(name))).find(
      (row) => row.position === starts[0]?.position,
    );
    if (starts.length !== 1 || !entry || !Equal.equals(entry.metadata.writer, { _tag: "runner" }))
      return "waiting";
    if (!original) return "waiting";
    if (
      original.place !== place ||
      original.program !== "agent" ||
      registration.holder?.id !== r.start ||
      registration.life.closing ||
      registration.life.fate._tag !== "live"
    )
      return "denied";
    return result;
  };
  const exchange = Effect.fnUntraced(function* (
    binding: Binding,
    op: Operation,
  ): Effect.fn.Return<Reply, SendFailed> {
    const { runner } = yield* writer(binding);
    if (op._tag === "pendingShares") {
      const live: Live[] = [];
      for (const reference of installed?.pending() ?? []) {
        const found = yield* locate(reference);
        if (found && found.value.room === op.room && check(binding, found.value)) live.push(found);
      }
      return yield* transaction(runner, (tx) => {
        const requests = live.flatMap(({ active, value: r }) => {
          const targets = installed?.targets.filter(
            (t) => t.start === r.start && Equal.equals(t.agent, r.agent),
          );
          return active() &&
            targets?.length === 1 &&
            verify(tx, r, targets[0]!, Infinity) === "allowed"
            ? [r]
            : [];
        });
        return Result.succeed({ _tag: "pendingShares", requests } as const);
      });
    }
    const open = op._tag === "openShare";
    const prior = open
      ? undefined
      : yield* transaction(runner, (tx) =>
          Result.succeed(book(tx, content).offers.find((o) => o.offer === op.offer)),
        );
    if (!open && (!prior || !Equal.equals(prior.binding, binding))) return yield* failure("denied");
    const live =
      op._tag === "settleShare" || prior?.result
        ? undefined
        : yield* locate(open ? op.reference : prior!.recipient.reference);
    return yield* transaction<Reply>(runner, (tx) =>
      Result.gen(function* () {
        const { offers, save } = book(tx, content);
        if (op._tag === "openShare") {
          if (!live?.active()) return waiting;
          const recipient = live.value;
          if (!check(binding, recipient)) return yield* Result.fail(failure("denied"));
          const targets = installed?.targets.filter(
            (t) => t.start === recipient.start && Equal.equals(t.agent, recipient.agent),
          );
          if (targets?.length !== 1) return waiting;
          const target = targets[0]!;
          const allowed = verify(tx, recipient, target, Infinity);
          if (allowed !== "allowed") return allowed === "waiting" ? waiting : answer(ended);
          const offer = random();
          const { since } = save(binding, "offered", offer, (since) => ({
            binding,
            offer,
            target,
            recipient,
            since,
          }));
          return { _tag: "shareOffer", recipient, since, offer } as const;
        }
        const row = offers.find((o) => o.offer === op.offer);
        if (!row || !Equal.equals(row.binding, binding))
          return yield* Result.fail(failure("denied"));
        const { comparison: hash, recipient, target, result, since } = row;
        if (
          (hash && hash !== op.comparison) ||
          (op._tag === "transferShare" &&
            (!hash ||
              !Schema.is(Saved)(op.file) ||
              op.file.room !== "home-bin" ||
              op.file.name !== recipient.name + ".fab" ||
              comparison(recipient, op.file, op.text) !== hash))
        )
          return yield* Result.fail(failure("conflict"));
        if (result) return answer(result);
        const end = () => {
          save(binding, "ended", random(), () => ({
            ...row,
            result: ended,
            comparison: op.comparison,
          }));
          return answer(ended);
        };
        const previous = offers.find(
          (o) =>
            o.comparison === op.comparison &&
            o.result?._tag === "delivered" &&
            Equal.equals(o.binding, binding) &&
            Equal.equals(o.recipient, recipient),
        );
        if (op._tag === "settleShare") return previous?.result ? answer(previous.result) : end();
        const allowed = verify(tx, recipient, target, since);
        if (allowed === "denied" || (live && !Equal.equals(recipient, live.value))) return end();
        if (
          allowed === "waiting" ||
          !live?.active() ||
          !installed?.targets.some((t) => Equal.equals(t, target))
        )
          return waiting;
        if (previous?.result) return answer(previous.result);
        if (op._tag === "verifyShare") {
          if (!hash)
            save(binding, "verified", random(), () => ({ ...row, comparison: op.comparison }));
          return { _tag: "verifiedShare" } as const;
        }
        const file = Schema.decodeUnknownSync(Saved, strict)(op.file);
        const receipt = random();
        const decision = { _tag: "delivered", receipt } as const;
        save(binding, "delivered", receipt, () => ({
          ...row,
          result: decision,
          copy: { file, text: op.text },
        }));
        return answer(decision);
      }),
    );
  }, Effect.withTracerEnabled(false));
  // Only proven loss can retire an unclaimed copy. Absence of the
  // installer or the live handle is insufficient evidence.
  const collect = Effect.fnUntraced(function* (
    match: Pick<Delivery, "offer" | "binding">,
    live?: Live,
  ) {
    const { runner } = yield* writer(match.binding);
    return yield* transaction(runner, (tx) => {
      const { offers, save } = book(tx, content);
      const item = offers.find((o) => o.offer === match.offer);
      if (
        !item?.copy ||
        item.result?._tag !== "delivered" ||
        !Equal.equals(item.binding, match.binding)
      )
        return Result.succeed(undefined);
      const { copy, ...kept } = item;
      const allowed = verify(tx, item.recipient, item.target, item.since);
      const pickup =
        allowed === "allowed" &&
        live?.active() &&
        Equal.equals(item.recipient, live.value) &&
        installed?.targets.some((t) => Equal.equals(t, item.target));
      if (pickup || allowed === "denied") save(item.binding, "consumed", random(), () => kept);
      return Result.succeed(
        pickup
          ? { text: copy.text, name: item.recipient.name, receipt: item.result.receipt }
          : undefined,
      );
    });
  });
  // Rebuild from the sealed inbox on startup. Observe the same streams
  // checked by verify, from the heads captured before rechecking each row.
  const retry = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck;
  const watch = Effect.gen(function* () {
    const { pending, waits } = yield* transaction(ledger, (tx) => {
      const streams = new Set([stream]);
      const pending = book(tx, content)
        .offers.filter((o) => o.copy)
        .map(({ offer, binding, recipient: { agent } }) => {
          for (const name of [tree, Identity.STREAM, Permissions.STREAM]) streams.add(name);
          streams.add(ProcessLedger.streamOf(Process.Name.make(agent.actsFor + "/" + agent.name)));
          return { offer, binding };
        });
      return Result.succeed({
        pending,
        waits: [...streams].map((name) => ledger.wait(name, tx.head(name).revision)),
      });
    });
    for (const item of pending) yield* collect(item);
    yield* Effect.raceAll(waits);
  }).pipe(
    Effect.catch(() => Effect.sleep(retry)),
    Effect.forever,
    Effect.withTracerEnabled(false),
  );
  const bindShares = (
    provider: Provider,
    targets: readonly Target[],
    pending: () => readonly string[] = () => [],
  ) => {
    if (installed) throw new Error("receiver already installed");
    installed = {
      provider,
      pending,
      targets: Schema.decodeUnknownSync(Schema.Array(Target), strict)(targets),
    };
    return Effect.fnUntraced(function* (reference: string, session: string, turn: string) {
      const live = yield* locate(reference);
      const match = yield* transaction(ledger, (tx) => {
        const item = book(tx, content).offers.find(
          ({ copy, recipient: r }) =>
            copy &&
            r.reference === reference &&
            r.session === session &&
            r.turn === turn &&
            (!live || Equal.equals(r, live.value)),
        );
        return Result.succeed(item && { offer: item.offer, binding: item.binding });
      });
      if (match) return yield* collect(match, live);
    }, Effect.withTracerEnabled(false));
  };
  type Copy = Effect.Success<ReturnType<ReturnType<typeof bindShares>>>;
  type Worker = {
    readonly pending: () => readonly string[];
    readonly recipient: Provider;
    readonly bindPickup: (receive: (reference: string) => Effect.Effect<Copy>) => void;
    readonly take: (
      reference: string,
      inbox: ReturnType<typeof bindShares>,
    ) => Effect.Effect<Copy, SendFailed>;
  };
  const installShares = (worker: Worker, targets: readonly Target[]) => {
    const inbox = bindShares(worker.recipient, targets, worker.pending);
    worker.bindPickup((reference) =>
      worker.take(reference, inbox).pipe(
        Effect.catchTag("SendFailed", () => Effect.succeed(undefined)),
        Effect.withTracerEnabled(false),
      ),
    );
  };
  return { bindShares, exchange, watch, installShares };
}
