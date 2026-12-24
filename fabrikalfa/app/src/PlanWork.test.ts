// B2: `plan_work` by itself, on a Ledger journal, with a host that gives every answer its contracts have. The expected event of each answer is
// written by hand from the approved table of ticket 3837.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { check as comparison } from "@kalfa/fabrika/work/check_plan";
import * as work from "@kalfa/fabrika/work/plan_work";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program, Tool } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, Fiber, Layer, Option, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

type Checked = typeof work.check.answer.Type;
type Prepared = typeof work.prepared.success.Type.outcome;
type Answered = typeof work.answer.answer.Type;
type Asking = Parameters<work.Prepare["Service"]["call"]>[0];
const unavailable = { _tag: "unavailable" } as const;

/** Whose role brief the project cannot use, as `plan_work` is told it. */
const noBrief = ["no_planner_brief", "no_builder_brief", "no_reviewer_brief"] as const;
type NoBrief = (typeof noBrief)[number];
const start = Result.getOrThrow(
  Program.bind({ declaration: work.declaration, implementation: work.implementation }),
);

// Plant: drop a check of the copied schemas, such as the one that a revision is above zero.
it("B2 type: a host can give only the outcomes of the plan, and an answer names the question it is for", () => {
  expectTypeOf<Prepared["_tag"]>().toEqualTypeOf<"ready" | "asks" | "blocked">();
  expectTypeOf<Answered["_tag"]>().toEqualTypeOf<"ready" | "asks" | "blocked" | "unavailable">();
  // The free check of a job says one thing more than `check_plan`: whose brief the project cannot use.
  type Wait<A> = Extract<A, { _tag: "wait" }>;
  type Compared = typeof comparison.answer.Type;
  expectTypeOf<Exclude<Checked, Wait<Checked>>>().toEqualTypeOf<
    Exclude<Compared, Wait<Compared>>
  >();
  expectTypeOf<Wait<Checked>["reason"]>().toEqualTypeOf<Wait<Compared>["reason"] | NoBrief>();
  expectTypeOf<Wait<Checked>["plan"]>().toEqualTypeOf<Wait<Compared>["plan"]>();
  // An answer never says that another planning turn failed, and a planning turn never says that an answer needs one.
  expectTypeOf<Extract<Prepared, { _tag: "blocked" }>["why"]>().toEqualTypeOf<
    | "denied"
    | "unverified"
    | "ambiguous"
    | "cut"
    | "stopped"
    | "unreadable"
    | "long"
    | "changed"
    | "repeated"
    | "asker"
    | "payer"
    | "start"
    | "lost"
    | "agent"
    | NoBrief
  >();
  expectTypeOf<Extract<Answered, { _tag: "blocked" }>["why"]>().toEqualTypeOf<
    "denied" | "unverified" | "ambiguous" | "long" | "changed" | "another" | "lost"
  >();
  // A program imports no other program, so this one writes these schemas again. The pack's own tests hold every brief alike.
  const checked = JSON.stringify(Schema.toJsonSchemaDocument(work.check.answer));
  const names = JSON.stringify(noBrief).slice(1, -1);
  expect(checked.split(names)).toHaveLength(2);
  expect(checked.replace("," + names, "")).toBe(
    JSON.stringify(Schema.toJsonSchemaDocument(comparison.answer)),
  );
  const { inputs, events, args } = Result.getOrThrow(Program.inspect(work.declaration));
  expect(Object.keys(args)).toEqual(["ticket", "by"]);
  expect(Object.keys(events).toSorted()).toEqual(["asks", "blocked", "needs_plan", "ready"]);
  expect(Object.entries(inputs).map(([name, { actions }]) => [name, actions])).toEqual([
    ["check", []],
    ["prepare", ["turn"]],
    ["answer", ["publish"]],
    ["@prepared", []],
  ]);
  for (const event of Object.values(events)) expect(event.final).toBeUndefined();
});

/** What a law's host was asked, and what it gives next. Each call takes one answer, and the last one stays. */
const hosts = () => {
  const calls: { readonly name: "check" | "prepare" | "answer"; readonly input: unknown }[] = [];
  const asking: Asking[] = [];
  const give = { check: [] as Checked[], answer: [] as Answered[] };
  const next = <A>(answers: A[]) => (answers.length > 1 ? answers.shift()! : answers[0]!);
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(work.Check, {
        contract: work.check,
        call: (input) =>
          Effect.sync(() => {
            calls.push({ name: "check", input });
            return next(give.check);
          }),
      }),
      Effect.provideService(work.Prepare, {
        contract: work.prepare,
        call: (input) =>
          Effect.sync(() => {
            const { token: _token, ...rest } = input;
            calls.push({ name: "prepare", input: rest });
            asking.push(input);
          }),
      }),
      Effect.provideService(work.Answer, {
        contract: work.answer,
        call: (input) =>
          Effect.sync(() => {
            calls.push({ name: "answer", input });
            return next(give.answer);
          }),
      }),
    );
  return { calls, asking, give, provide };
};

