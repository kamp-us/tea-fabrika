import { expect, it } from "@effect/vitest";
import { Cause, Context, Effect, Exit, Option, Redacted, Schema, Tracer } from "effect";

import { FinishedSpan, tracer } from "./index.ts";
import type { Store } from "./index.ts";
import {
  contains,
  depth,
  name,
  ref,
  revokedProxy,
  spanId,
  traceId,
  word,
} from "./Spans.test-support.ts";
import type { Subject } from "./StoreTest.ts";

class LeaseBusy extends Schema.TaggedError<LeaseBusy, { readonly brand: unique symbol }>()(
  "LeaseBusy",
  {
    message: Schema.String,
  },
) {}
class OtherLeaseBusy extends Schema.TaggedError<
  OtherLeaseBusy,
  { readonly brand: unique symbol }
>()("LeaseBusy", {}) {}
class Derived extends LeaseBusy {}

const withOffers = ({ store, read }: Effect.Success<Subject["make"]>) => {
  const offered: Array<FinishedSpan> = [];
  const recording: Store = {
    write: (finished) => {
      offered.push(finished);
      return store.write(finished);
    },
  };
  return { store: recording, read, offered };
};

const assertExit = (actual: Exit.Exit<unknown, unknown>, input: Exit.Exit<unknown, unknown>) => {
  expect(actual._tag).toBe(input._tag);
  if (Exit.isSuccess(input) && Exit.isSuccess(actual))
    expect(Object.is(input.value, actual.value)).toBe(true);
  if (Exit.isFailure(input) && Exit.isFailure(actual)) {
    const payload = (reason: Cause.Reason<unknown>) =>
      Cause.isFailReason(reason)
        ? reason.error
        : Cause.isDieReason(reason)
          ? reason.defect
          : reason.fiberId;
    expect(actual.cause.reasons.map((reason) => reason._tag)).toEqual(
      input.cause.reasons.map((reason) => reason._tag),
    );
    for (const [index, reason] of input.cause.reasons.entries()) {
      expect(Object.is(payload(actual.cause.reasons[index]!), payload(reason))).toBe(true);
    }
  }
};

const assertNoRaw = (span: FinishedSpan, marker: string, ...objects: Array<unknown>) => {
  expect(
    contains(
      span,
      (value) => objects.includes(value) || (typeof value === "string" && value.includes(marker)),
    ),
  ).toBe(false);
};

const reasonOnly = { reason: "lease_busy" };
const fullDetail = { ...reasonOnly, explanation: "Another worker holds the lease." };
const ruleFor = (
  span: string,
  detail = reasonOnly,
): { span: string; prototype: object; detail: typeof reasonOnly } => ({
  span,
  prototype: LeaseBusy.prototype,
  detail,
});

