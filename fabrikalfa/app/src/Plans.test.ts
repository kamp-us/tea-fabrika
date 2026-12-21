import { expect, it } from "@effect/vitest";
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { CheckPlan, declaration, implementation } from "@kalfa/fabrika/work/check_plan";
import { ProjectId } from "@kalfa/identity";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Fiber, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { connectCriteria, first, proof, verified } from "./Criteria.test-support.ts";
import { differences, PlanSource } from "./Plans.ts";
import { unavailable } from "./TicketHistory.ts";
import {
  agent,
  help,
  issuer,
  memory,
  project,
  request,
  runWithJournal,
  world,
} from "./Tracker.test-support.ts";
import { empty, member, operations } from "./Work.test-support.ts";

type Brief = typeof brief.Type;
const start = Result.getOrThrow(Program.bind({ declaration, implementation }));
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 8 }) } };
const draws = { text: Schema.String, supplied: Schema.Boolean };
const ticket = 1;
const send = request("check");
const operation = "check_plan";
const answer = { question: "destination", answer: "support" };
const reads = {
  repository: "repo",
  commit: "start",
  instructions: "instructions",
  records: "records",
  planning: "prompt",
  settings: "settings",
  harness: "harness",
  model: "model",
  effort: "effort",
  answers: [answer],
};
function fixture(text: string, supplied: boolean) {
  const source = supplied ? "other" : "planner";
  const result = "result" + text;
  const origin = supplied
    ? ({ _tag: "supplied", source, result } as const)
    : ({ _tag: "planned", source, result, request: request("plan"), turn: "turn" + text } as const);
  const part = (id: string) => ({
    text: id + text,
    publication: { id, address: "https://example.org/" + id, createdAt: 1, updatedAt: 1 },
  });
  const value = {
    source,
    result,
    version: "v1",
    inputs: "inputs",
    parts: [part("one"), part("two")] as const,
    corrections: [part("A"), part("B")],
  };
  const scope = { project, ticket, accepted: 1 };
  const plan = { ...scope, ...value, request: request("record") };
  const selected = {
    _tag: "selected",
    plan,
    origin,
    saved: { ...scope, version: value.version, inputs: value.inputs, origin, reads },
    current: { project, ticket, revision: 2, reads },
  } as const;
  return { value, selected, plan };
}

const setup = Effect.fnUntraced(function* (text: string, supplied: boolean, record = true) {
  const env = yield* world();
  const db = yield* memory;
  const api = connectCriteria(env, db);
  const { value, selected, plan } = fixture(text, supplied);
  yield* api.fileTicket(request("file"), { ...help, body: text });
  if (record) yield* api.record(plan.request, ticket, 1, value);
  const pickup = yield* api.brief();
  const reader = env.connect(db, { ...env.origin, room: "work" });
  const admitted = { ...reader.binding(send), _tag: operation, brief: pickup } as const;
  const input = { ...reader.delivery(send, operation), brief: pickup };
  const bind = (source: unknown, binding = admitted) =>
    db.host
      .bindPlan(binding)
      .pipe(
        Effect.provideService(Context.Service<PlanSource, unknown>(PlanSource.key), source),
        Effect.provide(reader.live),
      );
  const check = Effect.fnUntraced(function* (observation: unknown, offered = pickup) {
    const rows = yield* api.rows;
    const service = yield* bind(() => Result.succeed(observation), { ...admitted, brief: offered });
    const result = yield* service.call({ ...input, brief: offered });
    expect(yield* api.rows).toEqual(rows);
    return result;
  });
  const run = (service: CheckPlan["Service"]) => {
    const step = Program.deliver({ _tag: "check", data: { brief: pickup } } as const, input);
    return runWithJournal(
      operation,
      Stream.make(step, step).pipe(
        start(),
        Stream.runCollect,
        Effect.provideService(CheckPlan, service),
      ),
    );
  };
  return { env, db, api, selected, pickup, plan, check, run, bind, admitted, input };
});

