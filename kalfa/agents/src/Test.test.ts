import type {
  RequestPermissionRequest,
  SessionConfigOption,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import * as Test from "@kalfa/agents/test";
import { Deferred, Duration, Effect, Fiber, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import {
  Agents,
  type Ended,
  HarnessFailed,
  NotOffered,
  RequestId,
  type Session,
  type SessionId,
  TurnId,
  type Update,
} from "./index.ts";
import * as Memory from "./memory.ts";
import { draw, layer, options } from "./Peer.test-support.ts";

const input = {
  ...draw,
  key: Schema.String,
  level: Schema.String,
  messages: Schema.Array(Schema.String),
};
type Draw = { [K in keyof typeof input]: (typeof input)[K]["Type"] };
type Service = Agents["Service"];
type Item = Update | Ended;
const normal = { reason: "end_turn", tokens: null } as const;
const fixture = ({ n, text, key, level, messages }: Draw) => {
  const open = options(n, `row-${n}`);
  const choose = { model: "m-" + text, effort: "e-" + level };
  const subject: Test.Subject = {
    open,
    choose,
    unavailable: { model: "missing-" + text, effort: "missing-" + level },
    permission: "ask-" + text,
    next: ["b-" + text, "c-" + text],
    within: Duration.millis(n + 1),
    timeout: Duration.millis(n),
  };
  const select = (category: string, id: string, value: string): SessionConfigOption => ({
    type: "select",
    category,
    id,
    name: key,
    currentValue: "initial-" + value,
    options: [value, "initial-" + value].map((word) => ({ value: word, name: key })),
  });
  const offers = [
    select("mode", "model", subject.unavailable.model),
    select("mode", "thought_level", subject.unavailable.effort),
    select("thought_level", "a-" + key, choose.effort),
    select("model", "b-" + key, choose.model),
  ];
  const yes = "yes-" + key,
    no = "no-" + level;
  const request: Omit<RequestPermissionRequest, "sessionId"> = {
    toolCall: { toolCallId: "tool-" + key, title: text },
    options: [
      { kind: "allow_always", name: "Allow", optionId: "all-" + key },
      { kind: "reject_always", name: "Reject", optionId: "none-" + key },
      { kind: "allow_once", name: "Reject", optionId: yes },
      { kind: "reject_once", name: "Allow", optionId: no },
    ],
  };
  const updates: SessionUpdate[] = messages.map((title) => ({
    sessionUpdate: "session_info_update",
    title,
  }));
  const script = [
    { ...normal, request },
    { ...normal, updates },
    {
      reason: "max_tokens",
      tokens: { input: n, output: n + 1, cached: null },
      updates: [{ sessionUpdate: "usage_update", used: n + 2, size: n + 3 }],
    },
  ] as const;
  const memory = Memory.row(script, { offers });
  const run = (change: (agents: Service) => Service = (a) => a) =>
    Agents.use((a) => {
      const ids = new Set<SessionId>();
      const changed = change(a);
      return Test.suite(subject).pipe(
        Effect.updateService(Agents, () => ({
          ...changed,
          open: (to) =>
            changed.open(to).pipe(Effect.tap((session) => Effect.sync(() => ids.add(session.id)))),
        })),
        Effect.ensuring(
          Effect.suspend(() =>
            Effect.forEach(ids, (id) =>
              Effect.gen(function* () {
                expect(yield* Effect.result(a.session(id))).toMatchObject({
                  _tag: "Failure",
                  failure: { _tag: "NoSession" },
                });
              }),
            ),
          ),
        ),
      );
    }).pipe(Effect.provide(layer({ [open.harness]: memory })));
  const fails = Effect.fnUntraced(function* (
    change: (agents: Service) => Service,
    law: string,
    stalled?: Deferred.Deferred<void>,
  ) {
    const limit = Duration.millis(n + 2);
    const result = yield* Effect.forkChild(
      Effect.result(run(change)).pipe(
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () => Effect.die("Suite missed its deadline"),
        }),
      ),
    );
    if (stalled) {
      yield* Deferred.await(stalled);
      yield* TestClock.adjust(limit);
    }
    const observed = yield* Fiber.join(result);
    if (Result.isSuccess(observed)) return expect.fail(`Expected ${law} to fail`);
    const error = observed.failure;
    expect(error).toMatchObject({ _tag: "LawFailed", harness: open.harness });
    expect(error.law).toContain(law);
    expect(error.message).toContain(open.harness);
    expect(error.message).toContain(error.law);
    expect(error.message).not.toContain(subject.permission);
    return error;
  });
  const changeNext =
    (alter: (stream: ReturnType<Service["turn"]>) => ReturnType<Service["turn"]>, index = 0) =>
    (a: Service): Service => ({
      ...a,
      turn: (id, prompt) => {
        const stream = a.turn(id, prompt);
        return prompt.text === subject.next[index] ? alter(stream) : stream;
      },
    });
  return { run, fails, changeNext, memory, subject, script, offers, yes, no };
};

