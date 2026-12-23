/** The restarts that wait for a member, as the prompts of a running `kalfa up` show and answer them. */
import type { EntryId } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Clock, Deferred, Effect, type Scope } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Offer } from "./ApprovalWire.ts";
import { restart as words } from "./ApprovalWords.ts";
import type { Link } from "./Connection.ts";
import type { Fabsh } from "./Fabsh.ts";
import { away, type Prompting } from "./PasskeyPrompt.ts";
import { keyOf } from "./Restart.ts";
import { type restartPrompt, unknown } from "./RestartPrompt.ts";
import { SendFailed } from "./Send.ts";
import type { Notice } from "./SendResult.ts";

type Remote = NonNullable<Fabsh["remote"]>;

/** One for a running `kalfa up`. Each prompt gets its own rows and its own lines from it. */
export const roomRestarts = (
  ask: Prompting["ask"],
  run: ReturnType<typeof restartPrompt>,
  scope: Scope.Scope,
) => {
  // An older project ends a connection that asks a question it does not know. So the first question for each connection
  // goes over one of its own, and the shared one is asked only if the project answered.
  const answers = new WeakMap<object, boolean>();
  const read = Effect.fnUntraced(function* (key: object, exchange: Link["exchange"]) {
    const known = answers.get(key);
    if (known === false) return undefined;
    if (known) {
      const reply = yield* exchange({ _tag: "restarts" }).pipe(
        Effect.mapError((connection) => new SendFailed({ reason: "unavailable", connection })),
      );
      return reply._tag === "restarts" ? reply : undefined;
    }
    const first = yield* Effect.result(ask({ _tag: "restarts" }));
    if (first._tag === "Failure") {
      if (!away(first.failure)) answers.set(key, false);
      return undefined;
    }
    // A project that could not read its ledger just then is asked anew at the next look.
    if (first.success._tag === "busy") return undefined;
    answers.set(key, first.success._tag === "restarts");
    return first.success._tag === "restarts" ? first.success : undefined;
  });
  /** `key` stands for the connection. `told` is run after each line, so the prompt shows it at once. */
  return (
    key: object,
    link: Pick<Link, "binding" | "exchange">,
    remote: Remote,
    told: () => void,
  ): Remote => {
    const lines: Notice[] = [];
    const names = new Map<string, typeof Process.Name.Type>();
    const say = (text: string) =>
      Effect.sync(() => {
        const id = "restart:" + SecureRandom.uuidV4Unsafe();
        lines.push({ id, actor: link.binding.sender.actsFor, text });
        told();
      });
    const shown = (project: string, offer: Offer, now: number) => {
      const { name, since } = offer;
      const id = keyOf(offer, offer.failed);
      names.set(id, name);
      return {
        id,
        at: since,
        by: { id: offer.id, name },
        text: words.question(project, offer),
        line: words.answer(name),
        waits: words.waits(now - since),
      };
    };
    return {
      ...remote,
      notices: (pin) =>
        Effect.map(remote.notices?.(pin) ?? Effect.succeed([]), (items) => [...items, ...lines]),
      restarts: {
        waiting: Effect.gen(function* () {
          const reply = yield* read(key, link.exchange);
          const now = yield* Clock.currentTimeMillis;
          return reply?.offers.map((offer) => shown(reply.name, offer, now)) ?? [];
        }),
        lineOf: (offer) => {
          const name = names.get(offer);
          return name && words.answer(name);
        },
        answer: Effect.fnUntraced(function* (offer: EntryId) {
          const name = names.get(offer);
          if (!name) return { _tag: "local" } as const;
          const first = yield* Deferred.make<boolean>();
          // The page may wait for minutes. The prompt takes other lines meanwhile, and closing it ends nothing.
          yield* run(name, offer, (line, refused = false) =>
            Effect.andThen(Deferred.succeed(first, refused), refused ? Effect.void : say(line)),
          ).pipe(
            Effect.catch(() => say(unknown)),
            Effect.forkIn(scope),
          );
          const refused = yield* Deferred.await(first).pipe(
            Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(false) }),
          );
          return refused
            ? {
                _tag: "refused" as const,
                fault: {
                  code: "denied",
                  range: { start: 0, end: 0 },
                  related: [],
                  explanation: words.refused(name),
                },
              }
            : ({ _tag: "local" } as const);
        }),
      },
    };
  };
};