it.effect.prop(
  "P2 both origins survive discussion, assignment and evidence",
  draws,
  ({ text }) =>
    Effect.gen(function* () {
      for (const supplied of [false, true]) {
        const { env, db, api, selected, plan, run, bind } = yield* setup(text, supplied);
        yield* operations(env, db).edit("assign", {
          _tag: "assign",
          ticket,
          expected: empty,
          assignee: member,
        });
        yield* api.meet("met", first, proof(), verified(proof(), help.criteria[0]!));
        const current = yield* api.brief();
        expect(current.revision).toBe(4);
        const discussion = [answer, { text: "Thanks" + text }];
        const calls: unknown[] = [];
        const service = yield* bind(
          PlanSource.of((view, subject) => {
            calls.push([Object.keys(view).sort(), subject]);
            const answers = discussion.flatMap((note) =>
              "question" in note ? [{ answer: note.answer, question: note.question }] : [],
            );
            return Result.succeed({
              ...selected,
              current: { ...selected.current, revision: 4, reads: { ...reads, answers } },
            });
          }),
        );
        const rows = yield* api.rows;
        const data = { brief: current, plan };
        expect(yield* run(service)).toEqual({
          outputs: [{ answer: { _tag: "ready", ...data } }],
          events: [{ _tag: "ending", name: "ready", data }],
        });
        expect(calls).toEqual([[["head", "read"], { project, ticket, revision: 4 }]]);
        expect(yield* api.rows).toEqual(rows);
      }
    }),
  depth,
);

const requirement = (field: string) => ({ _tag: "requirement", field });
const criterion = (id: number, field: string) => ({ _tag: "criterion", id, field });
const read = (field: string) => ({ _tag: "read", field });
const changed = (question: string) => ({ _tag: "answer", question });

it.effect.prop(
  "P3 every changed requirement and planning input is named",
  draws,
  ({ text, supplied }) =>
    Effect.gen(function* () {
      const { api, check, pickup, plan, selected } = yield* setup(text, supplied);
      const stale = (...differences: unknown[]) => ({ _tag: "stale", plan, differences });
      const line = pickup.criteria[0]!;
      const other = { ...line, id: 2 };
      const accepted = { ...pickup, criteria: [line, other] };
      const compare = (patch: Partial<Brief>) =>
        differences(accepted, { ...accepted, ...patch }, reads, reads);
      for (const field of ["title", "titleVersion", "body", "bodyVersion"] as const)
        expect(
          compare({ [field]: typeof accepted[field] === "string" ? accepted[field] + "!" : 2 }),
        ).toEqual([requirement(field)]);
      expect(compare({ criteria: [other, line] })).toEqual([]);
      expect(compare({ criteria: [other] })).toEqual([criterion(1, "removed")]);
      expect(compare({ criteria: [line, other, { ...line, id: 3 }] })).toEqual([
        criterion(3, "added"),
      ]);
      for (const field of ["words", "version", "opening"] as const)
        expect(
          compare({
            criteria: [{ ...other, [field]: field === "words" ? "new" + text : 2 }, line],
          }),
        ).toEqual([criterion(2, field)]);
      const { current, saved } = selected;
      for (const field of [
        "repository",
        "commit",
        "instructions",
        "records",
        "planning",
        "settings",
        "harness",
        "model",
        "effort",
      ]) {
        const altered = { ...reads, [field]: "new" + text };
        expect(yield* check({ ...selected, current: { ...current, reads: altered } })).toEqual(
          stale(read(field)),
        );
        expect(yield* check({ ...selected, saved: { ...saved, reads: altered } })).toEqual(
          stale(read(field)),
        );
      }
      const extra = { question: "placement", answer: "header" };
      for (const [answers, key] of [
        [[], answer.question],
        [[{ ...answer, answer: "external" }], answer.question],
        [[answer, extra], extra.question],
      ] as const)
        expect(
          yield* check({ ...selected, current: { ...current, reads: { ...reads, answers } } }),
        ).toEqual(stale(changed(key)));
      expect(
        differences(
          accepted,
          accepted,
          { ...reads, answers: [answer, extra] },
          { ...reads, answers: [extra, answer] },
        ),
      ).toEqual([]);
      yield* api.drop("drop", first);
      expect(yield* check({ ...selected, current: { ...current, revision: 3 } })).toEqual(
        stale(criterion(1, "counts")),
      );
      yield* api.reopen("reopen", first);
      const reopened = { ...selected, current: { ...current, revision: 4 } };
      for (const offered of [pickup, yield* api.brief()])
        expect(yield* check(reopened, offered)).toEqual(stale(criterion(1, "opening")));
      expect(
        yield* check({
          ...selected,
          current: { ...reopened.current, reads: { ...reads, commit: "new", answers: [] } },
        }),
      ).toEqual(stale(criterion(1, "opening"), read("commit"), changed(answer.question)));
    }),
  depth,
);

