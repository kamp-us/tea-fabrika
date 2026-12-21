// R1 and R2, the revoke: who goes out with a key, which keys stay in, and the four refusals. They run in memory on every pull request. Each law makes one value of each class of the plan in every run:
// a key of kind human that was let in by the key revoked (a), a client key let in by another key of kind human (b), a revoked key that let in one key of each client kind, beside one that let in nothing (c),
// and a client key revoked by name before its granter is revoked (z).
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  answer,
  contextFor,
  fold,
  judge,
  kept,
  keysFor,
  keysHeld,
  liveFixture,
  type Move,
  N,
  sceneTexture,
  signedMove,
  succeeded,
} from "./History.test-support.ts";
import { State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";

const revoke = (signer: number, target: number): Move => ({ _: "revoke", signer, target });

/** Each key number the fixture makes, and its name, so a failure says which key. */
const NAMES = Object.entries(N);

const keyName = (n: number): string => NAMES.find(([, number]) => number === n)?.[0] ?? String(n);

/** A key that is out, who signed the revoke, and the key it named. */
interface Out {
  readonly n: number;
  readonly revokedBy: number;
  readonly revokedKey: number;
}

/** Every key of `keys` out, each as `signer` revoked it, naming `named`. */
const goes = (keys: ReadonlyArray<number>, signer: number, named: number): ReadonlyArray<Out> =>
  keys.map((n) => ({ n, revokedBy: signer, revokedKey: named }));

// R1. Plant: take out every key K let in, of any kind ((a) goes out); take out every key of K's human ((b) goes out); take out only keys of kind `window` ((c));
// drop the in check from the cascade ((z): W is swept again under D); record the key named as the signer.
it.effect.prop(
  "R1 revoke: after a revoke of K, K is out revoked by the signer with K named, every key that was in, of kind window, agent, computer or command and let in by K is out with K named, a key already out keeps its first reason, and every other key is as it was",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const live = liveFixture(scene);
      const { ctx } = live;
      const either = (index: number): number => ((scene.picks[index] ?? 0) % 2 === 0 ? N.D : N.L);
      const [signer0, signer1, signer2] = [either(0), either(1), either(2)];

      // Each fork is one or two revokes, and which of the two human keys signs one is drawn when it may be either.
      const forks: ReadonlyArray<{
        readonly name: string;
        readonly moves: ReadonlyArray<Move>;
        readonly out: ReadonlyArray<Out>;
      }> = [
        // (a) and (b): D let in the human keys L, P and R and, with L, every client key. D goes out with its own client keys: W, H, X and Q. L, P, R, A and C stay.
        {
          name: "D by L",
          moves: [revoke(N.L, N.D)],
          out: goes([N.D, N.W, N.H, N.X, N.Q], N.L, N.D),
        },
        // (a): P let in the human key Y and the window key PW. Y stays.
        { name: "P", moves: [revoke(signer0, N.P)], out: goes([N.P, N.PW], signer0, N.P) },
        // (c): R let in one key of each client kind.
        {
          name: "R",
          moves: [revoke(signer1, N.R)],
          out: goes([N.R, N.R1, N.R2, N.R3, N.R4], signer1, N.R),
        },
        // (c): Q let in nothing.
        { name: "Q", moves: [revoke(signer2, N.Q)], out: goes([N.Q], signer2, N.Q) },
        // A key that is out keeps its first reason: P goes first, and D after it.
        {
          name: "P, then D",
          moves: [revoke(N.D, N.P), revoke(N.L, N.D)],
          out: [...goes([N.P, N.PW], N.D, N.P), ...goes([N.D, N.W, N.H, N.X, N.Q], N.L, N.D)],
        },
        // (z): D revokes its window key W by name, then L revokes D. W keeps its first reason, named W and revoked by D, and is not swept again under D.
        {
          name: "W by name, then D",
          moves: [revoke(N.D, N.W), revoke(N.L, N.D)],
          out: [...goes([N.W], N.D, N.W), ...goes([N.D, N.H, N.X, N.Q], N.L, N.D)],
        },
        // (z), the other way round in time: H, a computer key of D's, by name by L, and then D by L.
        {
          name: "H by name, then D",
          moves: [revoke(N.L, N.H), revoke(N.L, N.D)],
          out: [...goes([N.H], N.L, N.H), ...goes([N.D, N.W, N.X, N.Q], N.L, N.D)],
        },
      ];

      expect(
        forks.map((fork) => fork.name),
        "the generator reaches (a), (b), (c) and (z)",
      ).toHaveLength(7);

      for (const { name, moves, out } of forks) {
        const after = fold(ctx, live, moves);
        const held = keysHeld(after.project);

        for (const [index, row] of after.model.rows.entries()) {
          const gone = out.find((each) => each.n === row.n);

          expect(held[index]?.state, `${name}: ${keyName(row.n)}`).toEqual(
            gone === undefined
              ? State.cases.in.make({})
              : State.cases.out.make({
                  revokedBy: ctx.world(gone.revokedBy).key,
                  revokedKey: ctx.world(gone.revokedKey).key,
                }),
          );
        }

        expect(held.length, `${name}: no key left the project`).toBe(live.model.rows.length);
        expect(keysHeld(after.project), `${name}: and every key, as the model gives it`).toEqual(
          keysFor(ctx, after.model),
        );
      }

      // (a), (b) and the sheet, by name, in the first fork: the equal roots and the keys of the other human key stay in, so a revoke is never a sweep of one human's keys.
      const first = fold(ctx, live, [revoke(N.L, N.D)]);

      for (const n of [N.L, N.P, N.R, N.Y, N.A, N.C, N.S]) {
        expect(
          Option.exists(first.project.key(ctx.world(n).key), (key) => State.guards.in(key.state)),
          `D revoked: ${keyName(n)} stays in`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// R2. Plant: treat a key never seen as in ((o) is taken); delete the in check ((p) is taken a second time); delete the self check ((q) is taken); delete the sheet check ((r) is taken); check the self rule
// before the in rule (a revoked human key revoking itself answers SelfRevoke); check the sheet before the in rule.
it.effect.prop(
  "R2 refusals: a revoke of a key the project never had or of a key that is out is NotIn, a key of kind human revoking itself is SelfRevoke, and a revoke of the sheet is SheetNotRevoked",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const live = liveFixture(scene);
      const { ctx } = live;
      const afterR = fold(ctx, live, [revoke(N.L, N.R), revoke(N.D, N.P)]);

      const probes: ReadonlyArray<{
        readonly cls: string;
        readonly note: string;
        readonly move: Move;
        readonly reason: string;
      }> = [
        { cls: "(o)", note: "never had, by D", move: revoke(N.D, N.Z), reason: "NotIn" },
        { cls: "(o)", note: "never had, by L", move: revoke(N.L, N.Z), reason: "NotIn" },
        ...[N.R, N.R1, N.R2, N.R3, N.R4, N.P, N.PW].flatMap((n) => [
          { cls: "(p)", note: `${keyName(n)} is out, by D`, move: revoke(N.D, n), reason: "NotIn" },
          { cls: "(p)", note: `${keyName(n)} is out, by L`, move: revoke(N.L, n), reason: "NotIn" },
        ]),
        { cls: "(q)", note: "D revokes D", move: revoke(N.D, N.D), reason: "SelfRevoke" },
        { cls: "(q)", note: "L revokes L", move: revoke(N.L, N.L), reason: "SelfRevoke" },
        {
          cls: "(r)",
          note: "D revokes the sheet",
          move: revoke(N.D, N.S),
          reason: "SheetNotRevoked",
        },
        {
          cls: "(r)",
          note: "L revokes the sheet",
          move: revoke(N.L, N.S),
          reason: "SheetNotRevoked",
        },
      ];

      expect(
        [...new Set(probes.map((each) => each.cls))],
        "the generator reaches every refusal",
      ).toEqual(["(o)", "(p)", "(q)", "(r)"]);

      const before = keysHeld(afterR.project);

      for (const each of probes) {
        const result = afterR.project.apply(kept(signedMove(ctx, each.move)));

        expect(answer(result), `${each.cls} ${each.note}`).toBe(each.reason);
        expect(
          judge(afterR.model, each.move),
          `${each.cls} ${each.note}: and the model agrees`,
        ).toEqual({
          _: "refused",
          reason: each.reason,
        });
      }

      expect(keysHeld(afterR.project), "refusals changed nothing").toEqual(before);

      // A key revoked a second time is NotIn, and the project after the first is the one that answers.
      const once = succeeded(live.project.apply(kept(signedMove(ctx, revoke(N.L, N.R1)))));

      expect(
        Result.isSuccess(once.apply(kept(signedMove(ctx, revoke(N.L, N.R1))))),
        "a second revoke of one key is refused",
      ).toBe(false);
      expect(answer(once.apply(kept(signedMove(ctx, revoke(N.L, N.R1))))), "with NotIn").toBe(
        "NotIn",
      );
      expect(contextFor(scene).project, "the project the probes name").toBe(ctx.project);
    }),
  { arbitrary: { runs: 60, seed: SEED } },
);
