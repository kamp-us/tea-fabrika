import { describe, expect, it } from "@effect/vitest";
import * as Ci from "@kampus/libfabrika/ci/Ci";
import * as CiTest from "@kampus/libfabrika/ci/CiTest";
import * as CodeHost from "@kampus/libfabrika/codehost/CodeHost";
import * as CodeHostTest from "@kampus/libfabrika/codehost/CodeHostTest";
import * as RepliesTest from "@kampus/libfabrika/runtime/RepliesTest";
import {
  Record as Rec,
  String as Str,
  Cause,
  Context,
  Effect,
  Exit,
  Formatter,
  Layer,
  Match,
  Redacted,
  Schema,
} from "effect";
import * as fc from "fast-check";

import { handlers } from "./handlers.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
const Tag = Schema.TaggedUnion({
  update: {},
});

/** The key of an answer named from its Cmd, such as `${cmd._tag}_ok`. */
const keyed = (name: string) => Schema.TaggedStruct(name, {}).make({});

describe("L12: handlers map faults", () => {
  it("keeps only the declared reason; defects and invalid inputs have one fixed failure; interrupts pass through", () => {
    fc.assert(
      fc.property(
        fc.record({
          method: fc.constantFrom("change", "update", "checks", "merge"),
          reason: fc.constantFrom("unavailable", "rate_limited", "refused"),
          cause: fc.option(fc.string({ unit: "binary", maxLength: 80 }), { nil: undefined }),
          kind: fc.constantFrom("fault", "defect", "interrupt", "bad_head", "no_attempt"),
          start: fc.boolean(),
        }),
        (cell) => {
          expect.hasAssertions();
          const head = Schema.decodeSync(CodeHost.Commit)(Str.repeat(40)("a"));
          const reason =
            cell.method === "checks" && cell.reason === "refused" ? "unavailable" : cell.reason;
          const cause = cell.cause === undefined ? undefined : new Error(cell.cause);

          const hostFault = CodeHost.CodeHostError.make({
            reason: Match.value(reason).pipe(
              Match.when("refused", () => CodeHost.Refused.make({ cause })),
              Match.when("rate_limited", () => CodeHost.RateLimited.make({ cause })),
              Match.orElse(() => CodeHost.Unavailable.make({ cause })),
            ),
          });

          const ciFault = Ci.CiError.make({
            reason:
              reason === "rate_limited"
                ? Ci.RateLimited.make({ cause })
                : Ci.Unavailable.make({ cause }),
          });

          const fail = <E>(fault: E): Effect.Effect<never, E> =>
            Match.value(cell.kind).pipe(
              Match.when("interrupt", () => Effect.interrupt),
              Match.when("defect", () => Effect.die(new Error(cell.cause ?? "defect"))),
              Match.orElse(() => Effect.fail(fault)),
            );

          const host = Layer.succeed(CodeHost.CodeHost, {
            change: () => fail(hostFault),
            update: () => fail(hostFault),
            merge: () => fail(hostFault),
          });

          const ci = Layer.succeed(Ci.Ci, { start: () => fail(ciFault), at: () => fail(ciFault) });

          const cmd: Record<string, unknown> = {
            ...keyed(cell.method),
            attempt: 1,
            change: 1,
            head,
            start: cell.start,
          };

          if (cell.kind === "bad_head") {
            if (cell.method === "change") {
              cmd.change = 0;
            } else {
              cmd.head = "short";
            }
          }

          if (cell.kind === "no_attempt") {
            delete cmd.attempt;
          }

          const exit = Effect.runSyncExit(
            handlers[cell.method]!(cmd).pipe(Effect.provide(Layer.merge(host, ci))),
          );

          if (cell.kind === "fault") {
            expect(Exit.isSuccess(exit)).toBe(true);

            if (Exit.isSuccess(exit)) {
              expect(exit.value).toEqual({ _tag: "Err", error: { _tag: reason } });
              expect(exit.value._tag === "Err" && Rec.keys(exit.value.error as object)).toEqual([
                "_tag",
              ]);
            }
          } else {
            expect(Exit.isFailure(exit)).toBe(true);

            if (Exit.isFailure(exit)) {
              if (cell.kind === "interrupt") {
                expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true);
              } else {
                const failures = exit.cause.reasons;
                expect(failures).toHaveLength(1);
                const reason = failures[0]!;
                expect(reason._tag).toBe("Fail");

                if (reason._tag === "Fail") {
                  expect(reason.error).toMatchObject({ _tag: "HandlerDefect", cmd: cell.method });
                  expect(Rec.has(Object(reason.error), "cause")).toBe(false);
                }
              }
            }
          }
        },
      ),
      { seed: 119120, numRuns: 100 },
    );
  });
});

it.effect.prop(
  "S2: [secrets] the update handler strips a generated fault's cause before it can become queue mail",
  {
    body: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{32}$/)),
    reason: Schema.Literals(["unavailable", "rate_limited", "refused"]),
  },
  ({ body, reason }) =>
    Effect.gen(function* () {
      const token = `ghp_${body}`;

      const services = yield* Layer.build(
        Layer.merge(
          CodeHostTest.layer({ token: Redacted.make(token) }),
          CiTest.layer({ token: Redacted.make(token) }),
        ),
      );

      yield* Context.get(services, CodeHostTest.Control).fail("update", { kind: "fault", reason });

      const outcome = yield* handlers.update!({
        ...Tag.cases.update.make({}),
        attempt: 1,
        change: 1,
        head: Str.repeat(40)("a"),
      }).pipe(Effect.provide(services));

      RepliesTest.unleaked([Formatter.formatJson(outcome)], [token]);
      expect(outcome).toEqual({ _tag: "Err", error: { _tag: reason } });
    }),
  { arbitrary: { seed: 119120, runs: 40 } },
);
