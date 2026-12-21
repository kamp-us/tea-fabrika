import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  IdReused,
  Revision,
  RevisionConflict,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import { Tool } from "@kalfa/program";
import { Array as Arr, DateTime, Effect, Exit, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { eventually } from "./BuildHost.test-support.ts";
import { failures } from "./CI.test-support.ts";
import { ask, get, stored, trouble } from "./CI.world.test-support.ts";
import { Build, BuildHost, CI, Errors, Slots } from "./index.ts";
import { type Answer, draw, scene, WithoutFacts } from "./Program.test-support.ts";
import { requestBuild, RequestBuild } from "./Program.ts";
import { toRequest } from "./Slots.test-support.ts";

const runs = { arbitrary: { runs: 10 } };
const params = Schema.toCodecJson(RequestBuild.parameters);
const answer = Schema.toCodecJson(RequestBuild.answer);
const wire = Schema.encodeSync(answer);
const ended = (id: Build.BuildId) =>
  eventually(Effect.map(get(id), Slots.isEnding), "CI has kept the ending");

it.effect.prop(
  "B3 a hand-off keeps the ask and lets the next input run while waiting",
  draw,
  (data) =>
    scene(data, (r) =>
      r.live(
        Effect.gen(function* () {
          expect(r.description.needs).toMatchObject([
            { role: "ci", path: [], operation: "request", version: "1" },
          ]);
          expect(r.requests).toEqual([]);
          expect(r.accepted).toEqual([]);
          const asks = [r.first, r.second, r.third, r.third];
          yield* r.open(asks);
          expect(r.requests).toEqual(asks);
          expect(r.finished).toEqual(asks.map((p) => p.id));
          expect(r.answers).toEqual([]);
          expect(r.accepted).toHaveLength(asks.length);
          for (const [i, p] of asks.entries()) {
            const accepted = Arr.getUnsafe(r.accepted, i);
            const call = Arr.getUnsafe(r.attempts, i);
            expect(accepted).toMatchObject({
              ...p,
              build: Build.buildFor(p.id),
              token: call.token,
            });
            expect(Schema.decodeUnknownSync(params)(Schema.encodeSync(params)(p))).toEqual(p);
            const input = Schema.toCodecJson(requestBuild.input);
            const encoded = Schema.encodeSync(input)(call);
            expect(Schema.decodeUnknownSync(input)(encoded)).toEqual(call);
            expect(
              Schema.decodeUnknownOption(input)({
                ...call,
                ask: Schema.encodeSync(Build.BuildRequest)(p.ask),
                token: { ...call.token, id: "!" },
              }),
            ).toEqual(Option.none());
          }
          expect((yield* get(Build.buildFor(r.third.id)))._tag).toBe("Waiting");
          const valid = r.second;
          const bad = { ...valid.ask };
          for (const value of [
            { ...valid, id: valid.id + "x" },
            { ...valid, id: "" },
            { ...valid, id: "!" + r.first.id },
            ...[
              { commit: bad.commit.slice(1) },
              { class: "!" + r.klass },
              { jobs: [] },
              { jobs: ["!"] },
            ].map((fields) => ({ ...valid, ask: { ...bad, ...fields } })),
          ])
            expect(Schema.decodeUnknownOption(params)(value)).toEqual(Option.none());

          const { token, build } = Arr.getUnsafe(r.accepted, 0);
          const fields = { build, commit: r.first.ask.commit, class: r.first.ask.class };
          const ok = Tool.succeed(token, new Build.Passed({ ...fields, jobs: {} }));
          expect(Schema.decodeUnknownSync(answer)(wire(ok))).toEqual(ok);
          for (const invalid of [
            { ...ok, token: { ...token, tool: "other" } },
            { ...ok, token: { ...token, id: "!" + token.id } },
            ...["Waiting", "Running", "Passed", "Failed", "Canceled"].map((_tag) => ({
              ...ok,
              result: { _tag: "success", value: { ...fields, _tag } },
            })),
          ])
            expect(Schema.decodeUnknownOption(answer)(invalid)).toEqual(Option.none());
        }),
      ),
    ),
  runs,
);

it.effect.prop(
  "B4 each request error answers once with its safe fields",
  draw,
  (data) =>
    scene(data, (r) =>
      r.live(
        Effect.gen(function* () {
          const { id, ask: original } = r.first;
          const { commit } = original;
          const ci = yield* CI.CI;
          yield* ci.request(original, id);
          const reused = new Errors.CiRefused({ reason: new IdReused({}) });
          const otherJobs = r.names.slice(1);
          const cases: [Build.BuildRequest, typeof RequestBuild.error.Type][] = [
            [ask(commit, r.klass, [r.unknown.job]), new Errors.UnknownJob({ job: r.unknown.job })],
            [
              ask(commit, r.klass, otherJobs),
              new Errors.NothingCounts({
                jobs: Schema.decodeUnknownSync(Schema.NonEmptyArray(Build.JobName))(otherJobs),
              }),
            ],
            [ask(commit, r.unknown.class), new Errors.UnknownClass({ class: r.unknown.class })],
            [ask(r.absent, r.klass), new Errors.NoSuchCommit({ commit: r.absent })],
            [ask(r.absent, r.klass), reused],
            [ask(commit, r.other), reused],
            [r.second.ask, reused],
          ];
          const hidden = "private-" + data.texture.pool;
          const refused = [
            new AdmissionRefused({ admission: r.klass, reason: data.delivery }),
            new TooBig({ bytes: data.long.length, limit: 1 }),
          ];
          const unavailable = [
            ...failures(),
            new Unreachable({ cause: Redacted.make(hidden) }),
            new Errors.HostError({}),
            new RevisionConflict({ expected: Revision.make(0), actual: Revision.make(1) }),
          ];
          const injected = [
            ...refused.map((reason) => new Errors.CiRefused({ reason })),
            ...unavailable.map((reason) => new Errors.CiUnavailable({ reason })),
          ];
          yield* r.open(
            cases.map(([ask, error]) => ({ ask, id: error === reused ? id : r.second.id })),
          );
          for (const failure of injected) yield* r.open([r.second], { failure });
          const expected = [...cases.map(([, error]) => error), ...injected];
          yield* r.open();
          expect(r.accepted).toEqual([]);
          expect(r.attempts).toHaveLength(expected.length);
          expect(r.answers).toHaveLength(expected.length);
          for (const [index, error] of expected.entries()) {
            const actual = wire(Arr.getUnsafe(r.answers, index));
            expect(actual).toEqual(wire(Tool.fail(Arr.getUnsafe(r.attempts, index).token, error)));
            expect(JSON.stringify(actual)).not.toContain(hidden);
            expect(wire(Schema.decodeUnknownSync(answer)(actual))).toEqual(actual);
          }
        }),
      ),
    ),
  runs,
);

it.effect.prop(
  "B5 reads answer only the right build and token, including failure and cancellation",
  draw,
  (data) =>
    scene(data, (r) =>
      r.live(
        Effect.gen(function* () {
          const fourth = { ...r.first, id: toRequest("fourth:" + data.texture.pool) };
          yield* r.open([r.first, r.first, r.second, r.third, fourth], { callable: true });
          const [first, again, second, third, last] = Arr.take(r.accepted, 5);
          if (!first || !again || !second || !third || !last)
            return yield* Effect.die("missing registration");
          expect(first.token).not.toEqual(again.token);
          for (const use of r.accepted) expect(yield* use.read).toEqual(Option.none());
          yield* trouble({ read: Arr.getUnsafe(failures(), 0) });
          expect(yield* Effect.flip(first.read)).toMatchObject({
            _tag: "CiUnavailable",
            reason: { _tag: "Unreachable" },
          });
          yield* trouble({});
          const missing = yield* first.read.pipe(
            Effect.provideService(WithoutFacts, true),
            Effect.flip,
          );
          expect(Schema.is(Errors.NoSuchBuild)(missing)).toBe(true);
          expect(missing).toMatchObject({ build: first.build });
          expect(r.answers).toEqual([]);
          expect(yield* first.read).toEqual(Option.none());
          const host = yield* BuildHost.BuildHost;
          yield* host.cancel(
            new BuildHost.HostRunning({ build: second.build, at: yield* DateTime.now }),
          );
          yield* ended(second.build);
          expect(yield* first.read).toEqual(Option.none());
          // Only the first job counts. Give the rest the opposite result so dropping them loses evidence.
          const report = (counted: Build.JobVerdict, other: Build.JobVerdict) =>
            Schema.decodeUnknownSync(Build.Report)(
              Object.fromEntries(r.names.map((name, i) => [name, i === 0 ? counted : other])),
            );
          const failed = report("failed", "passed");
          const passed = report("passed", "failed");
          yield* r.memory.end(first.build, failed);
          yield* ended(first.build);
          yield* r.memory.end(third.build, {});
          yield* ended(third.build);
          yield* r.memory.end(last.build, passed);
          yield* ended(last.build);
          const before = yield* r.memory.calls;
          const facts = yield* stored;
          const answers: Answer[] = [];
          for (const use of [second, again, first, third, last]) {
            const state = yield* get(use.build);
            if (!Slots.isEnding(state)) return yield* Effect.die("missing ending");
            const result = Option.getOrThrow(yield* use.read);
            expect(result).toEqual(Tool.succeed(use.token, state));
            answers.push(Schema.decodeUnknownSync(answer)(wire(result)));
          }
          expect(yield* r.memory.calls).toEqual(before);
          expect(yield* stored).toEqual(facts);
          expect(r.requests).toHaveLength(5);
          yield* r.open(answers, { callable: true });
          expect(r.answers).toEqual(answers);
          expect(r.answers.map(({ result }) => result)).toMatchObject(
            [
              { _tag: "Canceled", canceler: "person" },
              { _tag: "Failed", jobs: failed },
              { _tag: "Failed", jobs: failed },
              { _tag: "Failed", jobs: {} },
              { _tag: "Passed", jobs: passed },
            ].map((value) => ({ _tag: "success", value })),
          );
        }),
      ),
    ),
  runs,
);

for (const cut of ["registration", "step", "ending", "admission"]) {
  it.effect.prop(
    "B6 one build survives a stop at " + cut,
    draw,
    (data) =>
      scene(data, (r) =>
        Effect.gen(function* () {
          const { id } = r.second;
          const build = Build.buildFor(id);
          const first = yield* Effect.exit(
            r.live(
              Effect.gen(function* () {
                yield* r.open([r.second], { cut: cut === "registration" });
                if (cut === "ending" || cut === "admission") {
                  yield* r.memory.end(build, {});
                  yield* ended(build);
                  if (cut === "admission")
                    yield* r.open([Option.getOrThrow(yield* Arr.getUnsafe(r.accepted, 0).read)], {
                      admitted: true,
                    });
                }
              }),
            ),
          );
          expect(Exit.isFailure(first)).toBe(cut === "registration" || cut === "admission");
          const original = Arr.getUnsafe(r.attempts, 0);
          expect(Arr.getUnsafe(r.accepted, 0).token).toEqual(original.token);
          const prior = r.attempts.length;
          r.accepted.length = 0;
          yield* r.live(
            Effect.gen(function* () {
              yield* r.open();
              expect(r.attempts.length).toBe(prior + (cut === "admission" ? 0 : 1));
              if (cut === "step" || cut === "registration") {
                yield* r.memory.end(build, {});
                yield* ended(build);
              }
              if (cut !== "admission") {
                const use = Arr.getUnsafe(r.accepted, 0);
                expect(use.token).toEqual(original.token);
                const right = Option.getOrThrow(yield* use.read);
                const token = Schema.decodeUnknownSync(RequestBuild.token)({
                  ...use.token,
                  id: SecureRandom.uuidV4Unsafe(),
                });
                yield* r.open([{ ...right, token }, right, right]);
                expect(r.answers).toEqual([right]);
              }
              const state = yield* get(build);
              if (!Slots.isEnding(state)) return yield* Effect.die("missing ending");
              expect(r.answers).toEqual([Tool.succeed(original.token, state)]);
              const count = r.attempts.length;
              yield* r.open();
              expect(r.attempts).toEqual(Array(count).fill(original));
              expect(r.requests).toEqual(Array(count).fill(r.second));
              expect((yield* stored).map((entry) => entry.type)).toEqual([
                "Requested",
                "Seated",
                "Ended",
              ]);
              expect(
                (yield* r.memory.calls)
                  .filter((call) => call.call === "start")
                  .map((call) => call.about),
              ).toEqual([build]);
              yield* r.open([{ ...r.second, id: r.first.id }]);
              expect(Arr.getUnsafe(r.accepted, r.accepted.length - 1).build).toEqual(
                Build.buildFor(r.first.id),
              );
              expect((yield* stored).map((entry) => entry.type)).toEqual([
                "Requested",
                "Seated",
                "Ended",
                "Requested",
                "Seated",
              ]);
            }),
          );
        }),
      ),
    runs,
  );
}

for (const retry of [false, true]) {
  it.effect.prop(
    "B7 the request trace and answer link survive a wake with " +
      (retry ? "a listed error" : "an ending"),
    draw,
    (data) =>
      scene(data, (r) =>
        Effect.gen(function* () {
          yield* r.live(r.open([r.second]));
          const use = Arr.getUnsafe(r.accepted, 0);
          yield* r.live(
            Effect.gen(function* () {
              if (retry) {
                yield* trouble({ read: Arr.getUnsafe(failures(), 0) });
                yield* r.open();
                yield* trouble({});
                expect(r.answers).toMatchObject([
                  {
                    token: use.token,
                    result: {
                      _tag: "failure",
                      error: { _tag: "CiUnavailable", reason: { _tag: "Unreachable" } },
                    },
                  },
                ]);
              } else {
                yield* r.memory.end(use.build, {});
                yield* ended(use.build);
                yield* r.open();
                const right = Option.getOrThrow(yield* Arr.getUnsafe(r.accepted, 1).read);
                yield* r.open([right]);
                expect(r.answers).toEqual([right]);
              }
              const count = r.requests.length;
              yield* r.open();
              expect(r.requests).toHaveLength(count);
            }),
          );
          const spans = (name: string) => r.spans.filter((span) => span.name === name);
          const [step, response] = spans("program.step");
          if (!step || !response) return yield* Effect.die("missing steps");
          expect(step.traceId).not.toBe(response.traceId);
          expect(r.appends).toEqual([step.traceId]);
          const tools = spans("ci.requestBuild");
          expect(tools).toHaveLength(retry ? 2 : 3);
          expect(spans("ci.request").map((span) => span.traceId)).toEqual(
            tools.map(() => step.traceId),
          );
          for (const tool of tools) {
            expect(tool.traceId).toBe(step.traceId);
            const key = tool.attributes.get("kalfa.program.key");
            expect(key).toBeTypeOf("string");
            expect(new Set([key, use.token.id, use.id]).size).toBe(3);
          }
          expect(response.links.map(({ span }) => [span.traceId, span.spanId])).toContainEqual([
            step.traceId,
            step.spanId,
          ]);
        }),
      ),
    runs,
  );
}
