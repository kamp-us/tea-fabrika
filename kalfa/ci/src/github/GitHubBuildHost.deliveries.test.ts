import { expect, it } from "@effect/vitest";
import * as Webhook from "@kalfa/github/Webhook";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Clock, DateTime, Effect, Fiber, Layer, Option, Ref, Schema, type Tracer } from "effect";
import { TestClock } from "effect/testing";

import { BuildRequest, Running } from "../Build.ts";
import { eventually, toCommit } from "../BuildHost.test-support.ts";
import { BuildHost, HostCanceled, HostEnded, HostRunning, HostWaiting } from "../BuildHost.ts";
import { toRepository, watching } from "../CI.test-support.ts";
import * as CI from "../CI.ts";
import { Read } from "../Read.ts";
import { startedValues } from "../Settings.test-support.ts";
import { toClass, toRequest } from "../Slots.test-support.ts";
import {
  draw,
  events,
  deliveryWorld,
  options,
  ready,
  runAt,
  secret,
  settle,
  sign,
} from "./GitHubBuildHost.deliveries.test-support.ts";
import {
  buildAt,
  ciBranch,
  ending,
  isPoll,
  JOBS,
  jobsFrom,
  reader,
  reportFrom,
  RUNS,
  StandIn,
  standInLayer,
  tick,
  WORKFLOW,
} from "./GitHubBuildHost.test-support.ts";
import * as Host from "./index.ts";

const polls = StandIn.use((s) => Effect.map(s.sent, (all) => all.filter(isPoll)));
const deliveries = (spans: ReadonlyArray<Tracer.Span>) =>
  spans.filter((s) => s.name === "ci.github.delivery");

it.effect.prop(
  "W2 only a verified delivery for this repository gives a wake, and verification alone never polls",
  draw,
  (input) =>
    Effect.gen(function* () {
      const watch = yield* watching;
      yield* Effect.gen(function* () {
        const { verify } = yield* Host.Deliveries;
        yield* reader;
        const id = "fixture-" + input.run;
        for (const { event, payload, malformed } of events(input)) {
          const delivery = yield* sign(event, id, payload);
          const refuse = Effect.fnUntraced(function* (
            candidate: Parameters<typeof verify>[1],
            reason: Webhook.WebhookRefused["reason"]["_tag"],
          ) {
            const failure = yield* Effect.flip(verify(secret, candidate));
            expect(Schema.is(Webhook.WebhookRefused)(failure)).toBe(true);
            expect(failure.reason._tag).toBe(reason);
          });
          yield* refuse(
            { ...delivery, headers: { "X-GitHub-Event": event, "X-GitHub-Delivery": id } },
            "NoSignature",
          );
          yield* refuse(
            {
              ...delivery,
              body: new TextEncoder().encode(JSON.stringify({ ...payload, extra: true })),
            },
            "BadSignature",
          );
          yield* refuse(yield* sign(event + "_other", id, payload), "UnknownEvent");
          yield* refuse(
            {
              ...delivery,
              headers: {
                "X-GitHub-Event": event,
                "X-Hub-Signature-256": delivery.headers["X-Hub-Signature-256"],
              },
            },
            "BadPayload",
          );
          for (const bad of [
            "{",
            { ...payload, repository: undefined },
            { repository: payload.repository },
            ...malformed.map((fields) => ({ ...fields, repository: payload.repository })),
          ]) {
            yield* refuse(yield* sign(event, id, bad), "BadPayload");
          }
          for (const full_name of [
            "other-" + payload.repository.full_name,
            payload.repository.full_name + "-other",
          ]) {
            expect(
              yield* verify(
                secret,
                yield* sign(event, id, { ...payload, repository: { full_name } }),
              ),
            ).toEqual(Option.none());
          }
          const accepted = Option.getOrThrow(yield* verify(secret, delivery));
          expect([accepted._tag, accepted.id]).toEqual([event, id]);
        }
        yield* settle;
        expect(yield* polls).toHaveLength(1);
        expect(deliveries(watch.spans)).toEqual([]);
      }).pipe(Effect.withTracer(watch.tracer));
    }).pipe(Effect.provide(deliveryWorld(input))),
  RUNS,
);