const Row = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      value: Schema.Struct({
        events: Schema.Array(Schema.Struct({ name: Schema.String, data: Schema.Json })),
      }),
    }),
  }),
});
/** Every event the process has published, in order, from its own journal. */
const publishedBy = Effect.fnUntraced(function* (process: string) {
  const ledger = yield* Ledger;
  const streams = yield* Stream.runCollect(ledger.streams("journal/" + process));
  const rows = yield* Stream.runCollect(ledger.read(streams[0]!, Revision.make(0)));
  return rows.flatMap(({ body }) =>
    Option.match(Schema.decodeUnknownOption(Row)(body), {
      onNone: () => [],
      onSome: ({ record }) => record.msg.value.events.map(({ name, data }) => ({ name, data })),
    }),
  );
});

const published = publishedBy("plan_work");

const Used = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({ _tag: Schema.Literal("answered"), tool: Schema.String }),
  }),
});
/** Each tool use whose answer the process saved. All tries of one use are one request, to one saved host. */
const used = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const rows = yield* Stream.runCollect(ledger.read("journal/plan_work", Revision.make(0)));
  return rows.flatMap(({ body }) =>
    Option.match(Schema.decodeUnknownOption(Used)(body), {
      onNone: () => [],
      onSome: ({ record }) => [record.msg.tool],
    }),
  );
});

const saved = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: S["Type"]) =>
  Schema.decodeUnknownSync(Schema.Json)(
    Schema.encodeUnknownSync(Schema.toCodecJson(schema))(value),
  );

const { brief: Brief, plan: Plan } = work.declaration.events.ready.fields;
const Differences = comparison.answer.cases.stale.fields.differences;
const draws = {
  ids: Schema.Tuple([
    Program.DeliveryId,
    Program.DeliveryId,
    Program.DeliveryId,
    Program.DeliveryId,
  ]),
  ticket: Program.PositiveInt,
  name: Schema.NonEmptyString,
  stamp: Schema.String,
  brief: Brief,
  /** The ticket as the host reads it, which can be newer than the brief that was sent. */
  today: Brief,
  plan: Plan,
  differences: Differences,
  question: work.Question,
  again: work.Question,
  /** How often a host is away before it answers. */
  away: Schema.Literals([1, 2, 5]),
};
const settings = { arbitrary: { seed: 3837, runs: runsFor({ fast: 3, full: 25 }) } };

const reasons = {
  denied: "The plan check was refused.",
  unverified: "Verify the plan and its inputs before continuing.",
  ambiguous: "Choose which plan to check.",
  cut: "The planner's turn was cut off.",
  stopped: "The planner stopped before it was done.",
  unreadable: "The planner's answer could not be read. Run plan again to pay for a new one.",
  long: "The plan is too long. Split the ticket or raise plan.bytes.",
  changed: "The ticket changed while the plan was written. Run plan again for the new words.",
  another: "This answer needs another planning turn. Run plan again to pay for it.",
  repeated: "This job already had its planning turn. Run plan again to pay for another.",
  asker: "The person who asked may not use this agent here. Ask someone who may.",
  payer:
    "Nobody pays for this agent here. Its owner is not in this project, or may not use this room.",
  start: "The agent could not start. Look at its computer, then run plan again.",
  lost: "This job no longer holds the ticket. Run plan again.",
  agent: "This name is not an agent that can plan. Choose another with --by.",
  no_planner_brief:
    "The planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  no_builder_brief:
    "The builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  no_reviewer_brief:
    "The reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
} as const;

