/**
 * A person's own agents at the prompts of a running `kalfa up`: `summon agent ...`, and the `stop` or `kill` that the
 * room had no job for. This computer signs both changes of an agent. Its device key never leaves it.
 */
import { type Line, type Range, read, type Reply } from "@kalfa/fabsh";
import {
  AgentId,
  type AgentName,
  Change,
  type KeyId,
  type ProjectId,
  Signed,
  type Signer,
} from "@kalfa/identity";
import { Effect, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Name, Settings } from "./AgentWire.ts";
import * as words from "./AgentWords.ts";
import type { Link } from "./Connection.ts";
import type { Fabsh } from "./Fabsh.ts";
import { away } from "./PasskeyPrompt.ts";
import { type ConnectionFailed, strict } from "./ProjectFile.ts";
import type { Read } from "./Read.ts";
import type { Operation, Outcome } from "./RoutingLedger.ts";
import type { Notice } from "./SendResult.ts";

type Remote = NonNullable<Fabsh["remote"]>;
type Summon = Extract<Line, { readonly _tag: "summon" }>;
type Found = Extract<Outcome, { readonly _tag: "agentFound" }>;
type Question = NonNullable<Extract<Reply, { readonly _tag: "confirmationRequired" }>["question"]>;
interface Agent {
  readonly id: AgentId;
  readonly name: AgentName;
}

export interface AgentLines {
  readonly project: ProjectId;
  /** The key this computer registered with as the one that signs. */
  readonly author: KeyId;
  /** This computer's own device key. A person's further computers have none. */
  readonly device: Effect.Effect<Signer<unknown, never>, unknown>;
  /** Asks one question over a connection of its own. */
  readonly ask: (op: Operation) => Effect.Effect<Outcome, ConnectionFailed>;
}

const isName = Schema.is(Name);
const encode = Schema.encodeSync(Signed.Json);
const settingsOf = Schema.decodeUnknownOption(Settings, strict);
const same = Schema.toEquivalence(Settings);
const fault = (code: string, explanation: string, range: Range): Reply => ({
  _tag: "refused",
  fault: { code, range, related: [], explanation },
});
const refuse = (explanation: string, range: Range) => fault("agent", explanation, range);
/** The prompt keeps such a line, and the question it answered stays open. */
const again = (explanation: string, range: Range) => fault("offline", explanation, range);
const local: Reply = { _tag: "local" };

/** What a summon line asks for, or the words that say what is wrong with it. */
export const askOf = ({ start }: Summon) => {
  const given = new Map(
    start.args.flatMap(({ name, value }) =>
      value._tag === "word" || value._tag === "quoted" ? [[name.text, value.text] as const] : [],
    ),
  );
  const settings = settingsOf(Object.fromEntries(given));
  // A part that is no plain word, or that is there twice, makes the map smaller than the line.
  if (
    settings._tag === "None" ||
    given.size !== start.args.length ||
    start.bindings ||
    !start.alias
  )
    return words.usage;
  const name = start.alias.text;
  return isName(name) ? { name, settings: settings.value } : words.badName;
};