it.effect.prop(
  "P4 absence needs agreement and every gap in proof waits",
  draws,
  ({ text, supplied }) =>
    Effect.gen(function* () {
      const absent = { _tag: "absent" };
      const empty = yield* setup(text, supplied, false);
      expect(yield* empty.check(absent)).toEqual(absent);
      expect(yield* empty.check(empty.selected)).toMatchObject({ _tag: "wait" });
      const { api, selected, check, plan } = yield* setup(text, supplied);
      const { saved, current, origin } = selected;
      const gaps: unknown[] = [
        absent,
        { _tag: "ambiguous" },
        { _tag: "unavailable" },
        { _tag: "unknown" },
        { ...selected, verified: true },
        { ...selected, saved: undefined },
        { ...selected, current: undefined },
      ];
      for (const field of [
        "project",
        "ticket",
        "accepted",
        "request",
        "source",
        "version",
        "inputs",
        "result",
      ] as const) {
        const value = plan[field];
        const wrong =
          typeof value === "number"
            ? value + 1
            : field === "request"
              ? request("other")
              : "other-" + text;
        gaps.push({ ...selected, plan: { ...plan, [field]: wrong } });
      }
      for (const field of ["project", "ticket", "accepted", "version", "inputs"])
        gaps.push({
          ...selected,
          saved: { ...saved, [field]: field === "ticket" || field === "accepted" ? 2 : "changed" },
        });
      for (const field of ["project", "ticket", "revision"])
        gaps.push({
          ...selected,
          current: { ...current, [field]: field === "project" ? "other" : 3 },
        });
      for (const change of [
        { source: "wrong" },
        { result: "wrong" },
        ...("turn" in origin ? [{ turn: "other" }, { request: request("other") }] : []),
      ])
        gaps.push(
          { ...selected, origin: { ...origin, ...change } },
          { ...selected, saved: { ...saved, origin: { ...origin, ...change } } },
        );
      for (const change of [{ source: "wrong" }, { result: "wrong" }]) {
        const wrong = { ...origin, ...change };
        gaps.push({ ...selected, origin: wrong, saved: { ...saved, origin: wrong } });
      }
      for (const bad of [
        { ...reads, answers: [answer, answer] },
        { ...reads, model: "  " },
      ])
        gaps.push(
          { ...selected, current: { ...current, reads: bad } },
          { ...selected, saved: { ...saved, reads: bad } },
        );
      for (const field of ["parts", "corrections"] as const) {
        const parts = plan[field];
        const change = (values: unknown[]) =>
          gaps.push({ ...selected, plan: { ...plan, [field]: values } });
        change([...parts].reverse());
        change([...parts, parts[0]]);
        for (const [i, part] of parts.entries()) {
          change(parts.filter((_, index) => index !== i));
          for (const patch of [
            { text: "changed" },
            { publication: undefined },
            ...["id", "address", "createdAt", "updatedAt"].map((key) => ({
              publication: { ...part.publication, [key]: key.endsWith("At") ? 2 : "different" },
            })),
          ])
            change(parts.map((item, index) => (i === index ? { ...item, ...patch } : item)));
        }
      }
      gaps.push({
        ...selected,
        plan: {
          ...plan,
          parts: [...plan.parts, plan.corrections[0]],
          corrections: plan.corrections.slice(1),
        },
      });
      for (const gap of gaps) expect(yield* check(gap)).toMatchObject({ _tag: "wait" });
      expect(
        yield* check({
          ...selected,
          plan: { ...plan, parts: [plan.parts[0]] },
          current: { ...current, reads: { ...reads, commit: "changed" } },
        }),
      ).toMatchObject({ _tag: "wait" });
      const [one, two] = plan.parts;
      const replacement = { ...fixture(text, supplied).value, version: "v2" };
      const next = request("new");
      yield* api.record(next, ticket, 2, replacement);
      expect(yield* check(selected)).toMatchObject({ _tag: "wait" });
      const latestProof = {
        ...selected,
        plan: { ...plan, ...replacement, accepted: 2, request: next },
        saved: { ...saved, accepted: 2, version: "v2" },
        current: { ...current, revision: 3 },
      };
      expect(yield* check(latestProof)).toEqual({
        _tag: "ready",
        brief: yield* api.brief(),
        plan: latestProof.plan,
      });
      // The selected and recorded copies agree here. Completeness must stand on its own.
      for (const field of ["parts", "corrections"] as const) {
        const last = plan[field][1]!;
        for (const [i, publication] of [
          undefined,
          { ...last.publication, id: one.publication.id },
          { ...last.publication, address: one.publication.address },
          { ...last.publication, updatedAt: 3 },
          { ...last.publication, id: " " },
          { ...last.publication, address: " \t" },
        ].entries()) {
          const prior = yield* api.brief();
          const requestId = request(field + "-" + i);
          const changed = { text: last.text, ...(publication ? { publication } : {}) };
          const value = {
            ...fixture(text, supplied).value,
            parts: [one, field === "parts" ? changed : two] as const,
            corrections:
              field === "corrections" ? [plan.corrections[0]!, changed] : plan.corrections,
          };
          yield* api.record(requestId, ticket, prior.revision, value);
          const latest = yield* api.brief();
          expect(latest.revision).toBe(prior.revision + 1);
          expect(
            yield* check(
              {
                ...selected,
                plan: { ...plan, ...value, request: requestId, accepted: prior.revision },
                saved: { ...saved, accepted: prior.revision },
                current: { ...current, revision: latest.revision },
              },
              latest,
            ),
          ).toMatchObject({ _tag: "wait" });
        }
      }
    }),
  depth,
);