it.effect.prop(
  "W3 every wake reads the current push runs on CI branches before time moves",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { drawn, owner, name } = input;
      const s = yield* StandIn;
      const ms = drawn.at * 1000;
      yield* TestClock.setTime(ms);
      const at = yield* DateTime.now;
      const { seen } = yield* reader;
      const other = runAt(input, ciBranch(buildAt(drawn.word, 0)), ms);
      for (const change of [
        { event: "pull_request" },
        { workflow: "another.yaml" },
        { head_branch: "main" },
      ]) {
        yield* s.add({ ...other, ...change });
      }
      const expected = [];
      for (const index of [0, 1, 2] as const) {
        const build = buildAt(drawn.word, index + 1);
        const jobs = reportFrom(drawn.verdicts);
        const run = yield* s.add({
          ...runAt(input, ciBranch(build), ms),
          status: "completed",
          conclusion: drawn.verdicts.every(Boolean) ? "success" : "failure",
          jobs: jobsFrom(jobs),
        });
        const wake = yield* ready({ ...input, run }, index);
        yield* wake;
        yield* eventually(
          Effect.map(Ref.get(seen), (all) => all.length > index),
          "a new answer before the clock moves",
        );
        expected.push(new HostEnded({ build, at, jobs }));
        expect(yield* Ref.get(seen)).toEqual(expected);
        expect((yield* polls).at(-1)).toMatchObject({
          at: ms,
          params: { owner, repo: name, workflow_id: WORKFLOW },
          query: { event: "push" },
        });
      }
    }).pipe(Effect.provide(deliveryWorld(input))),
  RUNS,
);

it.effect.prop(
  "W4 a burst during the first poll reaches both readers after that read, repeats stay silent and a stopped reader leaves",
  draw,
  (input) =>
    Effect.gen(function* () {
      const s = yield* StandIn;
      const a = yield* reader;
      const b = yield* reader;
      const first = yield* ready(input, 0);
      const last = yield* ready(input, 1);
      yield* last;
      yield* first;
      yield* first;
      yield* settle;
      expect(yield* polls).toHaveLength(2);
      yield* TestClock.adjust(100);
      expect(yield* polls).toHaveLength(4);
      const build = buildAt(input.drawn.word, 0);
      const branch = ciBranch(build);
      yield* s.add(runAt(input, branch, 0));
      yield* TestClock.adjust(100);
      const running = new HostRunning({ build, at: DateTime.makeUnsafe(0) });
      for (const r of [a, b]) expect(yield* Ref.get(r.seen)).toEqual([running]);
      yield* Fiber.interrupt(b.fiber);
      yield* s.move(branch, "completed", { conclusion: "success", jobs: [] });
      for (const wake of [last, first, last]) {
        yield* wake;
        yield* TestClock.adjust(300);
      }
      expect(yield* polls).toHaveLength(7);
      expect(
        (yield* s.sent).filter((call) => call.route === Host.Routes.ListJobs.route),
      ).toHaveLength(1);
      expect(yield* Ref.get(a.seen)).toEqual([
        running,
        new HostEnded({ build, at: running.at, jobs: {} }),
      ]);
      expect(yield* Ref.get(b.seen)).toEqual([running]);
    }).pipe(Effect.provide(deliveryWorld(input, 100))),
  RUNS,
);

it.effect.prop(
  "W5 early reads, lost deliveries and the ordinary layer give the same endings and keep polling",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { drawn } = input;
      const ms = drawn.at * 1000;
      const at = DateTime.makeUnsafe(ms);
      const expected = [
        new HostEnded({ build: buildAt(drawn.word, 0), at, jobs: reportFrom([true, true, true]) }),
        new HostEnded({
          build: buildAt(drawn.word, 1),
          at,
          jobs: reportFrom([false, ...drawn.verdicts]),
        }),
        new HostCanceled({ build: buildAt(drawn.word, 2), at }),
      ];
      for (const mode of ["early", "lost", "ordinary"]) {
        const ordinary = Host.layer(options(input)).pipe(
          Layer.provideMerge(standInLayer({ poll: "10 seconds" })),
        );
        const follow = (step: Effect.Effect<void>) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(ms);
            const s = yield* StandIn;
            const { seen, fiber } = yield* reader;
            for (const [index, answer] of expected.entries()) {
              yield* s.add({
                ...runAt(input, ciBranch(answer.build), ms),
                status: "completed",
                conclusion: ["success", "failure", "cancelled"][index] ?? null,
                jobs: "jobs" in answer ? jobsFrom(answer.jobs) : [],
              });
            }
            yield* step;
            yield* eventually(
              Effect.map(Ref.get(seen), (all) => all.length >= expected.length),
              "all endings arrive",
            );
            expect(yield* Ref.get(seen), mode).toEqual(expected);
            yield* tick;
            expect(yield* polls).toHaveLength(3);
            expect(yield* Ref.get(seen)).toEqual(expected);
            yield* Fiber.interrupt(fiber);
          });
        if (mode === "ordinary") {
          yield* follow(tick).pipe(Effect.provide(ordinary));
        } else {
          yield* Effect.gen(function* () {
            const step = mode === "early" ? Effect.andThen(yield* ready(input), settle) : tick;
            yield* follow(step);
          }).pipe(Effect.provide(deliveryWorld(input)));
        }
      }
    }),
  RUNS,
);