it.effect.prop("H1 One call runs the suite for the supplied row", input, (value) =>
  Effect.gen(function* () {
    const { run, memory, subject } = fixture(value);
    const ends = yield* run();
    expect(ends.map((end) => end.reason)).toStrictEqual([
      "cancelled",
      "end_turn",
      "max_tokens",
      ...Array(5).fill("end_turn"),
    ]);
    expect(memory.prompts).toBe(8);
    const legacy = Memory.row([normal]);
    yield* Agents.use((agents) =>
      Effect.gen(function* () {
        const { id } = yield* agents.open(options(value.n));
        expect(yield* agents.prompt(id, { text: subject.permission })).toMatchObject({
          reason: "end_turn",
          usage: { tokens: null },
        });
      }),
    ).pipe(Effect.provide(layer({ first: legacy })));
  }),
);

it.effect.prop(
  "H2 Every successful stream ends exactly once, last, for its own turn",
  input,
  (value) =>
    Effect.gen(function* () {
      const { fails, changeNext } = fixture(value);
      const cause = new HarnessFailed({ operation: "prompt" });
      const foreign = TurnId.make("foreign-" + value.key);
      const stalled = yield* Deferred.make<void>();
      for (const fault of ["missing", "twice", "tail", "foreign", "error", "stall"]) {
        const error = yield* fails(
          changeNext((stream) =>
            stream.pipe(
              Stream.flatMap((item): Stream.Stream<Item, HarnessFailed> => {
                if (!("usage" in item)) return Stream.succeed(item);
                if (fault === "missing") return Stream.empty;
                if (fault === "twice") return Stream.make(item, item);
                if (fault === "foreign") return Stream.succeed({ ...item, turn: foreign });
                if (fault === "tail")
                  return Stream.make<[Item, Item]>(item, {
                    _tag: "update",
                    turn: item.turn,
                    update: { sessionUpdate: "session_info_update", title: value.text },
                  });
                if (fault === "error") return Stream.fail(cause);
                return Stream.concat(
                  Stream.succeed(item),
                  Stream.fromEffect(
                    Effect.andThen(Deferred.succeed(stalled, undefined), Effect.never),
                  ),
                );
              }),
            ),
          ),
          "H2",
          fault === "stall" ? stalled : undefined,
        );
        if (fault === "error") expect(error.cause).toBe(cause);
      }
    }),
);

