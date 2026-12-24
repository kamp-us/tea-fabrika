/** A paid turn that answers a mention: which post it is for, whether it may still start, its words and the one answer to it. */
import { AgentId, ProjectId, type Sender } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { EntryId, type Ledger, type Prefix, type Transaction } from "@kalfa/ledger";
import { type Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Context, Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { continuity } from "./Continuity.ts";
import { scopeOf } from "./MentionAccess.ts";
import { bytesOf, messageBytes } from "./MessageSize.ts";
import { decode, put, refused, runs, type Scope, step, tiedTo, unavailable } from "./PaidTurns.ts";
import type { Content } from "./PostContent.ts";
import { bodyOf, projectRoom, records, save } from "./PostLedger.ts";
import { access } from "./Read.ts";
import {
  fingerprint,
  type MentionTurn,
  type PostAttempt,
  type PostDecision,
} from "./RoutingLedger.ts";
import { keyOf, readAddress, type Send } from "./Send.ts";
import { Ask, book, MentionAsked, turns } from "./TurnRows.ts";
import { isMention } from "./Writers.ts";

/** Where the project keeps its posts, and how it writes one for an agent. */
export interface Place {
  readonly project: ProjectId;
  readonly root: typeof Process.Id.Type;
  readonly content: Content;
  /** The most bytes one post may hold as saved. */
  readonly limit?: number;
  /** The project's Ledger, written in this agent's name. */
  readonly as: (agent: typeof Sender.cases.agent.Type) => Effect.Effect<Ledger["Service"]>;
}
/** How the turn of a mention stands, by the mention's own send and the agent's process, if it names an agent. Nothing for one that has
 * no turn to speak of. */
export type MentionStates = (
  tx: Transaction,
  prefix?: Prefix,
  /** Whoever asks reads `signedOut`. Else it is told as `unstarted`. */
  readsSignedOut?: boolean,
) => (send: Send, agent?: typeof ProcessLedger.Addressed.fields.to.Type) => MentionTurn | undefined;

/** Whether whoever is being answered reads `signedOut`. A prompt of an earlier build reads its replies strictly. */
export const ReadsSignedOut = Context.Reference<boolean>("@kalfa/os/ReadsSignedOut", {
  defaultValue: () => false,
});

/** What an agent's step holds of one mention: its own id, the mail's place in its inbox, the mention's id and what the mail says. */
const Mentioned = Schema.Struct({
  _tag: Schema.optionalKey(Schema.Literal("mention")),
  agent: AgentId,
  delivery: Program.DeliveryId,
  reference: Ask.fields.reference,
  project: ProjectId,
  room: RoomId,
  post: ProcessLedger.Addressed.fields.send,
  content: Schema.NonEmptyString,
});
/** What the agent said last in a turn that ended, and whether that is all of it. */
const Said = Schema.Struct({
  reason: Schema.String,
  text: Schema.String,
  whole: Schema.Boolean,
});

/** One session for each person, room and start of an agent, whatever else it is mentioned for. */
const purpose = "mention";
const fixedText = ({ senders: [asker] }: MentionAsked) => {
  const who =
    asker._tag === "agent" ? `${asker.name}, an agent of ${asker.actsFor},` : asker.actsFor;
  return [
    `${who} mentioned you in a room of a project. The message follows.`,
    "You see only this message and your earlier talk with the same person in this room. You see no other post, no file and no tool, and you can change nothing.",
    "Your last message is posted in the room as your one answer. A name in it calls nobody.",
  ].join("\n");
};
const answerSend = (root: Place["root"], reference: string): Send => ({
  issuer: root,
  local: Program.DeliveryId.make("answer:" + reference),
});
const missing = "\n(The rest is missing.)";
/** What fits in one post, with a last line when it is not all of it. */
const fit = (text: string, whole: boolean, limit: number) => {
  if (whole && bytesOf(text) <= limit) return text;
  // A cut never falls inside one character.
  const parts = Array.from(text);
  let [low, high] = [0, parts.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (bytesOf(parts.slice(0, middle).join("") + missing) <= limit) low = middle;
    else high = middle - 1;
  }
  return parts.slice(0, low).join("") + missing;
};

/** What the project's rows say of one mention's turn, read in the step that decides. */
export const mentionRules = ({ project, root, content }: Place) => {
  const owner = { _tag: "project", project, root } as const;
  const postOf = (tx: Transaction, prefix: Prefix | undefined, asked: MentionAsked) => {
    const all = records(tx, prefix, owner);
    const item = all.items.get(keyOf(asked.post));
    const m = item?.request.mentions.find((one) => one.send.local === asked.reference);
    const { decision, request } = item ?? {};
    if (!request || decision?._tag !== "posted" || request.room !== asked.room || !m)
      throw new Error("a turn without its post");
    const room = projectRoom(tx, prefix, decision.stream, all, content, owner);
    return { request, m, decision, shown: () => room.shown(keyOf(asked.post)) };
  };
  /** Why this turn may not start, or nothing when it may. A failure says that nobody can tell now. */
  const barred = (
    tx: Transaction,
    prefix: Prefix | undefined,
    asked: MentionAsked,
  ): Result.Result<"removed" | "access" | undefined, unknown> =>
    Result.gen(function* () {
      const { request, m, decision, shown } = postOf(tx, prefix, asked);
      if (shown()?.removed !== undefined) return "removed";
      if (m.target._tag !== "found") throw new Error("a turn without its agent");
      const senders = [asked.agent, ...request.senders] as const;
      // Everybody kept their use since the post, as at the mail. Its agent is asked here for the first time.
      const scope = scopeOf(tx, project, m.target, decision.position);
      const chain = { senders, project, room: asked.room };
      const use = continuity(tx, chain, decision.position, m.target.to, scope);
      if (use === "denied") return "access";
      const state = access(tx, project, senders);
      if (Result.isFailure(state)) {
        if (state.failure.reason !== "unavailable") return "access";
        return yield* Result.fail(state.failure);
      }
      if (Result.isFailure(state.success.gate.check(asked.room, "read"))) return "access";
      if (use === "waiting") return yield* Result.fail(new Error("access cannot be read"));
      return undefined;
    });
  return {
    barred,
    /** The words of the post, read now. */
    words: (tx: Transaction, prefix: Prefix | undefined, asked: MentionAsked) =>
      postOf(tx, prefix, asked).shown()?.words,
    /** What became of the one answer, once there is one. */
    answered: (
      tx: Transaction,
      prefix: Prefix | undefined,
      { reference, post }: MentionAsked,
    ): Result.Result<PostDecision | undefined, "taken"> => {
      const item = records(tx, prefix, owner).items.get(keyOf(answerSend(root, reference)));
      if (!item) return Result.succeed(undefined);
      const { answers } = item.request;
      // Whoever chose this id for a post of their own did not answer the mention.
      return answers?.send.local === reference && Equal.equals(answers.post, post)
        ? Result.succeed(item.decision)
        : Result.fail("taken");
    },
    /** The turn that one mention in an agent's inbox asks for. The caller only says which one: the rest is in the project's rows. */
    find: (tx: Transaction, prefix: Prefix | undefined, input: typeof Mentioned.Type) => {
      const item = records(tx, prefix, owner).items.get(keyOf(input.post));
      const { request, decision } = item ?? {};
      if (!request || decision?._tag !== "posted") return undefined;
      const reached = request.mentions.flatMap((m) => {
        if (m.target._tag !== "found") return [];
        const scope = scopeOf(tx, project, m.target, decision.position);
        return scope?._tag === "agent" && scope.agent.id === input.agent
          ? [{ send: m.send, to: m.target.to, agent: scope.agent }]
          : [];
      });
      // An agent that is named twice in one post is asked once.
      const [first] = reached;
      if (!first || first.send.local !== input.reference) return undefined;
      const { send, to, agent } = first;
      const mail = Option.getOrUndefined(
        tx.get(InboxLedger.streamOf(to.name), EntryId.make(input.delivery)),
      );
      if (mail?.type !== "addressed") return undefined;
      const body = readAddress(mail.body);
      const { room, post, content } = input;
      const said = { _tag: "mention", data: { project: input.project, room, post, content } };
      if (
        !Equal.equals(body.send, send) ||
        !Equal.equals(body.to, to) ||
        !isMention(body.message) ||
        !Equal.equals(body.message, said)
      )
        return undefined;
      const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, to.name, to.id));
      if (holder?.id !== to.id || !holder.version) return undefined;
      const { senders } = request;
      const starter = senders[0].actsFor;
      const payer = agent.actsFor;
      return MentionAsked.make({
        _tag: "mention",
        reference: input.reference,
        agent,
        project,
        computer: to.computer,
        room,
        step: {
          name: to.name,
          id: to.id,
          program: holder.program,
          version: holder.version,
          room: to.room,
        },
        session: fingerprint([to.id, starter, room, agent.id]),
        post,
        budget: { key: EntryId.make("mention:" + fingerprint([room, payer])), person: payer },
        send: mail.id,
        senders,
        payer,
      });
    },
  };
};
export type MentionRules = ReturnType<typeof mentionRules>;