it.effect.prop(
  "W6 waiting keeps the branch until an ending or cancel, and list and changes agree",
  draw,
  (input) =>
    Effect.gen(function* () {
      const host = yield* BuildHost;
      const s = yield* StandIn;
      yield* TestClock.setTime(input.drawn.at * 1000);
      const since = yield* DateTime.now;
      const { seen } = yield* reader;
      const wake = yield* ready(input, 2);
      const commit = toCommit(input.drawn.pool);
      yield* s.hold(commit);
      const builds = [buildAt(input.drawn.word, 0), buildAt(input.drawn.word, 1)] as const;
      for (const build of builds) yield* host.start(build, commit, JOBS);
      yield* TestClock.adjust(1000);
      const at = yield* DateTime.now;
      for (const build of builds) yield* s.move(ciBranch(build), "waiting");
      for (const step of [wake, wake, tick]) {
        yield* step;
        yield* settle;
        const expected = builds.map((build) => new HostWaiting({ build, at }));
        expect(yield* Ref.get(seen)).toEqual(expected);
        expect(yield* host.list(since)).toEqual(expected.toReversed());
        for (const build of builds)
          expect((yield* s.refs).get("refs/heads/" + ciBranch(build))).toBe(commit);
      }
      yield* s.move(ciBranch(builds[0]), "in_progress");
      yield* s.cancel(ciBranch(builds[1]));
      yield* wake;
      yield* settle;
      yield* s.move(ciBranch(builds[0]), "completed");
      yield* wake;
      yield* settle;
      yield* tick;
      expect((yield* Ref.get(seen)).map((x) => x._tag)).toEqual([
        "HostWaiting",
        "HostWaiting",
        "HostRunning",
        "HostCanceled",
        "HostEnded",
      ]);
      for (const build of builds)
        expect((yield* s.refs).has("refs/heads/" + ciBranch(build))).toBe(false);
    }).pipe(Effect.provide(deliveryWorld(input))),
  RUNS,
);

it.effect.prop(
  "W6 live CI and catch-up keep a held build seated without starting it again",
  draw,
  (input) =>
    Effect.gen(function* () {
      const watch = yield* watching;
      const s = yield* StandIn;
      const commit = toCommit(input.drawn.pool);
      yield* s.hold(commit);
      const values = yield* startedValues({
        classes: ["land"],
        slots: 1,
        jobs: [{ name: "check", counts: true }],
        conflicts: 3,
      });
      const ci = CI.layer(values, toRepository(input.owner + "/" + input.name));
      const request = new BuildRequest({ commit, class: toClass("land") });
      const wake = yield* ready(input, 2);
      const build = yield* Effect.gen(function* () {
        const current = yield* CI.CI;
        const build = yield* current.request(request, toRequest(input.drawn.word + ".first"));
        yield* s.move(ciBranch(build), "waiting");
        yield* wake;
        yield* settle;
        expect((yield* current.get(Read.build(build)))._tag).toBe("Running");
        return build;
      }).pipe(Effect.provide(ci), Effect.withTracer(watch.tracer));
      yield* TestClock.adjust(2000);
      const before = (yield* s.sent).length;
      const starts = watch.spans.filter((span) => span.name === "ci.github.start").length;
      yield* Effect.gen(function* () {
        const fresh = yield* CI.CI;
        yield* settle;
        const next = yield* fresh.request(request, toRequest(input.drawn.word + ".next"));
        expect((yield* fresh.get(Read.build(build)))._tag).toBe("Running");
        expect((yield* fresh.get(Read.build(next)))._tag).toBe("Waiting");
        for (let wakes = 0; wakes <= input.run % 3; wakes += 1) {
          yield* wake;
          yield* settle;
        }
        const sent = (yield* s.sent).slice(before);
        expect(sent.filter((r) => r.route === Host.Routes.CreateRef.route)).toEqual([]);
        expect(watch.spans.filter((span) => span.name === "ci.github.start")).toHaveLength(starts);
        // One held build is looked up once, when CI opens: its branch, then the runs of that branch. No wake adds a read by branch.
        expect(
          sent
            .filter(
              (r) =>
                r.route === Host.Routes.GetRef.route ||
                (r.route === Host.Routes.ListRuns.route && r.query["branch"] !== undefined),
            )
            .map((r) => r.route),
        ).toEqual([Host.Routes.GetRef.route, Host.Routes.ListRuns.route]);
        yield* s.cancel(ciBranch(build));
        yield* wake;
        yield* settle;
        yield* eventually(
          Effect.map(fresh.get(Read.build(next)), (b) => Schema.is(Running)(b)),
          "the cancel frees the next seat",
        );
      }).pipe(Effect.provide(ci), Effect.withTracer(watch.tracer));
    }).pipe(Effect.provide(Layer.merge(deliveryWorld(input), MemoryLedger.layer()))),
  RUNS,
);

