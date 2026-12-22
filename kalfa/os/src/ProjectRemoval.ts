import { Change, type KeyId, type Project, type ProjectId, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import type { Entry, Ledger, Transaction } from "@kalfa/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { current } from "./Access.ts";
import { Prepared } from "./Preparation.ts";
import type { ConnectionFailed } from "./ProjectFile.ts";
import { type Listed, mayRemove, type Operation, ownerOf, type Reply } from "./Removal.ts";
import type { Binding } from "./RoutingLedger.ts";
import { failure, type SendFailed } from "./Send.ts";
import { rows, strict, take } from "./TreeLedger.ts";

const read = Schema.decodeUnknownResult(Prepared, strict);
const decode = Schema.decodeUnknownOption(Signed.Json, strict);
const encode = Schema.encodeSync(Signed.Json);
type Asked = Omit<typeof Operation.cases.removeComputer.Type, "_tag">;
type Ended = typeof Reply.cases.computerRemoval.Type.result;

/**
 * The key a removal of this computer names, while something of it is still in the project. The device key takes the
 * computer's key and the agents it let in with it. When it also let in another key a client works with, such as a
 * second computer or the project's own, only the computer's key goes.
 */
function leaving(project: Project, { key, author }: Prepared) {
  const isIn = (id: string) => project.keys.some((k) => k.id === id && k.state._tag === "in");
  const from = (id: string | undefined) =>
    project.keys.some(
      (k) => k.id === id && k.origin._tag === "granted" && k.origin.grantedBy === author,
    );
  const shared = project.keys.some(
    (k) => k.id !== key && k.kind !== "agent" && Option.isSome(project.sender(k.id)) && from(k.id),
  );
  if (shared || !isIn(author)) return isIn(key) ? { key, agents: [] } : undefined;
  const agents = project.agents.filter(
    (agent) =>
      project.agentsFor(agent.human).includes(agent) &&
      (agent._tag === "summoned"
        ? agent.summonedBy === author
        : from(Option.getOrUndefined(agent.key))),
  );
  return { key: author, agents: agents.map((agent) => agent.name) };
}

/** Every computer that ever registered, as this transaction sees the project. */
function computers(
  tx: Pick<Transaction, "read" | "head">,
  id: ProjectId,
  { sender }: Binding,
  connected: (key: KeyId) => boolean,
) {
  return Result.gen(function* () {
    const saved: { row: Entry; prepared: Prepared }[] = [];
    for (const row of yield* rows(tx, "os/computers"))
      saved.push({ row, prepared: yield* read(row.body) });
    const removed = new Map<string, number>();
    let project: Project | undefined;
    for (const row of yield* rows(tx, Identity.STREAM)) {
      project = yield* take(project, row);
      for (const { prepared } of saved) {
        const key = Option.getOrUndefined(project.key(prepared.key));
        if (key && key.state._tag !== "in" && !removed.has(key.id))
          removed.set(key.id, row.arrivedAt);
      }
    }
    const now = project;
    if (!now || now.id !== id || !current(now, sender)) return undefined;
    const owner = ownerOf(now);
    return saved.map(({ row, prepared }) => {
      const { key, human } = prepared;
      const out = removed.get(key);
      const here = key === sender.key;
      const allowed = !here && mayRemove(now, sender.actsFor, human);
      const removal = leaving(now, prepared);
      const listed: Listed = {
        number: row.revision,
        human,
        added: row.arrivedAt,
        connected: out === undefined && connected(key),
        here,
        owner: human === owner,
        left: removal !== undefined,
        ...(out === undefined ? {} : { removed: out }),
        ...(allowed && removal ? { removal } : {}),
      };
      return { listed, prepared, allowed };
    });
  });
}

/** What a connected computer may ask about the project's computers. */
export const projectRemoval = (
  ledger: Ledger["Service"],
  project: ProjectId,
  connected: (key: KeyId) => boolean,
  /** Saves the signed change in the transaction that checks the asking computer. */
  submit: (binding: Binding, signed: Signed.Signed) => Effect.Effect<unknown, ConnectionFailed>,
  /** The row a computer registered with. Its `author` is the device key it signs with. */
  registered: (key: KeyId) => Effect.Effect<Prepared, ConnectionFailed>,
) => {
  const look = Effect.fnUntraced(function* (binding: Binding) {
    const found = yield* ledger
      .transaction((tx) => computers(tx, project, binding, connected))
      .pipe(
        Effect.flatMap(Effect.fromResult),
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect((cause) => Effect.fail(failure("unavailable", cause))),
      );
    return found ?? (yield* failure("unauthenticated"));
  });
  const list = (binding: Binding) =>
    Effect.map(look(binding), (all): Reply => ({
      _tag: "computers",
      computers: all.map(({ listed }) => listed),
    }));
  /** Only the one removal the project itself would name is taken, signed by the asking computer's own device key. */
  const remove = Effect.fnUntraced(function* (
    binding: Binding,
    { number, revoked }: Asked,
  ): Effect.fn.Return<Reply, SendFailed> {
    const answer = (result: Ended): Reply => ({ _tag: "computerRemoval", result });
    const signed = Option.filter(decode(revoked), (each) => encode(each) === revoked);
    const find = Effect.map(look(binding), (all) => all.find((c) => c.listed.number === number));
    const target = yield* find;
    if (!target?.allowed || Option.isNone(signed)) return answer("refused");
    const { key: signer, body } = signed.value;
    const { listed, prepared } = target;
    const own = yield* registered(binding.sender.key).pipe(
      Effect.mapError((cause) =>
        failure(cause.reason === "access" ? "unauthenticated" : "unavailable", cause),
      ),
    );
    const names = (key: KeyId) => body === Change.text(Change.Revoked.make({ project, key }));
    if (signer !== own.author) return answer("refused");
    if (!listed.removal)
      return answer(names(prepared.key) || names(prepared.author) ? "already" : "refused");
    if (!names(listed.removal.key)) return answer("refused");
    const done = yield* Effect.result(submit(binding, signed.value));
    if (Result.isSuccess(done)) return answer("removed");
    if (done.failure.reason !== "access") return yield* failure("unavailable", done.failure);
    // Something else changed the project first. This read says whether the asking computer or the target is out.
    const now = yield* find;
    return answer(now?.listed.left ? "refused" : "already");
  });
  return { list, remove };
};