export const failureSuite = (subject: Subject): void => {
  it.effect.prop(
    "S4a: preserve authoritative class without copying the instance name",
    { name, mark: word },
    ({ name, mark }) =>
      Effect.gen(function* () {
        const { store, read, offered } = withOffers(yield* subject.make);
        const active = tracer(store);
        const marker = `synthetic-error-${mark}`;
        let getterReads = 0;
        const getter = () => {
          getterReads++;
          return marker;
        };
        const declared = Object.defineProperty(LeaseBusy.make({ message: marker }), "name", {
          value: marker,
        });
        const defect = Object.defineProperty(new RangeError(marker), "name", { value: marker });
        const instanceAccessor = Object.defineProperty(new RangeError(marker), "name", {
          get: getter,
        });
        class AccessorName extends RangeError {}
        class NonStringName extends RangeError {}
        Object.defineProperty(AccessorName.prototype, "name", { get: getter });
        Object.defineProperty(NonStringName.prototype, "name", { value: { marker } });
        const revoked = revokedProxy({ marker });
        const uninspectable = new Proxy(defect, {
          getPrototypeOf: () => {
            throw new Error(marker);
          },
        });
        let repeatReads = 0;
        const loopingPrototype = new Proxy(
          {},
          {
            getPrototypeOf: (): object => {
              if (++repeatReads > 1) throw new Error(marker);
              return loopingPrototype;
            },
          },
        );
        const repeat: object = Object.create(loopingPrototype);
        const compound = Cause.fromReasons([
          Cause.makeDieReason(defect),
          Cause.makeFailReason(declared),
        ]);
        const cases = [
          [Exit.fail(declared), "failure", "LeaseBusy"],
          [Exit.die(defect), "failure", "RangeError"],
          [Exit.fail(instanceAccessor), "failure", "RangeError"],
          [Exit.die(new AccessorName(marker)), "failure", "Error"],
          [Exit.die(new NonStringName(marker)), "failure", "Error"],
          [Exit.fail(marker), "failure", "string"],
          [Exit.die(mark.length), "failure", "number"],
          [Exit.fail(revoked), "failure", "object"],
          [Exit.die(revoked), "failure", "object"],
          [Exit.fail(uninspectable), "failure", "object"],
          [Exit.failCause(compound), "failure", "LeaseBusy"],
          [Exit.succeed(marker), "success", undefined],
          [Exit.interrupt(21), "interruption", undefined],
          [Exit.fail(repeat), "failure", "object"],
        ] as const;
        for (const [index, [input, outcome, errorType]] of cases.entries()) {
          const operation: Effect.Effect<unknown, unknown> = input;
          assertExit(
            yield* operation.pipe(
              Effect.withSpan(`${name}.${index}`, { attributes: { "error.type": marker } }),
              Effect.exit,
              Effect.withTracer(active),
            ),
            input,
          );
          const latest = (yield* read).find((span) => span.name === `${name}.${index}`);
          for (const span of [offered[index], latest]) {
            expect(span?.name).toBe(`${name}.${index}`);
            expect(span?.outcome).toStrictEqual({ _tag: outcome });
            expect(span?.attributes).toStrictEqual(
              errorType === undefined ? {} : { "error.type": errorType },
            );
            assertNoRaw(
              span!,
              marker,
              declared,
              defect,
              instanceAccessor,
              revoked,
              uninspectable,
              repeat,
              input,
            );
          }
        }
        expect(getterReads).toBe(0);
        expect(repeatReads).toBe(1);
      }),
    depth,
  );

  it.effect.prop(
    "S4b: deliberate detail stays on the matching child",
    { name, mark: word, traceId, spanId },
    ({ name, mark, traceId, spanId }) =>
      Effect.gen(function* () {
        const marker = `synthetic-private-${mark}`;
        const hidden = Redacted.make(marker);
        const nested = { marker };
        const failure = Object.assign(LeaseBusy.make({ message: marker }), {
          name: marker,
          stack: marker,
          cause: nested,
          arbitrary: marker,
          hidden,
        });
        const input = Exit.fail(failure);
        const decode = Schema.decodeUnknownSync(FinishedSpan, { onExcessProperty: "error" });
        for (const detail of [
          { ...fullDetail, retryable: true },
          { ...fullDetail, retryable: false },
          { ...reasonOnly, retryable: true },
          { ...reasonOnly, retryable: false },
          fullDetail,
          reasonOnly,
        ]) {
          const { store, read, offered } = withOffers(yield* subject.make);
          const childName = `${name}.claim`;
          const parentName = `${name}.reconcile`;
          const siblingName = `${name}.sibling`;
          let child: Tracer.Span | undefined;
          let sibling: Tracer.Span | undefined;
          const { parent, link, exit, siblingExit } = yield* Effect.gen(function* () {
            const parent = yield* Effect.currentSpan;
            const link = Tracer.externalSpan({
              traceId,
              spanId: spanId === parent.spanId ? parent.spanId.slice(1) : spanId,
              sampled: true,
            });
            const exit = yield* Effect.gen(function* () {
              child = yield* Effect.currentSpan;
              return yield* input;
            }).pipe(
              Effect.withSpan(childName, { links: [{ span: link, attributes: {} }] }),
              Effect.exit,
            );
            const siblingExit = yield* Effect.gen(function* () {
              sibling = yield* Effect.currentSpan;
              return yield* input;
            }).pipe(Effect.withSpan(siblingName), Effect.exit);
            return { parent, link, exit, siblingExit };
          }).pipe(
            Effect.withSpan(parentName, { root: true }),
            Effect.withTracer(tracer(store, [ruleFor(childName, detail)])),
          );
          assertExit(exit, input);
          assertExit(siblingExit, input);
          for (const spans of [offered, yield* read]) {
            expect(spans).toHaveLength(3);
            const kept = spans.find((span) => span.name === childName)!;
            expect(kept.traceId).toBe(parent.traceId);
            expect(kept.parent).toStrictEqual(ref(parent));
            expect(kept.links).toStrictEqual([{ ...ref(link), attributes: {} }]);
            expect(kept.parent?.spanId).not.toBe(kept.links[0]?.spanId);
            expect(kept.spanId).toBe(child?.spanId);
            expect(kept.outcome).toStrictEqual({ _tag: "failure", detail });
            expect(kept.attributes).toStrictEqual({ "error.type": "LeaseBusy" });
            expect(decode(kept)).toStrictEqual(kept);
            for (const tag of ["success", "interruption"]) {
              expect(decode({ ...kept, outcome: { _tag: tag } }).outcome).toStrictEqual({
                _tag: tag,
              });
              for (const extra of [
                detail,
                { explanation: fullDetail.explanation },
                { retryable: false },
              ]) {
                expect(() => decode({ ...kept, outcome: { _tag: tag, detail: extra } })).toThrow();
              }
            }
            const parentRecord = spans.find((finished) => finished.name === parentName);
            const siblingRecord = spans.find((finished) => finished.name === siblingName);
            expect(parentRecord?.spanId).toBe(parent.spanId);
            expect(parentRecord?.outcome).toStrictEqual({ _tag: "success" });
            expect(siblingRecord?.spanId).toBe(sibling?.spanId);
            expect(siblingRecord?.outcome).toStrictEqual({ _tag: "failure" });
            for (const span of spans) assertNoRaw(span, marker, failure, input, hidden, nested);
          }
        }
      }),
    depth,
  );

  it.effect.prop(
    "S4c: no evidence is not a diagnosis",
    { name, mark: word },
    ({ name, mark }) =>
      Effect.gen(function* () {
        const { store, read, offered } = withOffers(yield* subject.make);
        const marker = `synthetic-private-${mark}`;
        const failure = LeaseBusy.make({ message: marker });
        const rule = ruleFor(name);
        const active = tracer(store, [rule]);
        const foreign = OtherLeaseBusy.make({});
        const derived = new Derived({ message: marker });
        const revoked = revokedProxy(failure);
        const fail = Cause.makeFailReason(failure);
        const noDetail = (label: string, input: Exit.Exit<unknown, unknown>, type = "LeaseBusy") =>
          [label, active, name, input, "failure", type] as const;
        const primitive = tracer(store, [{ ...rule, prototype: String.prototype }]);
        const cases = [
          ["no rules", tracer(store), name, Exit.fail(failure), "failure", "LeaseBusy"],
          ["wrong span", active, `${name}.other`, Exit.fail(failure), "failure", "LeaseBusy"],
          noDetail("same class text", Exit.fail(foreign)),
          noDetail("derived", Exit.fail(derived)),
          noDetail("revoked", Exit.fail(revoked), "object"),
          ["primitive", primitive, name, Exit.fail(marker), "failure", "string"],
          ["success", active, name, Exit.succeed(failure), "success", undefined],
          ["interrupt", active, name, Exit.interrupt(21), "interruption", undefined],
          noDetail("empty", Exit.failCause(Cause.empty), "Error"),
          noDetail("die", Exit.die(failure)),
          noDetail(
            "two fails",
            Exit.failCause(
              Cause.fromReasons<LeaseBusy | OtherLeaseBusy>([fail, Cause.makeFailReason(foreign)]),
            ),
          ),
          noDetail(
            "fail and die",
            Exit.failCause(Cause.fromReasons([fail, Cause.makeDieReason(failure)])),
          ),
          noDetail(
            "fail and interrupt",
            Exit.failCause(Cause.fromReasons([fail, Cause.makeInterruptReason(21)])),
          ),
        ] as const;
        for (const [
          index,
          [label, tracer, spanName, input, outcome, errorType],
        ] of cases.entries()) {
          const operation: Effect.Effect<unknown, unknown> = input;
          assertExit(
            yield* operation.pipe(
              Effect.withSpan(spanName),
              Effect.exit,
              Effect.withTracer(tracer),
            ),
            input,
          );
          const offer = offered[index];
          const kept = (yield* read).find((span) => span.spanId === offer?.spanId);
          for (const span of [offer, kept]) {
            expect(span?.name, label).toBe(spanName);
            expect(span?.outcome, label).toStrictEqual({ _tag: outcome });
            expect(span?.attributes, label).toStrictEqual(
              errorType === undefined ? {} : { "error.type": errorType },
            );
            assertNoRaw(span!, marker, failure, foreign, derived, revoked, input);
          }
        }
        expect(offered).toHaveLength(cases.length);
        // Calibrate the negative matrix with the same rule and prototype as a single Fail.
        const exit = yield* Effect.fail(failure).pipe(
          Effect.withSpan(name),
          Effect.exit,
          Effect.withTracer(active),
        );
        assertExit(exit, Exit.fail(failure));
        expect(offered.at(-1)?.outcome).toStrictEqual({ _tag: "failure", detail: reasonOnly });
      }),
    depth,
  );

  it.effect.prop(
    "S4d: retain only the admitted snapshot",
    { name, mark: word },
    ({ name, mark }) =>
      Effect.gen(function* () {
        const { store, read, offered } = withOffers(yield* subject.make);
        const marker = `synthetic-private-${mark}`;
        const failure = LeaseBusy.make({ message: marker });
        const input = Exit.fail(failure);
        let getterReads = 0;
        const accessor = {
          get: () => {
            getterReads++;
            return marker;
          },
        };
        const source = Object.defineProperty(
          { ...fullDetail, extra: { marker } },
          "unrelated",
          accessor,
        );
        const winner = ruleFor(name, source);
        const rules = [
          revokedProxy(ruleFor(name)),
          ruleFor(name, revokedProxy({ ...reasonOnly })),
          Object.defineProperty(ruleFor(name), "span", accessor),
          Object.defineProperty(ruleFor(name), "prototype", accessor),
          Object.defineProperty(ruleFor(name), "detail", accessor),
          Object.setPrototypeOf({}, ruleFor(name)),
          ruleFor(
            name,
            Object.defineProperty({ ...reasonOnly }, "retryable", { value: undefined }),
          ),
          ruleFor(name, Object.setPrototypeOf({}, { reason: marker })),
          ruleFor(name, Object.defineProperty({ ...reasonOnly }, "reason", accessor)),
          ruleFor(name, Object.defineProperty({ ...reasonOnly }, "explanation", accessor)),
          ruleFor(name, Object.defineProperty({ ...reasonOnly }, "retryable", accessor)),
          ruleFor(name, { reason: "" }),
          ruleFor(name, Object.assign({ reason: "bad_explanation" }, { explanation: "" })),
          ruleFor(name, Object.assign({ reason: "bad_retryable" }, { retryable: marker })),
          winner,
          ruleFor(name, { reason: "not_first" }),
        ];
        const inherited = { ...reasonOnly };
        Object.setPrototypeOf(inherited, { explanation: marker, retryable: true });
        rules.push(ruleFor(`${name}.inherited`, inherited));
        Object.defineProperty(rules, rules.length, accessor);
        const active = tracer(store, rules);
        source.reason = marker;
        source.explanation = marker;
        winner.detail = { reason: marker };
        winner.span = `${name}.mutated`;
        winner.prototype = Derived.prototype;
        rules[0] = ruleFor(name, { reason: marker });
        const start = (spanName: string) =>
          active.span({
            name: spanName,
            kind: "internal",
            startTime: 1n,
            sampled: true,
            parent: Option.none(),
            annotations: Context.empty(),
            root: true,
            links: [],
          });
        const first = start(name);
        first.end(2n, input);
        expect(first.status._tag === "Ended" && first.status.exit).toBe(input);
        expect(offered[0]?.outcome).toStrictEqual({ _tag: "failure", detail: fullDetail });
        const allRaw = [failure, input, rules, winner, source, LeaseBusy.prototype];
        assertNoRaw(offered[0]!, marker, ...allRaw);
        const mutate = (span: FinishedSpan) => {
          expect(span.outcome._tag).toBe("failure");
          if (
            span.outcome._tag === "failure" &&
            "detail" in span.outcome &&
            typeof span.outcome.detail === "object" &&
            span.outcome.detail !== null
          ) {
            expect(Reflect.set(span.outcome.detail, "reason", marker)).toBe(true);
          }
        };
        mutate(offered[0]!);
        mutate((yield* read).find((span) => span.spanId === first.spanId)!);
        first.end(3n, Exit.void);
        const second = start(name);
        second.end(4n, input);
        const partial = start(`${name}.inherited`);
        partial.end(5n, input);
        expect(getterReads).toBe(0);
        expect(offered.map((span) => span.spanId)).toStrictEqual([
          first.spanId,
          second.spanId,
          partial.spanId,
        ]);
        for (const span of [...offered.slice(1), ...(yield* read)]) {
          expect(span.outcome).toStrictEqual({
            _tag: "failure",
            detail: span.spanId === partial.spanId ? reasonOnly : fullDetail,
          });
          assertNoRaw(span, marker, ...allRaw);
        }
      }),
    depth,
  );
};