it.effect.prop("H3 Usage preserves what the row reported", input, (value) =>
  Effect.gen(function* () {
    const { script, offers, subject, fails, changeNext } = fixture(value);
    const { n } = value;
    for (const tokens of [
      null,
      { input: 0, output: 0, cached: 0 },
      ...[null, 0, n].map((cached) => ({ input: n, output: n + 1, cached })),
    ]) {
      const memory = Memory.row([{ ...script[0], tokens }, script[1], script[2]], { offers });
      const ends = yield* Test.suite(subject).pipe(
        Effect.provide(layer({ [subject.open.harness]: memory })),
      );
      expect(ends.map((end) => end.usage.tokens)).toStrictEqual([
        tokens,
        null,
        script[2].tokens,
        tokens,
        tokens,
        tokens,
        tokens,
        tokens,
      ]);
    }
    for (const count of [-n, n]) {
      yield* fails(
        changeNext(
          Stream.map((item) =>
            "usage" in item
              ? { ...item, usage: { tokens: { input: count, output: n, cached: null } } }
              : item,
          ),
          count > 0 ? 1 : 0,
        ),
        "H3",
      );
    }
  }),
);

it.effect.prop(
  "H4 Cancel reaches the waiting turn, queued prompts run in order and the session remains usable",
  input,
  (value) =>
    Effect.gen(function* () {
      const { fails, run, subject, memory } = fixture(value);
      const [b, c] = subject.next;
      const started: string[] = [];
      const ends = yield* run((a) => ({
        ...a,
        turn: (id, prompt) =>
          Stream.suspend(() => {
            started.push(prompt.text);
            return a.turn(id, prompt);
          }),
        cancel: (id, turn) => {
          expect(started).toStrictEqual([subject.permission, b, c]);
          expect(memory.prompts).toBe(1);
          return a.cancel(id, turn);
        },
      }));
      expect(new Set(ends.slice(0, 3).map((end) => end.turn)).size).toBe(3);
      expect(ends.slice(0, 3).map((end) => end.reason)).toStrictEqual([
        "cancelled",
        "end_turn",
        "max_tokens",
      ]);
      expect(memory.outcomes[0]).toStrictEqual({ outcome: "cancelled" });
      const waiting = yield* Deferred.make<void>();
      yield* fails(
        (a) => ({ ...a, cancel: () => Deferred.succeed(waiting, undefined).pipe(Effect.asVoid) }),
        "H4",
        waiting,
      );
      yield* fails(
        (a) => ({
          ...a,
          turn: (id, prompt) =>
            a
              .turn(id, prompt)
              .pipe(
                Stream.map((item) =>
                  "usage" in item && item.reason === "cancelled"
                    ? { ...item, reason: "end_turn" }
                    : item,
                ),
              ),
        }),
        "H4",
      );
      // Let the queued reader speak before cancellation, then keep every real end in order.
      for (const queued of subject.next) {
        const spoke = yield* Deferred.make<void>();
        yield* fails(
          (a) => ({
            ...a,
            turn: (id, prompt) => {
              const stream = a.turn(id, prompt);
              if (prompt.text !== queued || !prompt.id) return stream;
              const early: Update = {
                _tag: "update",
                turn: prompt.id,
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: value.text },
                },
              };
              return Stream.concat(
                Stream.fromEffect(Effect.as(Deferred.succeed(spoke, undefined), early)),
                stream,
              );
            },
            cancel: (id, turn) => Effect.andThen(Deferred.await(spoke), a.cancel(id, turn)),
          }),
          "H4",
        );
      }
      // B has delivered its end. Let C report usage while B's reader is still draining.
      const ended = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
      const reported = yield* Deferred.make<void>();
      const release = Deferred.succeed(reported, undefined);
      yield* run((a) => ({
        ...a,
        turn: (id, prompt) => {
          const stream = a.turn(id, prompt);
          if (prompt.text === b)
            return stream.pipe(
              Stream.onEnd(
                Effect.andThen(Deferred.complete(ended, Effect.fiber), Deferred.await(reported)),
              ),
            );
          if (prompt.text === c)
            return stream.pipe(
              Stream.tap((item) =>
                "usage" in item
                  ? Effect.asVoid(
                      Effect.andThen(release, Effect.flatMap(Deferred.await(ended), Fiber.await)),
                    )
                  : Effect.asVoid(Deferred.await(ended)),
              ),
              Stream.ensuring(release),
            );
          return stream;
        },
      }));
      // The ends still arrive in order, but now C closes before B.
      const lastReader = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
      yield* fails(
        (a) => ({
          ...a,
          turn: (id, prompt) => {
            const stream = a.turn(id, prompt);
            if (prompt.text === b)
              return stream.pipe(
                Stream.onEnd(Effect.flatMap(Deferred.await(lastReader), Fiber.await)),
              );
            if (prompt.text === c)
              return stream.pipe(Stream.onEnd(Deferred.complete(lastReader, Effect.fiber)));
            return stream;
          },
        }),
        "H4",
      );
      const later = yield* Deferred.make<void>();
      yield* fails(
        (a) => ({
          ...a,
          turn: (id, prompt) => {
            const stream = a.turn(id, prompt);
            if (prompt.text === b) return Stream.unwrap(Effect.as(Deferred.await(later), stream));
            if (prompt.text === c)
              return stream.pipe(Stream.ensuring(Deferred.succeed(later, undefined)));
            return stream;
          },
        }),
        "H4",
      );
    }),
);