it.effect.prop(
  "P5 check the exact delivery and current rights before each read",
  draws,
  ({ text, supplied }) =>
    Effect.gen(function* () {
      const { env, api, bind, admitted, input, selected, run } = yield* setup(text, supplied);
      const source = PlanSource.of(() => Result.succeed(selected));
      const service = yield* bind(source);
      const { metadata, brief } = input;
      const { identity, tickets } = metadata;
      const rows = yield* api.rows;
      const denied = { _tag: "wait", reason: "denied" };
      const invalid = { ...admitted, brief: { ...brief, authorizes: true } };
      expect((yield* Effect.flip(bind(source, invalid))).reason).toBe("invalid");
      for (const wrong of [
        { ...input, id: Program.DeliveryId.make("other") },
        { ...input, brief: { ...brief, title: brief.title + "!" } },
        {
          ...input,
          metadata: { ...metadata, identity: { ...identity, senders: [identity.senders[0]] } },
        },
        { ...input, metadata: { ...metadata, extra: true } },
        ...[
          { operation: "other" },
          { recipient: issuer },
          { room: "other" },
          { sentAt: 0 },
          { project: ProjectId.make("other") },
        ].map((patch) => ({
          ...input,
          metadata: { ...metadata, tickets: { ...tickets, ...patch } },
        })),
      ])
        expect(yield* service.call(wrong)).toEqual(denied);
      for (const fake of [
        { ...brief, ticket: 2 },
        { ...brief, revision: 5 },
        { ...brief, title: "changed" },
      ]) {
        const reader = yield* bind(source, { ...admitted, brief: fake });
        expect(yield* reader.call({ ...input, brief: fake })).toEqual(denied);
      }
      const chain = [admitted.senders[0]] as const;
      const short = yield* bind(source, { ...admitted, senders: chain });
      expect(
        yield* short.call({
          ...input,
          metadata: { ...metadata, identity: { ...identity, senders: chain } },
        }),
      ).toEqual(denied);
      for (const room of [env.origin.room, admitted.room]) {
        for (const access of ["use", "read"] as const) {
          expect(yield* service.call(input)).toMatchObject({ _tag: "ready" });
          env.deny(access, agent, room);
          expect(yield* service.call(input)).toEqual(denied);
          env.clear();
        }
      }
      let tries = 0;
      const delayed = yield* bind(
        PlanSource.of(() =>
          ++tries < 3 ? Result.fail(unavailable()) : Result.succeed({ _tag: "ambiguous" }),
        ),
      );
      const pending = yield* Effect.forkChild(run(delayed));
      for (let i = 0; i < 30 && !pending.pollUnsafe(); i++) yield* TestClock.adjust("1 second");
      expect(pending.pollUnsafe()).toBeDefined();
      const wait = yield* Fiber.join(pending);
      expect(tries).toBe(3);
      expect(wait.outputs).toMatchObject([{ answer: { _tag: "wait", reason: "ambiguous" } }]);
      const reasons = new Set<string>();
      const empty = yield* setup(text, supplied, false);
      for (const { events } of [
        wait,
        yield* run(
          yield* bind(() =>
            Result.succeed({
              ...selected,
              current: { ...selected.current, reads: { ...reads, commit: "new" } },
            }),
          ),
        ),
        yield* empty.run(yield* empty.bind(() => Result.succeed({ _tag: "absent" }))),
      ]) {
        expect(events).toEqual([
          { _tag: "ending", name: "blocked", data: { why: expect.any(String) } },
        ]);
        reasons.add(
          Schema.decodeUnknownSync(Schema.Struct({ why: Schema.NonEmptyString }))(events[0]!.data)
            .why,
        );
      }
      expect(reasons.size).toBe(3);
      expect(yield* api.rows).toEqual(rows);
    }),
  depth,
);