/** One for a running `kalfa up`. Each prompt gets its own lines and its own questions from it. */
export const roomAgents = ({ project, author, device, ask }: AgentLines) => {
  // An older project ends a connection that asks what it does not know. So the first question for each connection goes
  // over one of its own, and the shared one is asked only if the project answered.
  const knows = new WeakMap<object, boolean>();
  /** Both changes of an agent, or nothing on a computer that cannot sign for one. */
  const sign = (agent: Agent) =>
    device.pipe(
      Effect.flatMap((key) =>
        key.key === author
          ? Effect.all({
              joined: Signed.make(Change.Joined.make({ project, agent }), key),
              left: Signed.make(Change.Left.make({ project, agent: agent.id }), key),
            })
          : Effect.fail("another key"),
      ),
      Effect.map(({ joined, left }) => ({ joined: encode(joined), left: encode(left) })),
      Effect.orElseSucceed(() => undefined),
    );

  /** `key` stands for the connection. `told` is run after each line, so the prompt shows it at once. */
  return (
    key: object,
    link: Pick<Link, "binding" | "exchange">,
    remote: Remote,
    told: () => void,
  ): Remote => {
    const human = link.binding.sender.actsFor;
    const lines: Notice[] = [];
    const questions = new Map<string, { readonly agent: Agent; readonly question: Question }>();
    const say = (texts: readonly string[]) =>
      Effect.sync(() => {
        for (const text of texts)
          lines.push({ id: "agent:" + SecureRandom.uuidV4Unsafe(), actor: human, text });
        told();
      });

    /** The project's answer to one look, or why there is none. `older`: it does not know agents at all. */
    const look = Effect.fnUntraced(function* (
      name: AgentName,
      pin?: Read,
    ): Effect.fn.Return<Found | "older" | "away" | "noAgents" | "refused"> {
      const known = knows.get(key);
      if (known === false) return "older";
      const op = { _tag: "agent", name, ...(pin ? { pin } : {}) } as const;
      const answer = yield* Effect.result(known ? link.exchange(op) : ask(op));
      if (Result.isFailure(answer)) {
        if (away(answer.failure)) return "away";
        if (known || answer.failure.reason === "access") return "refused";
        knows.set(key, false);
        return "older";
      }
      const reply = answer.success;
      if (reply._tag === "failed") return reply.reason === "unavailable" ? "away" : "refused";
      knows.set(key, true);
      if (reply._tag === "agentFound") return reply;
      return reply._tag === "agentRefused" && reply.reason === "noAgents" ? "noAgents" : "refused";
    });
    /** Sends a signed request, or says why nothing is known of it. */
    const send = Effect.fnUntraced(function* (op: Operation, range: Range) {
      const answer = yield* Effect.result(link.exchange(op));
      const lost = Result.isFailure(answer)
        ? away(answer.failure)
        : answer.success._tag === "failed" && answer.success.reason === "unavailable";
      if (lost) return { said: again(words.unknown, range) };
      return Result.isFailure(answer)
        ? { said: refuse(words.refused, range) }
        : { reply: answer.success };
    });

    const summon = Effect.fnUntraced(function* (node: Summon): Effect.fn.Return<Reply> {
      const { range } = node;
      const asked = askOf(node);
      if (typeof asked === "string") return refuse(asked, range);
      const { name, settings } = asked;
      // The name may get or lose an agent between the look and the summon. Then it looks once more.
      for (const last of [false, true]) {
        const found = yield* look(name);
        if (found === "away") return again(words.offline, range);
        if (typeof found === "string")
          return refuse(
            { older: words.olderProject, noAgents: words.noAgents, refused: words.refused }[found],
            range,
          );
        const { agent } = found;
        // Settings that are not saved yet belong to a summon that was cut. The same agent is finished.
        if (agent?.settings && !same(agent.settings, settings))
          return refuse(words.otherSettings(name), range);
        const id = agent?.id ?? AgentId.make(SecureRandom.uuidV4Unsafe());
        const signed = yield* sign({ id, name });
        if (!signed) return refuse(words.noDevice, range);
        const { reply, said } = yield* send(
          { _tag: "summonAgent", id, name, ...signed, ...settings },
          range,
        );
        if (!reply) return said;
        if (reply._tag === "agentRuns") {
          yield* say(words.runs({ ...settings, human, name, takesTurns: reply.takesTurns }));
          return local;
        }
        if (reply._tag === "noHarness")
          return refuse(words.noHarness(settings.harness, reply.harnesses), range);
        if (reply._tag !== "agentRefused") return refuse(words.refused, range);
        if (reply.reason === "changed" && !last) continue;
        const why = {
          noAgents: words.noAgents,
          missing: words.refused,
          refused: words.refused,
          // It saw no agent of this name, and still the name is taken: by an agent that is no summoned one.
          changed: agent ? words.refused : words.nameHeld(name),
          settings: words.otherSettings(name),
          occupied: words.nameHeld(name),
          down: words.down(name),
          notStarted: words.notStarted(name),
        };
        return refuse(why[reply.reason], range);
      }
      return refuse(words.refused, range);
    });

    /** `missing` is the answer when the agent is gone already. */
    const end = Effect.fnUntraced(function* (
      agent: Agent,
      how: "stop" | "kill",
      range: Range,
      missing: Reply,
    ): Effect.fn.Return<Reply> {
      const signed = yield* sign(agent);
      if (!signed) return refuse(words.noDevice, range);
      const { reply, said } = yield* send(
        { _tag: "stopAgent", id: agent.id, ...signed, how },
        range,
      );
      if (!reply) return said;
      if (reply._tag === "agentEnded") {
        yield* say([words.stopped(agent.name)]);
        return local;
      }
      return reply._tag === "agentRefused" && reply.reason === "missing"
        ? missing
        : refuse(words.refused, range);
    });

    const prepare: Remote["prepare"] = Effect.fnUntraced(function* (prompt, path, line, pin) {
      const node = read(line.source, line.entry).nodes[0];
      if (node?._tag !== "control" || (node.action !== "stop" && node.action !== "kill"))
        return yield* remote.prepare(prompt, path, line, pin);
      const { action, range } = node;
      const asked = line.question === undefined ? undefined : questions.get(line.question);
      if (asked) {
        // It ends the agent the person was asked about, and no other that has the name since.
        const reply = yield* end(
          asked.agent,
          action,
          range,
          fault("NoProcess", words.noJob, range),
        );
        if (reply._tag !== "refused" || reply.fault.code !== "offline")
          questions.delete(asked.question.id);
        return reply;
      }
      const reply = yield* remote.prepare(prompt, path, line, pin);
      const name = node.actor.text;
      // A `--yes` answers a question. With none it was meant for a job, and never says that an agent may go.
      if (
        reply._tag !== "refused" ||
        reply.fault.code !== "NoProcess" ||
        node.yes ||
        !pin ||
        !isName(name)
      )
        return reply;
      const found = yield* look(name, pin);
      if (found === "away") return again(words.unknown, range);
      if (typeof found === "string" || !found.agent) return reply;
      const agent = { id: found.agent.id, name };
      if (!found.had) return yield* end(agent, action, range, reply);
      const question = { id: "agent:" + agent.id, ...words.question(name, action) };
      questions.set(question.id, { agent, question });
      return { _tag: "confirmationRequired", question } as const;
    });
    return {
      ...remote,
      prepare,
      summon,
      notices: (pin) =>
        Effect.map(remote.notices?.(pin) ?? Effect.succeed([]), (items) => [...items, ...lines]),
      confirmations: (pin) =>
        Effect.map(remote.confirmations?.(pin) ?? Effect.succeed([]), (items) => [
          ...items,
          ...[...questions.values()].map(({ question }) => question),
        ]),
    };
  };
};
