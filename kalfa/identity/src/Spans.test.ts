// T2, S5, T4 and T5, the spans. T5: `accept` makes one span, `identity.accept`, the parent of the invite signer's span and of `identity.sign`, and a kept submit
// carries the time it was kept at and the invite its change names. T4: `prove` makes one span, `identity.prove`, and `check` and `sender` make none. T2: `make` makes one span, `identity.sign`, with the change's tag, the project and the key, and the signer's own span is its child; `Project.created` and `apply` make none. It runs in
// memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option, Predicate, Result, Stream, type Tracer } from "effect";
import { TestClock } from "effect/testing";

import * as Change from "./Change.ts";
import {
  bookStep,
  changesFor,
  contextFor,
  createdSigned,
  emptyBook,
  type Expected,
  finalFixture,
  kept,
  N,
  sceneTexture,
  signedMove,
  submittedFor,
  validGrants,
} from "./History.test-support.ts";
import {
  inviteFixture,
  inviteTexture,
  validAccepts,
  withSameInvite,
} from "./Invite.test-support.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";
import { challenges, validProof } from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

// T2. Plant: name the span `identity.make`; leave out the project attribute; leave out the key attribute; make the span in `Project.apply` too; end the span outside the signer's span.
it.effect.prop(
  "T2 span: make makes one span, identity.sign, with the change's tag, the project and the signer's key as attributes, the signer's span is its child, and creating and applying make none",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const pair = ctx.world(N.D);

      for (const change of changesFor(scene)) {
        // The signer makes a span of its own, as Secrets' sign does.
        const signer: Signed.Signer<never, never> = {
          key: pair.key,
          sign: (bytes) => pair.sign(bytes).pipe(Effect.withSpan("signer.sign")),
        };

        const { exit, spans } = yield* watched(Signed.make(change, signer));
        const ours = spans.filter((span) => span.name === "identity.sign");
        const theirs = spans.filter((span) => span.name === "signer.sign");

        expect(Exit.isSuccess(exit), `${change._tag}: it signs`).toBe(true);
        expect(
          spans.map((span) => span.name).toSorted(),
          `${change._tag}: its span and the signer's, and no other`,
        ).toEqual(["identity.sign", "signer.sign"]);

        const span = ours[0];

        expect(
          span?.attributes.get("kalfa.identity.change"),
          `${change._tag}: the tag of the change`,
        ).toBe(change._tag);
        expect(span?.attributes.get("kalfa.identity.project"), `${change._tag}: the project`).toBe(
          ctx.project,
        );
        expect(span?.attributes.get("kalfa.identity.key"), `${change._tag}: the signer's key`).toBe(
          pair.key,
        );
        expect(
          [...(span?.attributes.keys() ?? [])].toSorted(),
          `${change._tag}: these three and no other`,
        ).toEqual(["kalfa.identity.change", "kalfa.identity.key", "kalfa.identity.project"]);
        expect(
          theirs[0]?.parent.pipe(Option.map((parent) => parent.spanId)),
          `${change._tag}: the signer's span is the child of ours`,
        ).toEqual(Option.map(Option.fromNullishOr(span), (found) => found.spanId));
      }

      // Creating and applying are plain calls: no span, and no Effect to put one in.
      const fixture = finalFixture(scene);

      const { spans } = yield* watched(
        Effect.sync(() => {
          const created = Project.created(createdSigned(ctx));

          const applied = fixture.project.apply(
            kept(signedMove(ctx, { _: "grant", signer: N.D, target: 300, kind: "window" })),
          );

          return [Result.isSuccess(created), Result.isSuccess(applied)];
        }),
      );

      expect(spans.length, "Project.created and apply make no span").toBe(0);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);

/** The attributes a submit's span must hold for a value and the answer it must get. */
const submitAttributes = (
  signed: Signed.Signed,
  answer: Expected,
): Record<string, string | number> => {
  const read = Change.read(signed.body);
  const change = Result.isSuccess(read)
    ? { "kalfa.identity.change": read.success._tag, "kalfa.identity.project": read.success.project }
    : {};
  // A change that is kept carries the time it was kept at: 0, on the test clock.
  const end =
    answer._ === "refused"
      ? { "kalfa.identity.answer": "refused", "kalfa.identity.reason": answer.reason }
      : answer._ === "kept"
        ? {
            "kalfa.identity.answer": "kept",
            "kalfa.identity.revision": answer.revision,
            "kalfa.identity.keptAt": 0,
          }
        : { "kalfa.identity.answer": answer._, "kalfa.identity.revision": answer.revision };

  return { ...change, "kalfa.identity.key": signed.key, ...end };
};

const attributesOf = (span: Tracer.Span | undefined): Record<string, unknown> =>
  Object.fromEntries(span?.attributes ?? new Map<string, unknown>());

