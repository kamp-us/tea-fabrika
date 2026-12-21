import { expect, it } from "@effect/vitest";
import {
  AgentId,
  AgentName,
  Change,
  IdentityUnavailable,
  Membership,
  Signed,
} from "@kalfa/identity";
import { StorageFailed, Unreachable } from "@kalfa/ledger";
import { Program, Tool } from "@kalfa/program";
import { Cause, Effect, Exit, Option, Redacted, Schema, Stream } from "effect";

import {
  changes,
  first,
  inputs,
  rows,
  runs,
  second,
  services,
  setup,
} from "./Program.test-support.ts";

const lost = new IdentityUnavailable({
  reason: new StorageFailed({ cause: Redacted.make("submit") }),
});
const offline = new IdentityUnavailable({
  reason: new Unreachable({ cause: Redacted.make("view") }),
});
const bad = IdentityUnavailable.badRow("broken join");
const trigger = Schema.TaggedStruct("trigger", {});

it.effect.prop(
  "H5 only a confirmed missing join ends a temporary submit failure before the request is saved",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const { summon, members, request } = yield* setup(draw);
        const plain = summon(request, draw.id).pipe(
          Effect.provideService(Membership, {
            ...members,
            submit: (signed) => members.submit(signed).pipe(Effect.andThen(Effect.fail(lost))),
          }),
        );
        expect(yield* Effect.flip(plain)).toBe(lost);
        expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined"]);
        expect((yield* summon(request, draw.id))._tag).toBe("started");
      }).pipe(Effect.provide(services));

      for (const cut of ["kept", "unknown", "bad", "id", "name", "signer"] as const) {
        yield* Effect.gen(function* () {
          const { request, members, process, address, summonInStep, addOther } = yield* setup(draw);
          const delivery = Program.DeliveryId.make("line" + draw.n);
          const agent = AgentId.make("tool-1:" + delivery);
          const retry = cut === "kept" || cut === "unknown";
          // A different join with the same name, id or signer proves nothing about this one.
          if (cut === "id" || cut === "name" || cut === "signer") {
            if (cut === "signer") yield* addOther;
            const joined = Change.Joined.make({
              project: request.project,
              agent: {
                id: cut === "id" ? AgentId.make("other") : agent,
                name: cut === "name" ? AgentName.make("b" + draw.name) : request.name,
              },
            });
            yield* members.submit(yield* Signed.make(joined, cut === "signer" ? second : first));
          }
          const outcomes: string[] = [];
          const later = Tool.make("report", {
            parameters: Schema.String,
            execute: (value, key) =>
              Effect.sync(() => {
                outcomes.push(value + "/" + key);
              }),
          });
          let firstRun = true;
          const host = Program.make("host").pipe(
            Program.inputs(trigger, function* () {
              const answer = yield* Effect.result(summonInStep(request));
              yield* later(
                answer._tag === "Success"
                  ? answer.success._tag
                  : answer.failure._tag === "IdentityUnavailable"
                    ? answer.failure.reason._tag
                    : answer.failure._tag,
              );
              if (answer._tag === "Failure" && firstRun) {
                firstRun = false;
                return yield* Effect.die("cut after a typed failure");
              }
            }),
          );
          let submitted = false;
          const send = host()(
            Stream.make(Program.deliver(trigger.make({}), { id: delivery })),
          ).pipe(
            Stream.runDrain,
            Effect.provideService(Membership, {
              ...members,
              view: Effect.suspend(() => {
                if (submitted && cut === "unknown") return Effect.fail(offline);
                if (submitted && cut === "bad") return Effect.fail(bad);
                return members.view;
              }),
              submit: (signed) =>
                Effect.gen(function* () {
                  if (cut === "kept") yield* members.submit(signed);
                  submitted = true;
                  return yield* lost;
                }),
            }),
          );
          const exit = yield* Effect.exit(send);
          if (Exit.isSuccess(exit)) return expect.fail("expected a cut before step confirmation");
          expect(yield* rows("agents/requests")).toHaveLength(0);
          expect(yield* rows("agents/summons")).toHaveLength(0);
          expect(yield* process.whereis(address)).toEqual(Option.none());
          const replay = host()(Stream.empty).pipe(Stream.runDrain);
          if (retry) {
            expect((yield* changes).map((row) => row.type)).toEqual(
              cut === "kept" ? ["created", "joined"] : ["created"],
            );
            expect(outcomes).toEqual([]);
            expect(Cause.squash(exit.cause)).toBe(lost);
            // Recovery may also fail before it can resubmit the join or pin the request.
            let reads = 0;
            const next = yield* Effect.exit(
              replay.pipe(
                Effect.provideService(Membership, {
                  ...members,
                  view: Effect.suspend(() =>
                    cut === "kept" && ++reads > 1 ? members.view : Effect.fail(offline),
                  ),
                }),
              ),
            );
            if (Exit.isSuccess(next))
              return expect.fail("an unavailable view cannot disprove the join");
            expect(Cause.squash(next.cause)).toBe(offline);
            expect(outcomes).toEqual([]);
            expect(JSON.stringify(yield* rows("journal/host"))).not.toContain(
              "agents.program.summon",
            );
          }
          yield* replay;
          const expected = retry ? "started" : cut === "bad" ? "BadRow" : "StorageFailed";
          expect(outcomes).toEqual([expected + "/tool-2:" + delivery]);
          if (!retry) {
            expect(yield* rows("agents/requests")).toHaveLength(0);
            expect(yield* process.whereis(address)).toEqual(Option.none());
            return;
          }
          expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined"]);
          const live = Option.getOrThrow(yield* process.whereis(address));
          expect(yield* rows("agents/requests")).toMatchObject([{ body: { agent } }]);
          expect(yield* rows("agents/summons")).toMatchObject([
            { body: { agent, id: live.id, pid: live.pid } },
          ]);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);