// Plants: `needs_plan` for `unavailable`; for `ambiguous`; keep the old brief beside a found plan; give a new question the old id; leave the
// question open after its plan, or close it after a refusal; ask the host when no question is open; show the typed choice, not the saved one; ask
// under a new id at each try, or outside a tool, so that each try is a new request; drop the metadata of a request.
it.effect.prop(
  "B2 each input ends in the one event its host's answer has in the table, and a host that is away gives none and is asked again",
  draws,
  ({ ids, ticket, name, stamp, brief, today, plan, differences, question, again, away }) =>
    Effect.gen(function* () {
      const given = { ticket, by: { name } };
      // Drawn ids can be equal, and two requests never are.
      const [checking, preparing, choosing, choosing2] = ids.map((id, n) =>
        Program.DeliveryId.make(n + id.slice(0, 200)),
      ) as [Program.DeliveryId, Program.DeliveryId, Program.DeliveryId, Program.DeliveryId];
      const metadata = { stamp };
      const send = (
        message:
          | { readonly _tag: "check"; readonly data: { readonly brief: typeof brief } }
          | { readonly _tag: "prepare"; readonly data: { readonly brief: typeof brief } }
          | { readonly _tag: "answer"; readonly data: { readonly choice: string } }
          | { readonly _tag: "@prepared"; readonly data: typeof work.prepared.answer.Type },
        id: Program.DeliveryId,
      ) => Program.deliver(message, { id, metadata });
      const json = {
        brief: saved(Brief, brief),
        today: saved(Brief, today),
        plan: saved(Plan, plan),
      };
      const [offered, other] = [question.choices[0]!.name, again.choices[1]!.name];

      /** Runs the process on its journal with these messages, for as long as its host is away. */
      const run = Effect.fnUntraced(function* (
        host: ReturnType<typeof hosts>,
        messages: readonly (() => ReturnType<typeof send>)[],
      ) {
        const fiber = yield* Stream.fromIterable(messages).pipe(
          Stream.rechunk(1),
          Stream.map((message) => message()),
          start(given),
          Stream.runDrain,
          host.provide,
          Effect.provide(JournalLedger.layer()),
          Effect.forkChild,
        );
        for (let n = 0; n < 60 && !fiber.pollUnsafe(); n++) yield* TestClock.adjust("1 second");
        const exit = fiber.pollUnsafe();
        yield* Fiber.interrupt(fiber);
        return exit;
      });
      const inLedger = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provide(effect, Memory.layer());
      const blocked = (why: keyof typeof reasons) => ({
        name: "blocked",
        data: { why: reasons[why] },
      });
      const ready = { name: "ready", data: { brief: json.today, plan: json.plan } };

      // The free check.
      const needed = { name: "needs_plan", data: { brief: json.brief } };
      const checks: readonly (readonly [Checked, unknown])[] = [
        [{ _tag: "ready", brief: today, plan }, ready],
        [{ _tag: "absent" }, needed],
        [{ _tag: "stale", plan, differences }, needed],
        [{ _tag: "wait", reason: "denied" }, blocked("denied")],
        [{ _tag: "wait", reason: "unverified", plan }, blocked("unverified")],
        [{ _tag: "wait", reason: "ambiguous" }, blocked("ambiguous")],
        ...noBrief.map((reason) => [{ _tag: "wait", reason }, blocked(reason)] as const),
      ];
      const check = () => send({ _tag: "check", data: { brief } }, checking);
      const checkCall = {
        name: "check",
        input: { id: checking, metadata, args: given, brief },
      };
      for (const [answer, event] of checks)
        yield* Effect.gen(function* () {
          const host = hosts();
          host.give.check.push(...Array.from({ length: away }, () => unavailable), answer);
          expect(Exit.isSuccess((yield* run(host, [check]))!), answer._tag).toBe(true);
          expect(yield* published, answer._tag).toEqual([event]);
          expect(host.calls).toEqual(Array.from({ length: away + 1 }, () => checkCall));
          expect(yield* used).toEqual(["plan_work.check"]);
        }).pipe(inLedger);
      yield* Effect.gen(function* () {
        const host = hosts();
        host.give.check.push(unavailable);
        expect(yield* run(host, [check])).toBeUndefined();
        expect(yield* published).toEqual([]);
        expect(host.calls.length).toBeGreaterThan(5);
        // Nothing was decided, so the next life asks for the same thing.
        host.give.check.splice(0, 1, { _tag: "absent" });
        yield* run(host, []);
        expect(yield* published).toEqual([needed]);
        expect(host.calls.every((call) => JSON.stringify(call) === JSON.stringify(checkCall))).toBe(
          true,
        );
      }).pipe(inLedger);

      // The planning turn. Its answer comes back later, and twice.
      const prepare = () => send({ _tag: "prepare", data: { brief } }, preparing);
      const reply = (host: ReturnType<typeof hosts>, outcome: Prepared) => () => {
        const { token, id } = host.asking.at(-1)!;
        return send(
          { _tag: "@prepared", data: Tool.succeed(token, { request: id, outcome }) },
          Program.DeliveryId.make("reply-" + host.asking.length),
        );
      };
      const asks = (id: string, { question, choices }: typeof work.Question.Type) => ({
        name: "asks",
        data: { id, question, choices },
      });
      const outcomes: readonly (readonly [Prepared, unknown])[] = [
        [{ _tag: "ready", brief: today, plan }, ready],
        [{ _tag: "asks", ...question }, asks(preparing, question)],
        ...(
          [
            "denied",
            "unverified",
            "ambiguous",
            "cut",
            "stopped",
            "unreadable",
            "long",
            "changed",
            "repeated",
            "asker",
            "payer",
            "start",
            "lost",
            "agent",
            ...noBrief,
          ] as const
        ).map((why) => [{ _tag: "blocked", why }, blocked(why)] as const),
      ];
      const prepareCall = {
        name: "prepare",
        input: { id: preparing, metadata, args: given, brief },
      };
      for (const [outcome, event] of outcomes)
        yield* Effect.gen(function* () {
          const host = hosts();
          yield* run(host, [prepare]);
          expect(yield* published).toEqual([]);
          const label = JSON.stringify(outcome);
          yield* run(host, [reply(host, outcome), reply(host, outcome)]);
          expect(yield* published, label).toEqual([event]);
          // A new life asks for the same turn with the same token until the answer is there.
          expect(new Set(host.asking.map(({ token }) => token.id)).size).toBe(1);
          for (const call of host.calls) expect(call).toEqual(prepareCall);
        }).pipe(inLedger);

      // A person's answer.
      const choose = (choice: string, id: Program.DeliveryId) => () =>
        send({ _tag: "answer", data: { choice } }, id);
      const answerCall = (id: string, question: string, choice: string) => ({
        name: "answer",
        input: { id, metadata, args: given, question, choice },
      });
      const answers: readonly (readonly [Answered, unknown])[] = [
        [
          { _tag: "ready", brief: today, plan, choice: other },
          { ...ready, data: { ...ready.data, answered: { question: preparing, choice: other } } },
        ],
        [{ _tag: "asks", ...again }, asks(choosing, again)],
        ...(
          ["denied", "unverified", "ambiguous", "long", "changed", "another", "lost"] as const
        ).map((why) => [{ _tag: "blocked", why }, blocked(why)] as const),
      ];
      for (const [answer, event] of answers)
        yield* Effect.gen(function* () {
          const host = hosts();
          // Nobody was asked anything yet, so there is nothing to answer.
          yield* run(host, [choose(offered, choosing2)]);
          expect(host.calls).toEqual([]);
          yield* run(host, [prepare, reply(host, { _tag: "asks", ...question })]);
          const before = yield* published;
          expect(before).toEqual([asks(preparing, question)]);
          host.calls.length = 0;
          host.give.answer.push(...Array.from({ length: away }, () => unavailable), answer);
          yield* run(host, [choose(offered, choosing)]);
          const label = JSON.stringify(answer);
          expect(yield* published, label).toEqual([...before, event]);
          expect(host.calls, label).toEqual(
            Array.from({ length: away + 1 }, () => answerCall(choosing, preparing, offered)),
          );
          expect((yield* used).filter((tool) => tool === "plan_work.answer")).toHaveLength(1);
          host.calls.length = 0;
          const later = Program.DeliveryId.make("later");
          yield* run(host, [choose("late", later)]);
          // A plan ends the question. A question that came again has its own id, and any other answer leaves the first one open.
          const now =
            answer._tag === "ready" ? [] : answer._tag === "asks" ? [choosing] : [preparing];
          expect(host.calls, label).toEqual(now.map((id) => answerCall(later, id, "late")));
        }).pipe(inLedger);
    }),
  settings,
);