it.effect.prop(
  "H5 Permissions select only the once option and the sender can answer a pending request",
  input,
  (value) =>
    Effect.gen(function* () {
      const { fails, run, memory, yes, no, offers, subject, script } = fixture(value);
      const silent = Memory.row([normal], { offers });
      const missing = yield* Test.suite(subject).pipe(
        Effect.provide(layer({ [subject.open.harness]: silent })),
        Effect.flip,
      );
      expect(missing.law).toContain("H5");
      yield* run((a) => ({
        ...a,
        turn: (id, prompt) =>
          a.turn(id, prompt).pipe(
            Stream.tap((item) =>
              Effect.sync(() => {
                if ("answerer" in item && item.reason === "rule")
                  expect(item.optionId).toBe(item.reply === "allow" ? yes : no);
              }),
            ),
          ),
      }));
      expect(memory.outcomes).toStrictEqual([
        { outcome: "cancelled" },
        ...[yes, no, yes, no, no].map((optionId) => ({ outcome: "selected", optionId })),
      ]);
      yield* fails(
        (a) => ({
          ...a,
          turn: (id, prompt) =>
            a.turn(id, prompt).pipe(
              Stream.flatMap((item) =>
                "answerer" in item && item.reason === "rule"
                  ? Stream.make<[Item, Item]>(
                      {
                        ...script[0].request,
                        _tag: "permission_request",
                        turn: item.turn,
                        request: item.request,
                      },
                      item,
                    )
                  : Stream.succeed(item),
              ),
            ),
        }),
        "H5",
      );
      for (const fault of ["missing", "sender", "reply", "reason", "id", "request", "tool"]) {
        yield* fails(
          (a) => ({
            ...a,
            turn: (id, prompt) =>
              a.turn(id, prompt).pipe(
                Stream.filter(
                  (item) => !(fault === "missing" && "answerer" in item && item.reason === "rule"),
                ),
                Stream.map((item): Item => {
                  if (!("answerer" in item) || item.reason !== "reply") return item;
                  if (fault === "sender") return { ...item, answerer: "session" };
                  if (fault === "reply") return { ...item, reply: "cancelled" };
                  if (fault === "reason") return { ...item, reason: "timeout" };
                  if (fault === "id") return { ...item, optionId: "all-" + value.key };
                  if (fault === "request")
                    return { ...item, request: RequestId.make("wrong-" + value.key) };
                  return { ...item, toolCallId: "wrong-" + value.key };
                }),
              ),
          }),
          "H5",
        );
      }
    }),
);

