import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Context,
  Effect,
  Exit,
  Option,
  Redacted,
  References,
  Schema,
  Tracer,
} from "effect";
import type { Scope } from "effect";

import { failureSuite } from "./Failure.test-support.ts";
import type { FinishedSpan, Store } from "./index.ts";
import { tracer } from "./index.ts";
import {
  between,
  contains,
  depth,
  name,
  nestedSpans,
  ref,
  revokedProxy,
  spanId,
  traceId,
  word,
} from "./Spans.test-support.ts";

export interface Subject {
  readonly make: Effect.Effect<
    {
      readonly store: Store;
      readonly read: Effect.Effect<ReadonlyArray<FinishedSpan>>;
    },
    never,
    Scope.Scope
  >;
}

const byId = (spans: ReadonlyArray<FinishedSpan>) => spans.map((span) => span.spanId).toSorted();
const only = (spans: ReadonlyArray<FinishedSpan>) => {
  expect(spans).toHaveLength(1);
  return spans[0]!;
};
class Declared extends Schema.TaggedError<Declared, { readonly brand: unique symbol }>()(
  "Declared",
  {
    marker: Schema.String,
  },
) {}

export const suite = (nameOfStore: string, subject: Subject): void => {
  describe(nameOfStore, () => {
    failureSuite(subject);
    it.effect.prop(
      "S1: plain Effect keeps only finished spans, once, even with repeated names or no sampling",
      { name, copies: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })) },
      ({ name, copies }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const active = tracer(store);
          const names = { root: `${name}.root`, child: `${name}.child` };
          const result = yield* nestedSpans(names, copies, read).pipe(Effect.withTracer(active));
          expect(result.started).toEqual([]);
          expect(byId(result.finished)).toEqual(result.children.toSorted());
          expect(result.finished.map((span) => span.name)).toEqual(
            Array.from({ length: copies }, () => names.child),
          );
          const completed = [result.root, ...result.children];
          expect(new Set(completed).size).toBe(completed.length);
          expect(byId(yield* read)).toEqual(completed.toSorted());
          expect((yield* read).find((span) => span.spanId === result.root)?.name).toBe(names.root);

          const unsampled = yield* Effect.currentSpan.pipe(
            Effect.withSpan(`${name}.unsampled`, { sampled: false }),
            Effect.withTracer(active),
          );
          const spent = yield* read;
          expect(byId(spent)).toEqual([...completed, unsampled.spanId].toSorted());
          expect(spent.find((span) => span.spanId === unsampled.spanId)?.sampled).toBe(false);

          yield* Effect.void.pipe(
            Effect.withSpan(`${name}.disabled`),
            Effect.withTracerEnabled(false),
            Effect.withTracer(active),
          );
          expect(yield* read).toEqual(spent);
        }),
      depth,
    );

    it.effect.prop(
      "S2: keep local and explicit parents independently of links",
      { name, spanId, traceId, mark: word, sampled: Schema.Boolean },
      ({ name, spanId, traceId, mark, sampled }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const external = Tracer.externalSpan({ traceId, spanId, sampled });
          const other = Tracer.externalSpan({
            traceId: `f${traceId.slice(1)}`,
            spanId,
            sampled: !sampled,
          });
          const cross = { span: other, attributes: { mark } };
          const [root, child, explicit] = yield* Effect.gen(function* () {
            const root = yield* Effect.currentSpan;
            const child = yield* Effect.currentSpan.pipe(
              Effect.withSpan(`${name}.child`, { links: [cross] }),
            );
            const explicit = yield* Effect.currentSpan.pipe(
              Effect.withSpan(`${name}.explicit`, {
                parent: external,
                links: [{ span: external, attributes: { same: true } }, cross],
              }),
            );
            return [root, child, explicit] as const;
          }).pipe(
            Effect.withSpan(name, { root: true, links: [cross] }),
            Effect.withTracer(tracer(store)),
          );
          const spans = yield* read;
          const kept = (span: Tracer.Span) => spans.find((record) => record.spanId === span.spanId);
          const link = { ...ref(other), attributes: { mark } };
          expect(kept(root)?.parent).toBeNull();
          expect(kept(root)?.links).toEqual([link]);
          expect(kept(child)?.parent).toEqual(ref(root));
          expect(kept(child)?.traceId).toBe(root.traceId);
          expect(kept(child)?.links).toEqual([link]);
          expect(kept(explicit)?.parent).toEqual(ref(external));
          expect(kept(explicit)?.traceId).toBe(traceId);
          expect(kept(explicit)?.links).toEqual([
            { ...ref(external), attributes: { same: true } },
            link,
          ]);
        }),
      depth,
    );

    it.effect.prop(
      "S3: keep identity, kind, exact times, supported values and ordered events and links",
      {
        name,
        time: between(10n ** 16n, 10n ** 19n),
        text: word.pipe(Arbitrary.map((tail) => `${"0123456789".repeat(220)}${tail}`)),
        number: Schema.Finite,
        flag: Schema.Boolean,
        words: Arbitrary.array(word, { minLength: 1, maxLength: 5 }),
        numbers: Schema.Array(Schema.Finite).check(Schema.isBetweenLength(1, 5)),
        flags: Schema.Array(Schema.Boolean).check(Schema.isBetweenLength(1, 5)),
      },
      ({ name, time, text, number, flag, words, numbers, flags }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const active = tracer(store);
          const values = {
            text,
            number,
            flag,
            words,
            numbers,
            flags,
            empty: [],
            ["__proto__"]: "own-key",
          };
          const different = { ...values, flag: !flag };
          const expected = new Map<string, FinishedSpan>();
          const kinds = ["internal", "server", "client", "producer", "consumer"] as const;
          for (const kind of kinds) {
            const span = active.span({
              name: `${name}.${kind}`,
              kind,
              startTime: time,
              sampled: flag,
              parent: Option.none(),
              annotations: Context.empty(),
              root: true,
              links: [],
            });
            for (const [key, value] of Object.entries(values)) span.attribute(key, value);
            const external = Tracer.externalSpan({
              traceId: `${span.traceId}.other`,
              spanId: span.spanId,
              sampled: !flag,
            });
            span.addLinks([
              { span, attributes: values },
              { span: external, attributes: different },
            ]);
            span.event(`${name}.first`, time + 1n, values);
            span.event(`${name}.second`, time + 2n, different);
            span.end(time + 3n, Exit.void);
            expected.set(span.spanId, {
              ...ref(span),
              name: `${name}.${kind}`,
              kind,
              parent: null,
              startTimeUnixNano: time,
              endTimeUnixNano: time + 3n,
              attributes: values,
              links: [
                { ...ref(span), attributes: values },
                { ...ref(external), attributes: different },
              ],
              events: [
                { name: `${name}.first`, timeUnixNano: time + 1n, attributes: values },
                { name: `${name}.second`, timeUnixNano: time + 2n, attributes: different },
              ],
              outcome: { _tag: "success" },
            });
          }
          const spans = yield* read;
          expect(byId(spans)).toEqual([...expected.keys()].toSorted());
          for (const span of spans) expect(span).toEqual(expected.get(span.spanId));
        }),
      depth,
    );

    it.effect.prop(
      "S4: keep the outcome and authoritative failure class without changing the program exit",
      { name, mark: word },
      ({ name, mark }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const active = tracer(store);
          const marker = `synthetic-error-${mark}`;
          const declared = Declared.make({ marker });
          const defect = new RangeError(marker);
          const revoked = revokedProxy({ marker });
          const throwingPrototype = new Proxy(defect, {
            getPrototypeOf: () => {
              throw new Error(marker);
            },
          });
          const compound = Cause.fromReasons([
            Cause.makeDieReason(defect),
            Cause.makeFailReason(declared),
          ]);
          const cases = [
            {
              label: "success",
              exit: Exit.succeed(marker),
              outcome: "success",
              errorType: undefined,
            },
            {
              label: "declared",
              exit: Exit.fail(declared),
              outcome: "failure",
              errorType: "Declared",
            },
            {
              label: "defect",
              exit: Exit.die(defect),
              outcome: "failure",
              errorType: "RangeError",
            },
            {
              label: "string-failure",
              exit: Exit.fail(marker),
              outcome: "failure",
              errorType: "string",
            },
            {
              label: "number-defect",
              exit: Exit.die(mark.length),
              outcome: "failure",
              errorType: "number",
            },
            {
              label: "revoked-failure",
              exit: Exit.fail(revoked),
              outcome: "failure",
              errorType: "object",
            },
            {
              label: "revoked-defect",
              exit: Exit.die(revoked),
              outcome: "failure",
              errorType: "object",
            },
            {
              label: "throwing-error-prototype",
              exit: Exit.fail(throwingPrototype),
              outcome: "failure",
              errorType: "object",
            },
            {
              label: "compound",
              exit: Exit.failCause(compound),
              outcome: "failure",
              errorType: "Declared",
            },
            {
              label: "interruption",
              exit: Exit.interrupt(21),
              outcome: "interruption",
              errorType: undefined,
            },
          ] as const;
          for (const { label, exit, errorType } of cases) {
            const input: Exit.Exit<string, string | Declared | { marker: string } | RangeError> =
              exit;
            const actual = yield* input.pipe(
              Effect.withSpan(`${name}.${label}`, {
                attributes: errorType ? { "error.type": "stale" } : {},
              }),
              Effect.exit,
              Effect.withTracer(active),
            );
            expect(actual._tag, label).toBe(input._tag);
            if (Exit.isSuccess(actual) && Exit.isSuccess(input))
              expect(actual.value).toBe(input.value);
            if (Exit.isFailure(actual) && Exit.isFailure(input)) {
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
                expect(
                  Object.is(payload(actual.cause.reasons[index]!), payload(reason)),
                  label,
                ).toBe(true);
              }
            }
          }
          const spans = yield* read;
          expect(spans.map((span) => span.name).toSorted()).toEqual(
            cases.map(({ label }) => `${name}.${label}`).toSorted(),
          );
          for (const { label, outcome, errorType } of cases) {
            const span = spans.find((span) => span.name === `${name}.${label}`)!;
            expect(span.outcome._tag).toBe(outcome);
            expect(span.attributes["error.type"]).toBe(errorType);
            expect(
              contains(
                span,
                (value) =>
                  value === declared ||
                  value === defect ||
                  value === revoked ||
                  value === throwingPrototype ||
                  (typeof value === "string" && value.includes(marker)),
              ),
            ).toBe(false);
          }
        }),
      depth,
    );

    it.effect.prop(
      "S5: mask Redacted span, event and link values while preserving their keys and safe siblings",
      { name, mark: word },
      ({ name, mark }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const marker = `synthetic-secret-${mark}`;
          const attrs = (where: string) => ({
            safe: `${where}-${mark}`,
            hidden: Redacted.make(`${marker}-${where}`, { label: marker }),
          });
          const current = yield* Effect.gen(function* () {
            const span = yield* Effect.currentSpan;
            span.event(`${name}.event`, 123n, attrs("event"));
            span.addLinks([{ span, attributes: attrs("link") }]);
            return span;
          }).pipe(
            Effect.withSpan(name, { attributes: attrs("span") }),
            Effect.withTracer(tracer(store)),
          );
          const span = only(yield* read);
          expect(span.spanId).toBe(current.spanId);
          expect(span.attributes).toEqual({ safe: `span-${mark}`, hidden: "<redacted>" });
          expect(span.events.map((event) => event.attributes)).toEqual([
            { safe: `event-${mark}`, hidden: "<redacted>" },
          ]);
          expect(span.links.map((link) => link.attributes)).toEqual([
            { safe: `link-${mark}`, hidden: "<redacted>" },
          ]);
          expect(
            contains(
              span,
              (value) =>
                Redacted.isRedacted(value) || (typeof value === "string" && value.includes(marker)),
            ),
          ).toBe(false);
        }),
      depth,
    );

    it.effect.prop(
      "S5a: a value that fails inspection leaves the program exit and supported siblings intact",
      { name, mark: word, safe: Schema.Boolean },
      ({ name, mark, safe }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const throwingTrap = () => {
            throw new Error(mark);
          };
          let getterReads = 0;
          const forbiddenRead = () => {
            getterReads++;
            return throwingTrap();
          };
          const values = [
            revokedProxy({ mark }),
            new Proxy({ mark }, { has: throwingTrap }),
            new Proxy([mark], {
              getOwnPropertyDescriptor: (target, key) =>
                key === "0" ? throwingTrap() : Object.getOwnPropertyDescriptor(target, key),
            }),
            new Proxy([mark], { get: forbiddenRead }),
            Object.defineProperty([mark], "0", { get: forbiddenRead }),
          ];
          const active = tracer(store);
          for (const [index, bad] of values.entries()) {
            const attributes = { safe, bad, good: [mark] };
            const exit = yield* Effect.gen(function* () {
              const span = yield* Effect.currentSpan;
              span.event(`${name}.event`, 12n, attributes);
              span.addLinks([{ span, attributes }]);
              return mark;
            }).pipe(
              Effect.withSpan(`${name}.${index}`, { attributes }),
              Effect.exit,
              Effect.withTracer(active),
            );
            expect(Exit.isSuccess(exit) && exit.value).toBe(mark);
          }
          expect(getterReads).toBe(0);
          const spans = yield* read;
          expect(spans).toHaveLength(values.length);
          for (const span of spans) {
            expect(span.events).toHaveLength(1);
            expect(span.links).toHaveLength(1);
            for (const attributes of [
              span.attributes,
              span.events[0]!.attributes,
              span.links[0]!.attributes,
            ]) {
              expect(attributes.safe).toBe(safe);
              expect(attributes.good).toEqual([mark]);
            }
          }
        }),
      depth,
    );

    it.effect.prop(
      "S5b: an unreadable event or link attribute record leaves identity and readable data intact",
      { name, mark: word, time: between(1n, 10n ** 16n) },
      ({ name, mark, time }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const throwingTrap = () => {
            throw new Error(mark);
          };
          let getterReads = 0;
          const partial = new Proxy(
            {
              bad: mark,
              safe: mark,
              get accessor() {
                getterReads++;
                return throwingTrap();
              },
            },
            {
              getOwnPropertyDescriptor: (target, key) =>
                key === "bad" ? throwingTrap() : Object.getOwnPropertyDescriptor(target, key),
            },
          );
          const records = [
            revokedProxy({}),
            new Proxy({}, { ownKeys: throwingTrap }),
            partial,
            { safe: mark },
          ];
          const exit = yield* Effect.gen(function* () {
            const span = yield* Effect.currentSpan;
            for (const [index, attributes] of records.entries()) {
              span.event(`${name}.${index}`, time + BigInt(index), attributes);
              span.addLinks([
                {
                  span: Tracer.externalSpan({
                    traceId: span.traceId,
                    spanId: `link-${index}`,
                    sampled: true,
                  }),
                  attributes,
                },
              ]);
            }
            return ref(span);
          }).pipe(
            Effect.withSpan(name, { attributes: { kept: mark } }),
            Effect.exit,
            Effect.withTracer(tracer(store)),
          );
          expect(Exit.isSuccess(exit)).toBe(true);
          expect(getterReads).toBe(0);
          const span = only(yield* read);
          expect(Exit.isSuccess(exit) ? exit.value : undefined).toEqual(ref(span));
          expect(span.attributes.kept).toBe(mark);
          expect(span.events.map((event) => [event.name, event.timeUnixNano])).toEqual(
            records.map((_, index) => [`${name}.${index}`, time + BigInt(index)]),
          );
          expect(
            span.links.map(({ traceId, spanId, sampled }) => ({ traceId, spanId, sampled })),
          ).toEqual(
            records.map((_, index) => ({
              traceId: span.traceId,
              spanId: `link-${index}`,
              sampled: true,
            })),
          );
          for (const index of [2, 3]) {
            expect(span.events[index]?.attributes.safe).toBe(mark);
            expect(span.links[index]?.attributes.safe).toBe(mark);
          }
        }),
      depth,
    );

    it.effect("S6 scenario: the real store write runs with the active tracer disabled", () =>
      Effect.gen(function* () {
        const { store, read } = yield* subject.make;
        const allocations: Array<string> = [];
        const observations: Array<{ tracer: Tracer.Tracer; enabled: boolean }> = [];
        let writing = false;
        const active = tracer({
          write: (span) => {
            const write = Effect.suspend(() => store.write(span));
            if (writing) return write;
            writing = true;
            const probe = Effect.gen(function* () {
              observations.push({
                tracer: yield* Effect.tracer,
                enabled: yield* References.TracerEnabled,
              });
              yield* write;
            }).pipe(Effect.withSpan("probe.write"));
            return probe.pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  writing = false;
                }),
              ),
            );
          },
        });
        const allocate = active.span;
        active.span = function (options) {
          allocations.push(options.name);
          return allocate.call(this, options);
        };
        yield* Effect.gen(function* () {
          yield* Effect.void.pipe(Effect.withSpan("probe.first"));
          yield* Effect.void.pipe(Effect.withSpan("probe.last"));
        }).pipe(Effect.withTracer(active));
        expect(observations).toHaveLength(2);
        for (const observation of observations) {
          expect(observation.tracer).toBe(active);
          expect(observation.enabled).toBe(false);
        }
        expect(allocations).toEqual(["probe.first", "probe.last"]);
        expect((yield* read).map((span) => span.name).toSorted()).toEqual([
          "probe.first",
          "probe.last",
        ]);
      }),
    );

    it.effect.prop(
      "S6a: a synchronous store fault does not replace the program result or cause",
      { name, mark: word },
      ({ name, mark }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const fault = new Error(mark);
          const construction = `${name}.construction`;
          const execution = `${name}.execution`;
          const recovery = `${name}.recovery`;
          const attempted: Array<string> = [];
          const active = tracer({
            write: (span) => {
              attempted.push(span.name);
              if (span.name === construction) throw fault;
              if (span.name === execution) return Effect.die(fault);
              return store.write(span);
            },
          });
          for (const failedWrite of [construction, execution]) {
            const succeeded = yield* Effect.succeed(mark).pipe(
              Effect.withSpan(failedWrite),
              Effect.exit,
              Effect.withTracer(active),
            );
            expect(Exit.isSuccess(succeeded) && succeeded.value, succeeded._tag).toBe(mark);
            const failed = yield* Effect.fail(mark).pipe(
              Effect.withSpan(failedWrite),
              Effect.exit,
              Effect.withTracer(active),
            );
            const reasons = Exit.isFailure(failed) ? failed.cause.reasons : [];
            expect(reasons).toHaveLength(1);
            const reason = reasons[0]!;
            expect(Cause.isFailReason(reason) && reason.error, reason._tag).toBe(mark);
          }
          yield* Effect.void.pipe(Effect.withSpan(recovery), Effect.withTracer(active));
          expect(attempted).toEqual([construction, construction, execution, execution, recovery]);
          expect(only(yield* read).name).toBe(recovery);
        }),
      depth,
    );

    it.effect.prop(
      "S7: end owns its data once, and changing a read cannot change the store",
      { name, mark: word, time: between(1n, 10n ** 16n) },
      ({ name, mark, time }) =>
        Effect.gen(function* () {
          const { store, read } = yield* subject.make;
          const offered: Array<FinishedSpan> = [];
          const active = tracer({
            write: (finished) =>
              Effect.suspend(() => {
                offered.push(finished);
                return store.write(finished);
              }),
          });
          const values = [`before-${mark}`];
          const event = { mark: `event-${mark}`, values };
          const link = { mark: `link-${mark}`, values };
          const span = active.span({
            name,
            startTime: time,
            kind: "internal",
            sampled: true,
            parent: Option.none(),
            annotations: Context.empty(),
            root: true,
            links: [],
          });
          span.attribute("values", values);
          span.event(`${name}.event`, time + 1n, event);
          span.addLinks([{ span, attributes: link }]);
          span.end(time + 2n, Exit.void);
          values[0] = `changed-${mark}`;
          event.mark = `changed-event-${mark}`;
          link.mark = `changed-link-${mark}`;

          const expected = {
            ...ref(span),
            name,
            parent: null,
            kind: "internal",
            startTimeUnixNano: time,
            endTimeUnixNano: time + 2n,
            attributes: { values: [`before-${mark}`] },
            outcome: { _tag: "success" },
            events: [
              {
                name: `${name}.event`,
                timeUnixNano: time + 1n,
                attributes: { mark: `event-${mark}`, values: [`before-${mark}`] },
              },
            ],
            links: [
              { ...ref(span), attributes: { mark: `link-${mark}`, values: [`before-${mark}`] } },
            ],
          };
          expect(offered).toEqual([expected]);
          const first = yield* read;
          const record = only(first);
          expect(record).toEqual(expected);
          Reflect.set(record, "name", "changed");
          Reflect.set(record.attributes, "values", []);
          const readValues = record.events[0]?.attributes.values;
          if (Array.isArray(readValues)) Reflect.set(readValues, "0", "changed");
          Reflect.set(record.links[0]!.attributes, "mark", "changed");
          Reflect.set(record.links, "length", 0);
          Reflect.set(record.outcome, "_tag", "failure");
          Reflect.set(first, "length", 0);
          span.end(time + 5n, Exit.die(`${name}.different-end`));
          expect(offered).toEqual([expected]);
          expect(yield* read).toEqual([expected]);
        }),
      depth,
    );
  });
};