// Plant: let `prepare` publish `needs_plan` too.
it.effect.prop(
  "B2 the same input sent twice to a running process gives one event, and its host is asked once",
  { brief: Brief, plan: Plan, question: work.Question },
  ({ brief, plan, question }) =>
    Effect.gen(function* () {
      const host = hosts();
      const choice = question.choices[1]!.name;
      host.give.check.push({ _tag: "absent" });
      host.give.answer.push({ _tag: "ready", brief, plan, choice });
      const name = Process.Name.make("p7");
      const processes = yield* Process;
      const args = { ticket: brief.ticket, by: { name: "scribe" } };
      yield* processes
        .startChild({ name, program: start, args }, { id: "start" })
        .pipe(host.provide);
      const expected: string[] = [];
      const twice = Effect.fnUntraced(function* (message: unknown, id: string, event?: string) {
        for (let n = 0; n < 2; n++) yield* processes.send(name, message, { id });
        if (event) expected.push(event);
        for (let n = 0; n < 200; n++) yield* Effect.yieldNow;
        expect((yield* publishedBy("p7")).map(({ name }) => name)).toEqual(expected);
      });
      yield* twice({ _tag: "check", data: { brief } }, "a", "needs_plan");
      yield* twice({ _tag: "prepare", data: { brief } }, "b");
      const { token, id } = host.asking[0]!;
      const outcome = { _tag: "asks", ...question } as const;
      const data = Tool.succeed(token, { request: id, outcome });
      yield* twice({ _tag: "@prepared", data }, "c", "asks");
      // A second reply for the same use has nothing left to answer, whatever its own id.
      yield* twice({ _tag: "@prepared", data }, "d");
      yield* twice({ _tag: "answer", data: { choice } }, "e", "ready");
      expect(host.calls.map(({ name }) => name)).toEqual(["check", "prepare", "answer"]);
    }).pipe(
      Effect.provide(
        Process.layerMemory().pipe(
          Layer.provideMerge(JournalLedger.layer()),
          Layer.provideMerge(Memory.layer()),
        ),
      ),
    ),
  settings,
);

