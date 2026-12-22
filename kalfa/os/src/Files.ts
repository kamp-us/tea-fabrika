import type { Reply } from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import { type Ledger, type Transaction } from "@kalfa/ledger";
import { type Process, type Program } from "@kalfa/program";
import { type Array, Clock, Effect, Equal, Option, Result, Schema } from "effect";

import { homeGate, readersOf } from "./Access.ts";
import type { Computer } from "./Computer.ts";
import type { Fabsh } from "./Fabsh.ts";
import {
  At,
  Change,
  Remove,
  Saved,
  change,
  commit,
  conflict,
  current,
  load,
  type State,
  verifyFiles,
} from "./FileLedger.ts";
import { personalScripts, type PersonalStart } from "./PersonalScript.ts";
import type { PrivateRows } from "./PostContent.ts";
import { transaction } from "./PostLedger.ts";
import type { Prepared } from "./Preparation.ts";
import { Choice, Switch, localRoom, previous, selected } from "./Profile.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { resolve, search } from "./Selection.ts";
import { authenticate, failure, type SendFailed } from "./Send.ts";
import { installShares } from "./Shares.ts";
import { SendDoor, type Tree } from "./Tree.ts";
import { strict, rows } from "./TreeLedger.ts";

export interface Local {
  readonly tree?: Tree["Service"] | undefined;
  readonly receive?:
    | ((start: PersonalStart) => Effect.Effect<Reply, SendFailed, SendDoor>)
    | undefined;
  readonly shell?: Fabsh;
}
export interface Host extends Local {
  readonly ledger: Ledger["Service"];
  readonly computer: typeof Computer.cases.personal.Type;
  readonly prepared: Prepared;
  readonly issuer: typeof Process.Id.Type;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly content: PrivateRows;
}
const invalid = (cause: unknown) => failure("invalid", cause);
const answer = Schema.Struct({ offer: Switch, accept: Schema.Boolean });
const accepted = Schema.decodeUnknownEffect(answer, strict);
export const installFiles = Effect.fnUntraced(function* (host: Host) {
  const { ledger, computer, prepared, issuer, senders, content, tree } = host;
  const { project, place, owner } = computer;
  const sender = { _tag: "computer", key: prepared.key, actsFor: owner } as const;
  const home = "/users/" + owner;
  const scope = fingerprint([computer, issuer, sender]);
  const gate = homeGate(owner, readersOf(senders));
  const door = SendDoor.of(() => Result.succeed({ project, computer: place, senders, gate }));
  /** The door of a joined prompt. This laptop's own tree has no home rooms, so its person's own gate answers for those. */
  const joined = (own: SendDoor["Service"]) =>
    SendDoor.of((tx) =>
      Result.map(own(tx), (state) => ({
        ...state,
        gate: {
          check: (room, action) =>
            (room === "home" || room === "home-bin" ? gate : state.gate).check(room, action),
        },
      })),
    );
  const sealed = (tx: Transaction) => {
    const history = Result.getOrThrow(rows(tx, "computer"));
    const [first] = history;
    const setup = Result.getOrThrow(rows(tx, "os/preparation"));
    if (
      history.length !== 1 ||
      first?.id !== "owner" ||
      first.position !== 1 ||
      first.type !== "computer" ||
      !Equal.equals(first.body, { computer, root: issuer }) ||
      prepared.project !== project ||
      prepared.issuer !== issuer ||
      prepared.human !== owner ||
      setup.length !== 2 ||
      setup[0]?.id !== "intent" ||
      setup[0].type !== "intent" ||
      !Equal.equals(setup[0].body, { project, human: owner, issuer, author: prepared.author }) ||
      setup[1]?.id !== "grant" ||
      setup[1].type !== "grant" ||
      (senders.length !== 1 &&
        !(
          senders.length === 2 &&
          Sender.guards.agent(senders[0]) &&
          senders[0].actsFor === owner
        )) ||
      !Equal.equals(setup[1].body, prepared) ||
      !Equal.equals(senders.at(-1), sender)
    )
      throw new Error("wrong personal authority");
    return load(tx, content, scope, sender);
  };
  const recover = (tx: Transaction) => {
    const state = sealed(tx);
    verifyFiles(state, content);
    return state;
  };
  yield* transaction(ledger, (tx) => {
    recover(tx);
    return Result.void;
  });
  const access = <A>(
    room: string,
    step: (
      state: State,
      tx: Transaction,
      write: () => Result.Result<void, SendFailed>,
    ) => Result.Result<A, SendFailed>,
    denied?: (state: State, tx: Transaction) => void,
  ) =>
    SendDoor.use((proof) =>
      transaction(ledger, (tx) =>
        Result.gen(function* () {
          const verified = yield* authenticate(tx, proof, computer, senders);
          const check = (action: "read" | "write") =>
            Result.mapError(
              Result.flatMap(gate.check(room, action), () => verified.check(room, action)),
              (cause) => failure(cause.reason === "unavailable" ? "unavailable" : "denied", cause),
            );
          const readable = check("read");
          if (Result.isFailure(readable)) {
            if (senders.length === 1 && readable.failure.reason === "denied")
              denied?.(recover(tx), tx);
            return yield* Result.fail(readable.failure);
          }
          return yield* step(recover(tx), tx, () => check("write"));
        }),
      ),
    );
  const read = Effect.fnUntraced(function* (input: At) {
    const at = yield* Schema.decodeUnknownEffect(At, strict)(input).pipe(Effect.mapError(invalid));
    return yield* access(at.room, (state) => Result.succeed(current(state, content, at)));
  });
  const mutate = Effect.fnUntraced(function* (request: typeof Change.Type | typeof Remove.Type) {
    const sentAt = yield* Clock.currentTimeMillis;
    const at = "at" in request ? request.at : request.current;
    const comparison = fingerprint([scope, senders, request]);
    const key = fingerprint(request.request);
    // Only a final decision consumes the request. A failed append throws and
    // rolls back the private row as well, leaving this request retryable.
    const refuse = (state: State, tx: Transaction, refused: "conflict" | "denied" = "denied") => {
      if (state.receipts.some((r) => r.key === key)) return;
      const receipts = [...state.receipts, { key, comparison, refused }];
      commit(tx, content, { ...state, receipts }, "refused", sentAt);
    };
    return yield* access(
      at.room,
      (state, tx, write) =>
        Result.gen(function* () {
          const old = state.receipts.find((r) => r.key === key);
          if (old) {
            if (old.comparison !== comparison) return yield* conflict();
            if ("refused" in old) return yield* Result.fail(failure(old.refused));
            return { saved: old.saved, fresh: false };
          }
          const decision = Result.flatMap(write(), () => change(state, home, request, comparison));
          if (Result.isFailure(decision)) {
            const { reason } = decision.failure;
            if (reason === "denied" || reason === "conflict") refuse(state, tx, reason);
            return yield* Result.fail(decision.failure);
          }
          const next = decision.success;
          commit(tx, content, next.state, next.action, sentAt, next.write);
          return { saved: next.saved, fresh: true };
        }),
      refuse,
    );
  });
  const remove = Effect.fnUntraced(function* (request: Program.DeliveryId, current: Saved) {
    yield* mutate(
      yield* Schema.decodeUnknownEffect(
        Remove,
        strict,
      )({ request, current }).pipe(Effect.mapError(invalid)),
    );
  });
  const choices = access("home", (s) => Result.succeed(s.choices));
  const permitted = Effect.fnUntraced(function* (path: string) {
    const room = localRoom(home, path);
    if (room) return yield* access(room, () => Result.void);
    if (!tree || path.startsWith(home + "/")) return yield* failure("unavailable");
    yield* resolve(tree, home, path, home);
  });
  const visible = Effect.fnUntraced(function* (choice: Choice) {
    const old = previous(choice);
    yield* permitted(old.room);
    if ("change" in choice) {
      yield* permitted(choice.change.proposed.room);
      return choice.change;
    }
    if (Choice.guards.withdrawn(choice) && tree) {
      const { path } = yield* search(tree, old.name, { start: 0, end: 0 });
      return {
        previous: old,
        proposed: { name: old.name, room: path },
        id: fingerprint([choice.id, path]),
      };
    }
    return undefined;
  }, Effect.option);
  const offers = Effect.gen(function* () {
    const before = yield* choices;
    const result: Switch[] = [];
    for (const choice of before) {
      if (Choice.isAnyOf(["selected", "declined"])(choice)) continue;
      const found = yield* visible(choice);
      if (
        Option.isSome(found) &&
        found.value &&
        found.value.previous.room !== found.value.proposed.room
      )
        result.push(found.value);
    }
    if (!Equal.equals(before, yield* choices)) return yield* failure("conflict");
    return result;
  });
  const choose = Effect.fnUntraced(function* (change: Switch, allow: boolean) {
    const sentAt = yield* Clock.currentTimeMillis;
    const { offer, accept } = yield* accepted({ offer: change, accept: allow }).pipe(
      Effect.mapError(invalid),
    );
    const before = yield* choices;
    const prior = before.find((c) => previous(c).name === offer.previous.name);
    if (!prior || Choice.isAnyOf(["declined", "selected"])(prior))
      return yield* failure("conflict");
    const now = yield* visible(prior);
    if (Option.isNone(now) || !Equal.equals(offer, now.value)) return yield* failure("conflict");
    yield* access("home", (state, tx, write) =>
      Result.gen(function* () {
        yield* write();
        if (!Equal.equals(before, state.choices)) return yield* conflict();
        const updated: Choice = accept
          ? Choice.guards.withdrawn(prior)
            ? { _tag: "selected", source: offer.proposed, implicit: true }
            : selected(offer.proposed)
          : { _tag: "declined", change: offer };
        const choices = state.choices.map((c) => (Equal.equals(c, prior) ? updated : c));
        commit(tx, content, { ...state, choices }, accept ? "accepted" : "declined", sentAt);
      }),
    );
  });
  const { select, diagnostics } = personalScripts({
    ...host,
    home,
    read,
    choices,
    visible,
    localAccess: (room) => access(room, () => Result.void),
  });
  const lifetime = yield* Effect.scope;
  const save = Effect.fnUntraced(function* (input: typeof Change.Type) {
    const request = yield* Schema.decodeUnknownEffect(
      Change,
      strict,
    )(input).pipe(Effect.mapError(invalid));
    const { saved, fresh } = yield* mutate(request);
    if (fresh)
      yield* diagnostics(saved).pipe(
        Effect.result,
        Effect.forkIn(lifetime, { startImmediately: true }),
      );
    return saved;
  });
  return {
    ...installShares(host, sealed),
    files: { save, remove, read, diagnostics, offers, choose },
    door,
    joined,
    select,
  };
});
