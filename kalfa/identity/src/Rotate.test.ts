// R1 and R2, a client rotates its own key: each class the plan names, on the rotate scene, in memory on every pull request. The scene holds two humans with a
// key of every kind, a window already out, an open invite of h1, an own-invite key and a new human's key and sheet waiting.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result } from "effect";

import { answer, keysFor, keysHeld, sceneTexture, signedMove } from "./History.test-support.ts";
import { Kept } from "./Kept.ts";
import { State } from "./Key.ts";
import { between, bytes, SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import type { RFixture } from "./Recovery.test-support.ts";
import {
  chain,
  judgeX,
  knownSignerProbes,
  type RotateMove,
  rotateProbes,
  rotateScene,
  T,
  tryX,
  validRotates,
  verdictOf,
  type XProbe,
} from "./Rotate.test-support.ts";
import { validProof } from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

const texture = Arbitrary.all({
  scene: sceneTexture,
  t0: between(0, 1_000_000_000_000),
  challenge: bytes(32),
});

/** Each probe's answer, the model's, and whether the project is the very value it was. */
const probed = (probe: XProbe) => {
  const result = tryX(probe.base, probe.move);

  return {
    answer: answer(result),
    model: verdictOf(judgeX(probe.base.state, probe.move, probe.base.at)),
    project: Result.isSuccess(result) ? "changed" : "unchanged",
    keys: keysHeld(probe.base.project),
  };
};

const taken = (fixture: RFixture, move: RotateMove): Project => {
  const result = tryX(fixture, move);

  if (Result.isFailure(result)) {
    throw new Error(`the rotate was refused: ${result.failure.reason}`);
  }

  return result.success;
};

/** What a sign-in with the key of a number answers on a project: the sender, or the refusal's tag. */
const signIn = (
  fixture: RFixture,
  project: Project,
  n: number,
  challenge: SignIn.Challenge,
): unknown => {
  const checked = SignIn.check(
    project,
    validProof(fixture.ctx.world(n), project.id, challenge),
    challenge,
  );

  return Result.isSuccess(checked) ? checked.success : checked.failure._tag;
};

/** Every line R1 claims for one rotate that landed: `before` is the project it went to, `after` the project it gave. */
const landed = (
  fixture: RFixture,
  before: Project,
  after: Project,
  move: RotateMove,
  challenge: SignIn.Challenge,
  note: string,
) => {
  const key = (n: number) => fixture.ctx.world(n).key;
  const old =
    before.key(key(move.key)).pipe(Option.getOrUndefined) ?? expect.fail(`${note}: the old key`);
  const oldSender =
    before.sender(old.id).pipe(Option.getOrUndefined) ?? expect.fail(`${note}: the old sender`);

  expect(
    after.key(old.id).pipe(
      Option.map((each) => each.state),
      Option.getOrUndefined,
    ),
    `${note}: the old key is rotated to the next`,
  ).toEqual(State.cases.rotated.make({ next: key(move.next) }));
  expect(
    after.keys.at(-1),
    `${note}: the next key is in, last, with the old key's kind, human and origin`,
  ).toEqual({
    id: key(move.next),
    kind: old.kind,
    human: old.human,
    origin: old.origin,
    state: State.cases.in.make({}),
  });
  expect(after.keys.length, `${note}: one key more`).toBe(before.keys.length + 1);

  for (const [index, each] of before.keys.entries()) {
    if (each.id !== old.id) {
      expect(after.keys[index], `${note}: the key ${each.id} is the very value it was`).toBe(each);
    }
  }

  for (const [index, each] of before.humans.entries()) {
    expect(after.humans[index], `${note}: the human ${each.id} is the very value it was`).toBe(
      each,
    );
  }

  expect(after.humans.length, `${note}: no human more`).toBe(before.humans.length);

  for (const [index, each] of before.invites.entries()) {
    expect(after.invites[index], `${note}: the invite ${each.id} is the very value it was`).toBe(
      each,
    );
  }

  expect(after.invites.length, `${note}: no invite more`).toBe(before.invites.length);
  expect(after.agents.length, `${note}: no agent more`).toBe(before.agents.length);

  for (const [index, each] of before.agents.entries()) {
    if (Option.contains(each.key, old.id)) {
      expect(
        {
          id: after.agents[index]?.id,
          name: after.agents[index]?.name,
          human: after.agents[index]?.human,
          key: after.agents[index]?.key,
        },
        `${note}: the agent keeps its place, id and name, with the next key`,
      ).toEqual({
        id: each.id,
        name: each.name,
        human: each.human,
        key: Option.some(key(move.next)),
      });
    } else {
      expect(after.agents[index], `${note}: the agent ${each.id} is the very value it was`).toBe(
        each,
      );
    }
  }

  expect(
    after.sender(key(move.next)),
    `${note}: the next key gets the old key's sender, with its own key`,
  ).toEqual(Option.some({ ...oldSender, key: key(move.next) }));
  expect(Option.isNone(after.sender(old.id)), `${note}: the old key gets no sender`).toBe(true);
  expect(signIn(fixture, after, move.key, challenge), `${note}: the old key's sign-in`).toBe(
    "SignInRefused",
  );
  expect(signIn(fixture, after, move.next, challenge), `${note}: the next key's sign-in`).toEqual({
    ...oldSender,
    key: key(move.next),
  });
  expect(
    answer(
      after.apply(
        new Kept({
          signed: signedMove(fixture.ctx, {
            _: "grant",
            signer: move.key,
            target: 7000,
            kind: "window",
          }),
          keptAt: fixture.at,
        }),
      ),
    ),
    `${note}: the old key signing a grant`,
  ).toBe("KeyOut");
  expect(after.revision, `${note}: the revision is one more`).toBe(before.revision + 1);
};

// R1. Plant: leave the old key in; give the next key `granted { grantedBy: old }` (the origin line); leave the agent's key as the old one (the agent line); put
// out every client key of that human (the very-value line).
it.effect.prop(
  "R1 a rotate lands: after each of W, H, C and A rotates on the scene, the old key is rotated to the next, the next key is in, last, with the old key's kind, human and origin, every other key, human and invite is the very value it was, A's agent keeps its place, id and name with the next key, the next key's sender is the old one's with its key, the old key gets none, signs in to SignInRefused and signs a grant to KeyOut, the revision is one more, and the next key of W rotates again the same way",
  { drawn: texture },
  ({ drawn }) =>
    Effect.sync(() => {
      const s = rotateScene(drawn.scene, drawn.t0);
      const challenge = SignIn.fromBytes(drawn.challenge);
      const rotates = validRotates(s);

      expect(rotates.length, "(o1) every kind that rotates").toBe(4);

      for (const { note, move } of rotates) {
        expect(verdictOf(judgeX(s.state, move, s.at)), `(o1) ${note}: the model takes it`).toBe(
          "ok",
        );
        landed(s, s.project, taken(s, move), move, challenge, `(o1) ${note}`);
      }

      const { first, move } = chain(s);

      expect(
        first.project.key(s.ctx.world(T.W).key).pipe(
          Option.map((key) => key.state._tag),
          Option.getOrUndefined,
        ),
        "the chain's first rotate",
      ).toBe("rotated");
      landed(
        first,
        first.project,
        taken(first, move),
        move,
        challenge,
        "(o1) the chain's second rotate",
      );
      expect(
        keysHeld(taken(first, move))
          .slice(0, -1)
          .map((key) => key.id),
        "the chain keeps every key in its place",
      ).toEqual(keysFor(first.ctx, first.state.model).map((key) => key.id));
    }),
  { arbitrary: { runs: 10, seed: SEED } },
);

// R2. Plant: drop the stamp check (the OtherSender lines land); compare only the stamp's key (the wrong-kind, wrong-human and agent-name lines land); check
// the stamp before the signature (the BadSignature line with no stamp is NoSender); let a known signer take the rotate path (W signing its own lands); drop
// `#used(next)` (the invite-key line lands); check `next` against `keys` only (the waiting key and sheet lines land).
it.effect.prop(
  "R2 rotates refused: each rotate of the plan's classes that fails the signature, the project, the stamp's presence, the stamp's match or a next already used, and each signed by a key of the project, gets its reason in the plan's order, and the project is the very value it was",
  { drawn: texture },
  ({ drawn }) =>
    Effect.sync(() => {
      const s = rotateScene(drawn.scene, drawn.t0);
      const probes = [...rotateProbes(s), ...knownSignerProbes(s)];

      expect(probes.length, "every class of (o2) and (o3)").toBe(32);

      for (const probe of probes) {
        expect(probed(probe), `${probe.cls} ${probe.note}`).toEqual({
          answer: probe.reason,
          model: probe.reason,
          project: "unchanged",
          keys: keysFor(s.ctx, s.state.model),
        });
      }
    }),
  { arbitrary: { runs: 10, seed: SEED } },
);