// Plant: declare the words of a question, in the contracts and on the event, as any text.
it.effect.prop(
  "B2 a question with a hidden character reaches no room, even when a host hands it over unchecked",
  {
    brief: Brief,
    plan: Plan,
    question: work.Question,
    unseen: Schema.Literals(["\u202e", "\u2066", "\u200b", "\n", "\u001b", "\u0000"]),
    field: Schema.Literals(["question", "name", "means"]),
  },
  ({ brief, plan, question, unseen, field }) =>
    Effect.gen(function* () {
      const [first, ...rest] = question.choices;
      const bad: typeof work.Question.Type =
        field === "question"
          ? { ...question, question: question.question.slice(0, 200) + unseen }
          : {
              ...question,
              choices: [{ ...first!, [field]: first![field].slice(0, 50) + unseen }, ...rest],
            };
      const host = hosts();
      const run = Effect.fnUntraced(function* (
        ...messages: readonly (() => Program.Delivery<
          | { readonly _tag: "prepare"; readonly data: { readonly brief: typeof brief } }
          | { readonly _tag: "answer"; readonly data: { readonly choice: string } }
          | { readonly _tag: "@prepared"; readonly data: typeof work.prepared.answer.Type }
        >)[]
      ) {
        return yield* Stream.fromIterable(messages).pipe(
          Stream.rechunk(1),
          Stream.map((message) => message()),
          start({ ticket: 7, by: { name: "scribe" } }),
          Stream.runDrain,
          host.provide,
          Effect.provide(JournalLedger.layer()),
          Effect.exit,
        );
      });
      const prepare = () =>
        Program.deliver({ _tag: "prepare", data: { brief } } as const, {
          id: Program.DeliveryId.make("p"),
        });
      const asks = (words: typeof question) => () =>
        Program.deliver(
          {
            _tag: "@prepared",
            data: Tool.succeed(host.asking.at(-1)!.token, {
              request: Program.DeliveryId.make("p"),
              outcome: { _tag: "asks", ...words },
            }),
          } as const,
          {},
        );
      const answer = () =>
        Program.deliver({ _tag: "answer", data: { choice: "a" } } as const, {
          id: Program.DeliveryId.make("a"),
        });
      yield* Effect.gen(function* () {
        expect(Exit.isSuccess(yield* run(prepare, asks(bad)))).toBe(false);
        expect(yield* published).toEqual([]);
      }).pipe(Effect.provide(Memory.layer()));
      for (const given of [
        { _tag: "asks", ...bad },
        { _tag: "ready", brief, plan, choice: "a" + unseen },
      ] as const)
        yield* Effect.gen(function* () {
          host.give.answer.splice(0, 1, given);
          expect(Exit.isSuccess(yield* run(prepare, asks(question), answer))).toBe(false);
          expect((yield* published).map(({ name }) => name)).toEqual(["asks"]);
        }).pipe(Effect.provide(Memory.layer()));
    }),
  settings,
);
