// The laws of who counts behind a request, as the project answers it: the first sender asked for it, everybody behind it needs the
// right, and a request that has no name yet is answered without anybody.
import { expect, it } from "@effect/vitest";
import { AgentId, Sender } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Effect, Result } from "effect";
import { SecureRandom } from "effect/crypto";

import { NoSession } from "./index.ts";
import { fixture } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";

type Side = Parameters<typeof Mac.projectSide>[0];
/** The project's side over the usual world, with the people and rights that a law gives it. */
const world = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const f = yield* fixture(draw);
  const allowed = Effect.fnUntraced(function* (
    ask: Partial<Mac.Ask>,
    current: Side["current"],
    mayUse: Side["mayUse"] = () => Effect.succeed(true),
  ) {
    const side = yield* Mac.projectSide({ current, mayUse }).pipe(
      Effect.provideService(Process, f.process),
    );
    const usual = { origin: f.origin, reference: crypto.randomUUID(), action: "start" } as const;
    return yield* Effect.result(side.allowed({ ...usual, ...ask }));
  });
  return { ...f, allowed };
});
const no = Result.fail(new NoSession());

it.effect.prop(
  "P1 of two people behind a request the first one asked for it, and each of them needs the right",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const [human, other] = f.senders;
      for (const senders of [
        [other!, human!],
        [human!, other!],
      ] as const) {
        const [first, second] = senders;
        const from = (starter: typeof first.actsFor) => ({
          ...f.origin,
          work: { ...f.work, starter },
        });
        const people = {
          senders,
          requester: first.actsFor,
          owner: f.human,
          payer: f.human,
        };
        const current: Side["current"] = ({ origin }) => Effect.succeed({ ...people, origin });
        expect(yield* f.allowed({ origin: from(first.actsFor) }, current)).toEqual(
          Result.succeed(expect.objectContaining({ senders, owner: f.human })),
        );
        expect(yield* f.allowed({ origin: from(second.actsFor) }, current)).toEqual(no);
        for (const without of senders) {
          const asked: Sender[] = [];
          const mayUse: Side["mayUse"] = (sender) =>
            Effect.sync(() => {
              asked.push(sender);
              return sender !== without;
            });
          const answer = yield* f.allowed({ origin: from(first.actsFor) }, current, mayUse);
          expect(answer, "without " + senders.indexOf(without)).toEqual(no);
          expect(asked).toContain(without);
        }
      }
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "P2 a request that has no name yet is answered from the agent and its owner alone: nobody is behind it, and only its hand-over may ask so",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const nobody: Side["current"] = () => Effect.die("nobody can know");
      const right: Side["mayUse"] = () => Effect.die("nobody to ask about");
      const ask = (origin = f.origin, action: Mac.Ask["action"] = "accept") =>
        f.allowed({ origin, action, reference: null }, nobody, right);
      expect(yield* ask()).toEqual(
        Result.succeed({
          project: f.request.project,
          owner: f.human,
          senders: [],
          harness: f.request.harness,
          up: true,
        }),
      );
      const start = Process.Id.make(SecureRandom.uuidV4Unsafe());
      expect(yield* ask({ ...f.origin, start })).toEqual(no);
      const agent = AgentId.make("nobody" + draw.n);
      expect(yield* ask({ ...f.origin, work: { ...f.work, agent } })).toEqual(no);
      for (const action of ["turn", "start", "open", "state", "deliver"] as const)
        expect(yield* ask(f.origin, action), action).toEqual(no);
      // Once it has a name, somebody has to be behind it.
      const empty: Side["current"] = ({ origin }) =>
        Effect.succeed({ origin, senders: [], owner: f.human, payer: f.human });
      expect(yield* f.allowed({}, empty)).toEqual(no);
      yield* f.stop(draw.id).pipe(Effect.provideService(Turns, f.provider));
      expect(yield* ask()).toEqual(no);
    }).pipe(Effect.provide(services)),
  runs,
);