/** The tag of the error a span ended with, or how else it ended. */
const endedWith = (span: Tracer.Span | undefined): string => {
  const status = span?.status;

  if (!Predicate.hasProperty(status, "exit") || !Exit.isExit(status.exit)) {
    return "not ended";
  }

  const exit = status.exit;

  return Exit.isSuccess(exit)
    ? "success"
    : Exit.findErrorOption(exit).pipe(
        Option.map((error) =>
          Predicate.hasProperty(error, "_tag") ? String(error._tag) : "untagged",
        ),
        Option.getOrElse(() => "no error"),
      );
};

// S5. Plant: name the submit span `identity.apply`; leave out `kalfa.identity.answer`; one span for the whole stream.
it.effect.prop(
  "S5 spans: submit, view and each catch-up of a changes stream make one span each, identity.submit, identity.view and identity.changes, with their attributes, and a refused submit's span ends with the ChangeRefused",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { ctx, items } = submittedFor(scene);
      let book = emptyBook;
      const answers: Array<Expected> = [];

      const program = Effect.gen(function* () {
        const log = yield* MemoryLog.make;
        const a = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
        const b = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

        // The history, then (r1): the created again.
        for (const item of [...items, ...items.slice(0, 1)]) {
          const [answer, next] = bookStep(book, item);
          answers.push(answer);
          book = next;
          yield* Effect.exit(a.submit(item.signed));
        }

        yield* a.view;

        // A stream that sees the project now, then one change another service lands: two catch-ups.
        const head = book.head;
        const seen: Array<number> = [];
        const reading = yield* a.changes.pipe(
          Stream.takeUntil((project) => project.revision > head),
          Stream.runForEach((project) =>
            Effect.sync(() => {
              seen.push(project.revision);
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );

        const [grant] = validGrants(
          book.model ?? expect.fail("a history keeps its created"),
          1,
          scene.picks[0] ?? 0,
        );
        const other = signedMove(ctx, grant ?? expect.fail("one grant"));

        yield* b.submit(other);
        yield* Fiber.join(reading);

        return seen;
      });

      const { exit, spans } = yield* watched(program);

      expect(
        Exit.isSuccess(exit) && exit.value,
        "the stream saw the project now and the change",
      ).toEqual([book.head, book.head + 1]);

      const submits = spans.filter((span) => span.name === "identity.submit");
      const views = spans.filter((span) => span.name === "identity.view");
      const streams = spans.filter((span) => span.name === "identity.changes");

      expect(submits.length, "one submit span per submit, and the other service's").toBe(
        answers.length + 1,
      );

      for (const [index, answer] of answers.entries()) {
        const item = index < items.length ? items[index] : items[0];

        expect(attributesOf(submits[index]), `submit ${index}: its attributes`).toEqual(
          submitAttributes(item?.signed ?? expect.fail("an item"), answer),
        );
        expect(endedWith(submits[index]), `submit ${index}: how its span ended`).toBe(
          answer._ === "refused" ? "ChangeRefused" : "success",
        );
      }

      expect(views.map(attributesOf), "one view span, with the project and its revision").toEqual([
        { "kalfa.identity.project": ctx.project, "kalfa.identity.revision": book.head },
      ]);
      expect(streams.map(attributesOf), "one span per catch-up of the stream, each ended").toEqual([
        { "kalfa.identity.project": ctx.project, "kalfa.identity.revision": book.head },
        { "kalfa.identity.project": ctx.project, "kalfa.identity.revision": book.head + 1 },
      ]);
      expect(streams.map(endedWith), "each catch-up's span ends").toEqual(["success", "success"]);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// T4. Plant: name the span `identity.sign-in`; open a span in `check`; leave out the key attribute.
it.effect.prop(
  "T4 span: prove makes one span, identity.prove, with the project and the signer's key as its only attributes, the signer's span is its child, and check and sender make none",
  { scene: sceneTexture, challenge: challenges },
  ({ scene, challenge }) =>
    Effect.gen(function* () {
      const fixture = finalFixture(scene);
      const { ctx } = fixture;
      const pair = ctx.world(N.W);
      const signer: Signed.Signer<never, never> = {
        key: pair.key,
        sign: (bytes) => pair.sign(bytes).pipe(Effect.withSpan("signer.sign")),
      };

      const { exit, spans } = yield* watched(SignIn.prove(ctx.project, challenge, signer));
      const span = spans.find((each) => each.name === "identity.prove");

      expect(Exit.isSuccess(exit), "it proves").toBe(true);
      expect(
        spans.map((each) => each.name).toSorted(),
        "its span and the signer's, and no other",
      ).toEqual(["identity.prove", "signer.sign"]);
      expect(attributesOf(span), "the project and the key, and no other").toEqual({
        "kalfa.identity.project": ctx.project,
        "kalfa.identity.key": pair.key,
      });
      expect(
        spans
          .find((each) => each.name === "signer.sign")
          ?.parent.pipe(Option.map((parent) => parent.spanId)),
        "the signer's span is the child of ours",
      ).toEqual(Option.map(Option.fromNullishOr(span), (found) => found.spanId));

      // Checking and reading a sender are plain calls: no span.
      const proof = Exit.isSuccess(exit) ? exit.value : expect.fail("a proof");
      const { spans: none } = yield* watched(
        Effect.sync(() => [
          SignIn.check(fixture.project, proof, challenge),
          SignIn.check(
            fixture.project,
            validProof(ctx.world(N.Z), ctx.project, challenge),
            challenge,
          ),
          SignIn.check(
            fixture.project,
            validProof(ctx.world(N.D), ctx.project, challenge),
            challenge,
          ),
          fixture.project.sender(pair.key),
        ]),
      );

      expect(none.length, "check and sender make no span").toBe(0);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** A signer whose sign makes a span of its own, as Secrets' sign does. */
const spanned = (pair: Signed.Signer<never, never>, name: string): Signed.Signer<never, never> => ({
  key: pair.key,
  sign: (bytes) => pair.sign(bytes).pipe(Effect.withSpan(name)),
});

/** The span id of a span's parent, if it has one. */
const parentOf = (span: Tracer.Span | undefined) =>
  span?.parent.pipe(Option.map((parent) => parent.spanId));

// T5. Plant: name the span `identity.accepted`; leave out `kalfa.identity.keptAt`; leave out `kalfa.identity.invite` on the submit span.
it.effect.prop(
  "T5 spans: accept makes one span, identity.accept, with the project, the accepting key and the invite as its only attributes, the parent of the invite signer's span and of identity.sign; a kept submit's span carries the time it was kept at, and one whose change names an invite carries the invite",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.gen(function* () {
      const fx = withSameInvite(inviteFixture(scene, time.t0));
      const { ctx } = fx;

      for (const { note, move } of validAccepts(fx)) {
        if (move._ !== "accept") {
          return expect.fail("an accept");
        }

        const device = ctx.world(move.device);
        const inviteKey = ctx.world(move.invite);
        const answer = {
          project: ctx.project,
          kind: move.kind,
          ...(move.sheet === undefined ? {} : { sheet: ctx.world(move.sheet).key }),
        };
        const { exit, spans } = yield* watched(
          Signed.accept(answer, spanned(device, "device.sign"), spanned(inviteKey, "invite.sign")),
        );
        const ours = spans.find((span) => span.name === "identity.accept");
        const sign = spans.find((span) => span.name === "identity.sign");

        expect(Exit.isSuccess(exit), `${note}: it accepts`).toBe(true);
        expect(
          spans.map((span) => span.name).toSorted(),
          `${note}: these four spans and no other`,
        ).toEqual(["device.sign", "identity.accept", "identity.sign", "invite.sign"]);
        expect(
          attributesOf(ours),
          `${note}: the project, the accepting key and the invite`,
        ).toEqual({
          "kalfa.identity.project": ctx.project,
          "kalfa.identity.key": device.key,
          "kalfa.identity.invite": inviteKey.key,
        });
        expect(
          parentOf(spans.find((span) => span.name === "invite.sign")),
          `${note}: the invite signer's span is ours'`,
        ).toEqual(Option.fromNullishOr(ours?.spanId));
        expect(parentOf(sign), `${note}: identity.sign is ours'`).toEqual(
          Option.fromNullishOr(ours?.spanId),
        );
        expect(
          parentOf(spans.find((span) => span.name === "device.sign")),
          `${note}: the device's span is identity.sign's`,
        ).toEqual(Option.fromNullishOr(sign?.spanId));
      }

      // Every value of the fixture through a service at a drawn time: a kept one carries the time, and one that names an invite carries it.
      yield* TestClock.setTime(time.t0);

      const { spans } = yield* watched(
        Effect.gen(function* () {
          const log = yield* MemoryLog.make;
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

          for (const signed of fx.signed) {
            yield* membership.submit(signed);
          }
        }),
      );
      const submits = spans.filter((span) => span.name === "identity.submit");

      expect(submits.length, "one span per value").toBe(fx.signed.length);

      for (const [index, span] of submits.entries()) {
        const signed = fx.signed[index] ?? expect.fail("a value");
        const read = Change.read(signed.body);
        const change = Result.isSuccess(read) ? read.success : expect.fail("a change");
        const named = "invite" in change && change.invite !== undefined ? change.invite : undefined;

        expect(span.attributes.get("kalfa.identity.answer"), `${index} ${change._tag}: kept`).toBe(
          "kept",
        );
        expect(
          span.attributes.get("kalfa.identity.keptAt"),
          `${index} ${change._tag}: the time`,
        ).toBe(time.t0);
        expect(
          span.attributes.get("kalfa.identity.invite"),
          `${index} ${change._tag}: the invite it names`,
        ).toBe(named);
      }

      expect(
        submits.filter((span) => span.attributes.has("kalfa.identity.invite")).length,
        "the invites, the accepts and the grants of an invite name it",
      ).toBeGreaterThanOrEqual(6);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);
