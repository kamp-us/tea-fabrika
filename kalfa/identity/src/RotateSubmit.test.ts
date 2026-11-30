// M12, a rotate through `Membership` on the memory log: the rotate scene is kept through a service, W signs in, the next key signs a `rotated`, and the gateway
// hands over the stamp of W's connection. The classes run on the pure value in `Rotate.test.ts` and `RotateLive.test.ts`; this shows sign-in, a service and a
// log together. It runs in memory on every pull request. It is not part of `/test`: the rotate rule is in the pure value, and a log only keeps what Membership
// kept.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate, Result } from "effect";
import * as Change from "./Change.ts";
import { fixedScene, keysHeld } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type { Project } from "./Project.ts";
import { rotateScene, T } from "./Rotate.test-support.ts";
import * as Signed from "./Signed.ts";
import * as SignIn from "./SignIn.ts";

const answered = (exit: Exit.Exit<Revision, unknown>): string =>
  Exit.isSuccess(exit)
    ? `revision ${exit.value}`
    : Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "died",
        onSome: (error) => (Predicate.hasProperty(error, "reason") ? `refused ${String(error.reason)}` : "failed"),
      });

// M12. Plant: build `Kept` without `sentBy` in `submit` (the right stamp is NoSender); have the memory log drop `sentBy` (the new service fails BadRow).
it.effect(
  "M12 scenario: a rotate through Membership: W signs in, the next key signs a rotated, with no stamp it is NoSender and with h2's window stamp OtherSender, each keeping nothing, with W's stamp it is kept at the next revision, a new service over the same log views the same keys, the next key signs in as W's sender with its own key, the same rotated sent again with that sender or with none answers its first revision and the log does not grow, and W's sign-in is refused",
  () =>
    // scenario: why not generated: the classes run on the pure value in R2 and V5; this shows sign-in, a service and a log together once.
    Effect.gen(function* () {
      const log = yield* MembershipLog;
      const membership = yield* Membership.make;
      const s = rotateScene(fixedScene(73), 0);
      const { ctx } = s;
      const length = () => Effect.map(log.read(Revision.make(0)), (kept) => kept.length);

      for (const signed of s.signed) {
        yield* membership.submit(signed);
      }

      const read = Option.getOrUndefined(yield* membership.view) ?? expect.fail("a project");
      const challenge = SignIn.fromBytes(new Uint8Array(32).fill(5));
      // The gateway's half: the client proves its key, and check gives the sender the gateway holds for the connection.
      const signIn = (project: Project, n: number) =>
        Effect.map(SignIn.prove(project.id, challenge, ctx.world(n)), (proof) =>
          SignIn.check(project, proof, challenge),
        );
      const w = yield* signIn(read, T.W);
      const sender = Result.isSuccess(w) ? w.success : expect.fail("W signs in");
      const other = Option.getOrUndefined(read.sender(ctx.world(T.W2h).key)) ?? expect.fail("h2's window sender");
      const next = ctx.world(T.FRESH);
      const rotated = yield* Signed.make(
        Change.Rotated.make({ project: read.id, key: ctx.world(T.W).key, next: next.key }),
        next,
      );
      const before = yield* length();

      expect(answered(yield* Effect.exit(membership.submit(rotated))), "with no stamp").toBe("refused NoSender");
      expect(yield* length(), "keeps nothing").toBe(before);
      expect(answered(yield* Effect.exit(membership.submit(rotated, other))), "with h2's window stamp").toBe(
        "refused OtherSender",
      );
      expect(yield* length(), "keeps nothing").toBe(before);

      const first = yield* membership.submit(rotated, sender);

      expect(first, "with W's stamp, kept at the next revision").toBe(read.revision + 1);

      const project = Option.getOrUndefined(yield* membership.view) ?? expect.fail("a project");
      const fresh = yield* Membership.make;
      const viewed = yield* Effect.exit(fresh.view);
      const again = Exit.isSuccess(viewed) ? Option.getOrUndefined(viewed.value) : undefined;

      expect(again === undefined ? viewed : keysHeld(again), "a new service views the same keys").toEqual(
        keysHeld(project),
      );

      const signedIn = yield* signIn(project, T.FRESH);
      const nextSender = Result.isSuccess(signedIn) ? signedIn.success : expect.fail("the next key signs in");

      expect(nextSender, "the next key signs in as W's sender, with its own key").toEqual({ ...sender, key: next.key });

      const length2 = yield* length();

      expect(yield* membership.submit(rotated, nextSender), "sent again with the next key's sender").toBe(first);
      expect(yield* membership.submit(rotated), "sent again with none").toBe(first);
      expect(yield* length(), "the log does not grow").toBe(length2);

      const old = yield* signIn(project, T.W);

      expect(Result.isFailure(old) && old.failure._tag, "W's sign-in").toBe("SignInRefused");
    }).pipe(Effect.provide(MemoryLog.layer)),
);