it.effect.prop(
  "W7 wakes respect recovery waits, retry failed reads and deletes, and surface permanent errors",
  draw,
  (input) =>
    Effect.gen(function* () {
      const s = yield* StandIn;
      const { seen, fiber } = yield* reader;
      const wake = yield* ready(input);
      const commit = toCommit(input.drawn.pool);
      yield* s.hold(commit);
      for (const [index, limit] of [false, true].entries()) {
        const build = buildAt(input.drawn.word, index);
        yield* (yield* BuildHost).start(build, commit, JOBS);
        yield* s.move(ciBranch(build), "completed");
        const trouble = Effect.map(Clock.currentTimeMillis, (now) =>
          limit
            ? ({ kind: "limit", until: now + 60_000, date: new Date(now).toUTCString() } as const)
            : ({ kind: "drop" } as const),
        );
        const jobs = (yield* s.sent).filter((r) => r.route === Host.Routes.ListJobs.route).length;
        yield* s.fail(Host.Routes.ListJobs.route, yield* trouble);
        yield* wake;
        yield* settle;
        yield* eventually(
          Effect.map(
            s.sent,
            (all) => all.filter((r) => r.route === Host.Routes.ListJobs.route).length > jobs,
          ),
          "the read failed",
        );
        const before = (yield* s.sent).length;
        yield* wake;
        yield* TestClock.adjust(limit ? 70_999 : 9_999);
        expect((yield* s.sent).length).toBe(before);
        expect(yield* Ref.get(seen)).toHaveLength(index);
        yield* TestClock.adjust(1);
        expect((yield* Ref.get(seen)).at(-1)?.build).toBe(build);
        yield* s.fail(Host.Routes.DeleteRef.route, yield* trouble);
        yield* wake;
        yield* settle;
        const ref = "refs/heads/" + ciBranch(build);
        expect((yield* s.refs).has(ref)).toBe(true);
        const sent = (yield* s.sent).length;
        yield* wake;
        yield* TestClock.adjust(limit ? 70_999 : 9_999);
        expect((yield* s.sent).length).toBe(sent);
        yield* TestClock.adjust(1);
        expect((yield* s.refs).has(ref)).toBe(false);
        expect(yield* Ref.get(seen)).toHaveLength(index + 1);
      }
      yield* s.fail(Host.Routes.ListRuns.route, { kind: "status", status: 403 });
      yield* wake;
      yield* settle;
      expect(ending(Option.fromUndefinedOr(fiber.pollUnsafe()))).toBe("HostError");
    }).pipe(Effect.provide(deliveryWorld(input))),
  RUNS,
);

it.effect.prop(
  "W8 one span per used wake links to each reader's next poll and no timer poll",
  draw,
  (input) =>
    Effect.gen(function* () {
      const watch = yield* watching;
      yield* Effect.gen(function* () {
        yield* reader;
        yield* reader;
        for (const index of [0, 1, 2] as const) {
          const wake = yield* ready(input, index);
          yield* wake;
        }
        yield* TestClock.adjust(200);
        yield* tick;
        const used = deliveries(watch.spans);
        expect(used.map((span) => Object.fromEntries(span.attributes))).toEqual(
          events(input).map(({ event }) => ({ "kalfa.ci.github.event": event })),
        );
        const ids = (span: Tracer.AnySpan) => [span.traceId, span.spanId];
        const triggered = used.map(ids);
        const lists = watch.spans.filter((span) => span.name === "ci.github.list");
        expect(lists.map((span) => span.links.map((link) => ids(link.span)))).toEqual([
          [],
          [],
          triggered,
          triggered,
          [],
          [],
        ]);
        for (const span of lists) {
          expect(
            [...span.attributes.keys()].filter(
              (key) =>
                ![
                  "kalfa.ci.github.join_second",
                  "kalfa.ci.github.skew",
                  "kalfa.ci.github.runs",
                  "kalfa.ci.github.reported",
                ].includes(key),
            ),
          ).toEqual([]);
          for (const link of span.links) expect(link.attributes).toEqual({});
        }
      }).pipe(Effect.withTracer(watch.tracer));
    }).pipe(Effect.provide(deliveryWorld(input, 100))),
  RUNS,
);