it.effect.prop("H6 Model and effort follow their category", input, (value) =>
  Effect.gen(function* () {
    const { run, fails, offers, subject, memory } = fixture(value);
    const initial = structuredClone(offers);
    yield* run();
    expect(offers).toStrictEqual(initial);
    const resolved = { model: "actual-" + value.text, effort: "level-" + value.level };
    const different = { ...subject, resolved };
    for (const [wrong, option] of [
      [null, null],
      ["open", "model"],
      ["open", "effort"],
      ["set", "model"],
      ["set", "effort"],
    ]) {
      const confirm =
        (path: string) =>
        (s: Session): Session => ({
          ...s,
          model:
            wrong === path && option === "model"
              ? s.model
              : { ...s.model, resolved: resolved.model },
          effort:
            wrong === path && option === "effort"
              ? s.effort
              : { ...s.effort, resolved: resolved.effort },
        });
      const result = yield* Test.suite(different).pipe(
        Effect.updateService(Agents, (a) => ({
          ...a,
          open: (to) => Effect.map(a.open(to), confirm("open")),
          set: (id, to) => Effect.map(a.set(id, to), confirm("set")),
        })),
        Effect.provide(layer({ [subject.open.harness]: memory })),
        Effect.result,
      );
      if (wrong === null) {
        if (Result.isFailure(result)) return yield* result.failure;
      } else
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "LawFailed", law: expect.stringContaining("H6") },
        });
    }
    yield* Agents.use((a) =>
      Effect.gen(function* () {
        const opened = yield* a.open(options(value.n));
        expect(opened.model.resolved).toBe("initial-" + subject.choose.model);
        expect(opened.effort.resolved).toBe("initial-" + subject.choose.effort);
      }),
    ).pipe(Effect.provide(layer({ first: memory })));
    for (const option of ["model", "effort"] as const) {
      const other = option === "model" ? "effort" : "model";
      yield* fails(
        (a) => ({
          ...a,
          open: (to) =>
            a.open(to).pipe(Effect.map((s) => ({ ...s, [option]: { ...s[option], typed: null } }))),
        }),
        "H6",
      );
      yield* fails(
        (a) => ({
          ...a,
          set: (id, to) => a.set(id, to).pipe(Effect.map((s) => ({ ...s, [option]: s[other] }))),
        }),
        "H6",
      );
      yield* fails(
        (a) => ({
          ...a,
          open: (to) =>
            to[option] === subject.unavailable[option]
              ? Effect.fail(new NotOffered({ option: other }))
              : a.open(to),
        }),
        "H6",
      );
      yield* fails(
        (a) => ({
          ...a,
          set: (id, to) =>
            to[option] === subject.unavailable[option] ? a.session(id) : a.set(id, to),
        }),
        "H6",
      );
    }
  }),
);

it.effect.prop(
  "T1 every session that takes a turn runs on the chosen model and effort",
  input,
  (value) =>
    Effect.gen(function* () {
      const { run, fails, subject } = fixture(value);
      const { choose } = subject;
      let turns = 0;
      yield* run((a) => ({
        ...a,
        turn: (id, prompt) =>
          Stream.unwrap(
            Effect.gen(function* () {
              turns++;
              const { model, effort } = yield* a.session(id);
              expect([model, effort]).toStrictEqual([
                { typed: choose.model, resolved: choose.model },
                { typed: choose.effort, resolved: choose.effort },
              ]);
              return a.turn(id, prompt);
            }).pipe(Effect.orDie),
          ),
      }));
      expect(turns).toBe(8);
      // The first session with the whole choice is H6's own. Each later one takes a turn, and no turn may start in one
      // that the harness opened on something else.
      for (const option of ["model", "effort"] as const) {
        for (const at of [1, 2, 3, 4, 5, 6]) {
          let opened = 0;
          let wrong: SessionId | undefined;
          yield* fails(
            (a) => ({
              ...a,
              open: (to) =>
                a.open(to).pipe(
                  Effect.map((session) => {
                    if (to.model === undefined || to.effort === undefined || opened++ !== at)
                      return session;
                    wrong = session.id;
                    return { ...session, [option]: { ...session[option], resolved: "other" } };
                  }),
                ),
              turn: (id, prompt) => {
                if (id === wrong) expect.fail("a turn on another " + option);
                return a.turn(id, prompt);
              },
            }),
            "H6",
          );
          expect(wrong).toBeDefined();
        }
      }
    }),
);