/**
 * The project's half of a mention's turn, for the agents summoned on its own computer. Each call can come again with the same input after
 * an answer that was lost, and then finds what it saved the first time. A failure with the reason `unavailable` can pass, so ask again.
 * Any other one is a no for good.
 */
export const mentionTurns = (
  scope: Scope,
  /** The project's own computer. The caller never says who asks. */
  by: typeof Sender.cases.command.Type,
  place: Place,
) => {
  const rules = mentionRules(place);
  const denied = () => Result.fail(refused("denied"));
  const why = { access: "denied", removed: "changed" } as const;
  /** Saves the turn that a mention asks for, and says whose session it runs in and how its prompt begins. It starts nothing. */
  const ask = Effect.fnUntraced(function* (input: unknown) {
    const mention = yield* Effect.fromResult(decode(Mentioned, input));
    const asked = yield* step((tx, _at, prefix) =>
      Result.gen(function* () {
        const asked = mention.project === place.project && rules.find(tx, prefix, mention);
        if (!asked) return yield* denied();
        const prior = (yield* book(tx)).all.get(asked.reference);
        if (prior && !Equal.equals(prior.asked, asked))
          return yield* Result.fail(refused("changed"));
        // It is saved also when it may not start any more, so that its line says so.
        if (!prior)
          yield* put(
            tx,
            turns,
            EntryId.make(asked.reference),
            Schema.encodeSync(MentionAsked)(asked),
          );
        const stopped = yield* rules.barred(tx, prefix, asked);
        return { asked, stopped };
      }),
    );
    if (asked.stopped) return yield* refused(why[asked.stopped]);
    const { step: agent, room, senders } = asked.asked;
    return {
      origin: {
        start: agent.id,
        work: {
          starter: senders[0].actsFor,
          room,
          agent: asked.asked.agent.id,
          role: purpose,
          job: purpose,
        },
        caller: agent.name,
      },
      text: fixedText(asked.asked),
    };
  });

  /** The words of the post, for the attempt that heard yes. The post and everybody behind it are checked again. Nothing is saved. */
  const words = Effect.fnUntraced(function* (input: unknown) {
    const { reference, turn: id, attempt } = yield* Effect.fromResult(decode(Ask, input));
    return yield* step((tx, _at, prefix) =>
      Result.gen(function* () {
        const read = yield* book(tx);
        const turn = read.all.get(reference);
        const heard = read.attempts.get(attempt);
        if (
          turn?.asked._tag !== "mention" ||
          !runs(scope, by, turn.asked) ||
          turn.computer !== by.key ||
          !tiedTo(read, turn, id) ||
          heard?._tag !== "yes" ||
          heard.reference !== reference
        )
          return yield* denied();
        if (turn.no || turn.end || turn.unknown || turn.costs > 0)
          return yield* Result.fail(refused("ended"));
        const stopped = yield* rules.barred(tx, prefix, turn.asked);
        if (stopped) return yield* Result.fail(refused(why[stopped]));
        const text = rules.words(tx, prefix, turn.asked);
        return text === undefined ? yield* Result.fail(new Error("a post without words")) : text;
      }),
    );
  });

  /**
   * Saves what the agent said as its one post under the mention. The first one stays, whatever comes later. An answer with no words, or
   * from an agent that may not write in the room any more, is saved as not posted, and the line under the mention says that it has none.
   */
  const answer = Effect.fnUntraced(function* (reference: string, input: unknown) {
    const said = yield* Effect.fromResult(decode(Said, input));
    const asked = yield* step((tx) =>
      Result.gen(function* () {
        const turn = (yield* book(tx)).all.get(reference);
        const ended = turn?.end === undefined || turn.end === "ended";
        return turn?.asked._tag === "mention" && turn.computer !== undefined && ended
          ? turn.asked
          : yield* denied();
      }),
    );
    const { agent, room, computer } = asked;
    const at = yield* Clock.currentTimeMillis;
    const ledger = yield* place.as(agent);
    yield* ledger
      .transaction((tx, prefix) =>
        Result.gen(function* () {
          const prior = yield* rules.answered(tx, prefix, asked);
          if (prior) return;
          const state = yield* Result.mapError(access(tx, place.project, [agent]), (cause) =>
            cause.reason === "unavailable" ? cause : ("gone" as const),
          );
          const { view, gate, joined } = state;
          const [root, ...route] = view.route(room) ?? [];
          if (root === undefined) return yield* Result.fail("gone" as const);
          const send = answerSend(place.root, reference);
          const words = said.text.trim()
            ? fit(said.text, said.whole && said.reason === "end_turn", place.limit ?? messageBytes)
            : undefined;
          const senders = [agent] as const;
          const request: PostAttempt = {
            project: place.project,
            owner: place.root,
            origin: { _tag: "project", project: place.project, root: place.root },
            send,
            senders,
            room: RoomId.make(room),
            // The agent may write in the room it was asked in, and need not see the way there.
            read: {
              project: place.project,
              computer,
              room: RoomId.make(room),
              route: [RoomId.make(root), ...route.map((id) => RoomId.make(id))],
              readers: readersOf(senders),
              since: joined,
            },
            sentAt: at,
            operation: "post",
            version: 1,
            content: fingerprint([send, words ?? ""]),
            // A name in an answer is a word like any other.
            mentions: [],
            reserved: true,
            answers: {
              post: asked.post,
              send: { issuer: asked.post.issuer, local: Program.DeliveryId.make(reference) },
            },
          };
          save(tx, "post-prepared", request);
          if (words === undefined) {
            save(tx, "post-decisions", request, { _tag: "notPosted" });
            return;
          }
          if (Result.isFailure(gate.check(room, "write"))) {
            save(tx, "post-decisions", request, { _tag: "refused", reason: "denied" });
            return;
          }
          const stream = "os/rooms/" + room;
          // A failure from here on has to throw, or the rows above it stay.
          const { revision, position } = Result.getOrThrow(
            tx.append(stream, keyOf(send), { type: "posted", body: bodyOf(request) }),
          );
          save(tx, "post-decisions", request, {
            _tag: "posted",
            stream,
            entry: keyOf(send),
            revision,
            position,
          });
          place.content.put(request.content, words);
          return;
        }),
      )
      .pipe(
        Effect.flatMap(Effect.fromResult),
        Effect.mapError((cause) =>
          cause === "taken"
            ? refused("changed")
            : cause === "gone"
              ? refused("denied")
              : unavailable(cause),
        ),
        Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
        Effect.withTracerEnabled(false),
      );
  });
  return { ask, words, answer };
};
