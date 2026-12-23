import { Duration, Effect, Equal, Fiber, Schema, Stream } from "effect";

import {
  Agents,
  Ended,
  NotOffered,
  type Open,
  type Permissions,
  type Selection,
  type Session,
  TurnId,
  type Update,
} from "./index.ts";

/** The permission prompt must request one harmless tool call with once options.
 * Both follow-ups should finish without needing permission. */
export interface Subject {
  readonly open: Pick<Open, "harness" | "folder" | "servers">;
  readonly choose: Required<Selection>;
  /** The values the harness confirms on open and set. Defaults to the requested words. */
  readonly resolved?: { readonly [K in keyof Selection]-?: string | null };
  readonly unavailable: Required<Selection>;
  readonly permission: string;
  readonly next: readonly [string, string];
  readonly within: Duration.Duration;
  readonly timeout: Duration.Duration;
}

export class LawFailed extends Schema.TaggedError<LawFailed>()("LawFailed", {
  harness: Schema.String,
  law: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const stream = "H2 one final end for this turn";
const usage = "H3 reported usage";
const order = "H4 cancellation and prompt order";
const permissions = "H5 permission answers";
const choices = "H6 model and effort";

type Question = Extract<Update, { _tag: "permission_request" }>;
type Answer = Extract<Update, { _tag: "permission_answered" }>;
type Expected =
  | { reason: "cancel"; reply: "cancelled" }
  | { reason: "reply" | "rule"; reply: "allow" | "reject" }
  | { reason: "timeout"; reply: "reject" };

const matches = (expected: Expected, question: Question | undefined, answer: Answer) => {
  const { reason, reply } = expected;
  if (
    answer.reason !== reason ||
    answer.reply !== reply ||
    answer.answerer !== (reason === "reply" ? "sender" : "session")
  )
    return false;
  // Automatic rules expose only the answer. A memory caller can also check the wire id.
  if (reason === "rule") return answer.optionId !== null;
  if (
    !question ||
    answer.request !== question.request ||
    answer.toolCallId !== question.toolCall.toolCallId
  )
    return false;
  if (reason === "cancel") return answer.optionId === null;
  const selected = question.options.filter((option) => option.optionId === answer.optionId);
  return selected.length === 1 && selected[0]?.kind === `${reply}_once`;
};

/** Runs once against the supplied Agents layer. Returns cancellation and its two
 * successors, then automatic allow/reject, sender allow/reject and timeout. */
export const suite = Effect.fnUntraced(function* (
  subject: Subject,
): Effect.fn.Return<ReadonlyArray<Ended>, LawFailed, Agents> {
  const agents = yield* Agents;
  const { open, choose, resolved = choose, unavailable, within, timeout } = subject;
  const { harness } = open;
  let pending = choices;
  const failed = (law: string, cause?: unknown) =>
    new LawFailed({ harness, law, message: `${harness} failed ${law}`, cause });
  if (![within, timeout].every((d) => Duration.isFinite(d) && Duration.isPositive(d)))
    return yield* failed("H1 finite positive durations");

  const acquire = (permissions: Permissions, selection: Selection = {}) =>
    Effect.acquireRelease(
      agents.open({ ...open, permissions, ...selection }),
      (session) => agents.close(session.id),
      { interruptible: true },
    );
  const selected = (s: Session) =>
    (["model", "effort"] as const).every(
      (key) => s[key].typed === choose[key] && s[key].resolved === resolved[key],
    );

  const checkChoices = Effect.gen(function* () {
    const rule = { _tag: "reject" } as const;
    const session = yield* acquire(rule);
    for (const key of ["model", "effort"] as const) {
      const missing = { [key]: unavailable[key] };
      const refused = <E, R>(action: Effect.Effect<Session, E, R>) =>
        action.pipe(
          Effect.matchEffect({
            onSuccess: () => failed(choices),
            onFailure: (cause) =>
              Schema.is(NotOffered)(cause) && cause.option === key
                ? Effect.void
                : failed(choices, cause),
          }),
        );
      yield* refused(acquire(rule, missing));
      yield* refused(agents.set(session.id, missing));
    }
    if (!selected(yield* agents.set(session.id, choose)) || !selected(yield* acquire(rule, choose)))
      return yield* failed(choices);
  }).pipe(Effect.scoped);

  const ends: Ended[] = [];
  const check = Effect.fnUntraced(function* (expected: Expected) {
    pending = permissions;
    const { reason, reply } = expected;
    const rule: Permissions =
      reason === "rule"
        ? { _tag: reply }
        : { _tag: "ask", within: reason === "timeout" ? Duration.zero : within };
    const opened = yield* acquire(rule, choose);
    if (!selected(opened)) return yield* failed(choices);
    const { id } = opened;
    const a = TurnId.make(id + "a"),
      b = TurnId.make(id + "b"),
      c = TurnId.make(id + "c");
    const sequence = [a, b, c];
    // The next turn may speak after the previous end, while its reader is still closing.
    let observedEnds = 0;
    const queue: Fiber.Fiber<void, LawFailed>[] = [];
    let question: Question | undefined;
    let answer: Answer | undefined;

    const read = (turn: TurnId, text: string): Effect.Effect<void, LawFailed> =>
      Effect.gen(function* () {
        let end: Ended | undefined;
        yield* agents.turn(id, { id: turn, text }).pipe(
          Stream.runForEach((item) =>
            Effect.gen(function* () {
              if (end || item.turn !== turn) return yield* failed(stream);
              if (reason === "cancel" && sequence[observedEnds] !== turn)
                return yield* failed(order);
              if ("usage" in item) {
                if (!Schema.is(Ended)(item)) return yield* failed(usage);
                end = item;
                observedEnds++;
                return;
              }
              if ("update" in item) return;
              if (turn !== a || answer) return yield* failed(permissions);
              if ("answerer" in item) {
                answer = item;
                return;
              }
              if (question || reason === "rule") return yield* failed(permissions);
              question = item;
              if (reason === "reply")
                yield* agents
                  .answer(id, item.request, reply)
                  .pipe(Effect.mapError((cause) => failed(permissions, cause)));
              if (reason === "cancel") {
                pending = order;
                queue.push(
                  yield* Effect.forkChild(read(b, subject.next[0]), { startImmediately: true }),
                );
                queue.push(
                  yield* Effect.forkChild(read(c, subject.next[1]), { startImmediately: true }),
                );
                yield* agents.cancel(id, turn);
              }
            }),
          ),
        );
        if (!end) return yield* failed(stream);
        if (turn === a && (!answer || !matches(expected, question, answer)))
          return yield* failed(permissions);
        if (
          reason === "cancel" &&
          (sequence[ends.length] !== turn || (turn === a) !== (end.reason === "cancelled"))
        )
          return yield* failed(order);
        ends.push(end);
      }).pipe(
        Effect.mapError((error) => (Schema.is(LawFailed)(error) ? error : failed(stream, error))),
      );

    pending = stream;
    yield* read(a, subject.permission);
    pending = stream;
    for (const reader of queue) yield* Fiber.join(reader);
    pending = usage;
    if (!Equal.equals((yield* agents.session(id)).last, ends.at(-1))) return yield* failed(usage);
  }, Effect.scoped);

  return yield* Effect.gen(function* () {
    yield* checkChoices;
    yield* check({ reason: "cancel", reply: "cancelled" });
    for (const reason of ["rule", "reply"] as const) {
      for (const reply of ["allow", "reject"] as const) yield* check({ reason, reply });
    }
    yield* check({ reason: "timeout", reply: "reject" });
    return ends;
  }).pipe(
    Effect.mapError((error) => (Schema.is(LawFailed)(error) ? error : failed(pending, error))),
    Effect.timeoutOrElse({ duration: timeout, orElse: () => failed(`${pending} (timed out)`) }),
  );
});
