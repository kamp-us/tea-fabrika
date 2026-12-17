// The comment write laws, W1 to W7, run through `CodeHostTest.test-support.ts`'s `comments`. A runner gives a `CommentSubject`: how to make a host that holds
// some change requests and issues, how to read its comments back, and how the next comment writes fail. Each law draws a scene, makes the world it
// describes, puts it in a new host for each case and asks the comment writer.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Result, Schema } from "effect";

import { failureWord, forms, SEED, shown, traced } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import type { SuiteOptions } from "./CodeHostTest.test-support.ts";
import {
  COMMENT_REACHED,
  type CommentSeed,
  type CommentWorld,
  commentScene,
  commentWorld,
  type HeldComment,
  plainComment,
  reachedComments,
  targetKey,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import type * as Errors from "./Errors.ts";
import type { Trouble } from "./HostCommit.test-support.ts";
import { MOVES, tampered } from "./Moves.test-support.ts";
import * as Write from "./Write.ts";

// ---------------------------------------------------------------------------------------------------------
// Comments: W1 to W7
// ---------------------------------------------------------------------------------------------------------

/** A kind of code host adapter, as the comment laws reach it: how to seed a host, read its comments back as a test does, and make its comments fail. */
export interface CommentSubject<R> {
  /** A new host holding these change requests and issues, and no comment: one for each case of each run. */
  readonly host: (seed: CommentSeed) => Layer.Layer<CodeHost.CommentWriter | R>;
  /** Every comment the host holds, in the order posted, read as a test reads the host, never through product code. */
  readonly comments: Effect.Effect<ReadonlyArray<HeldComment>, never, R>;
  /** The next comment writes fail with this trouble, or answer again with none. */
  readonly trouble: (trouble: Option.Option<Trouble>) => Effect.Effect<void, never, R>;
}

/** The ids of the comment laws every suite holds. */
export const COMMENT_LAWS: ReadonlyArray<string> = ["W1", "W2", "W3", "W4", "W5", "W6", "W7"];

const commentOn = (on: Comment.Target, text: Comment.Text) =>
  Effect.result(
    CodeHost.CommentWriter.use((writer) => writer.write(Write.Write.comment(on, text))),
  );

type CommentAnswer = Result.Result<Comment.Posted, Errors.HostUnreadable | Errors.WriteError>;

/** What a comment gave, as a law compares it: the word for a comment, or its failure's tag and a refusal's reason. */
const said = (answer: CommentAnswer): string =>
  Result.isSuccess(answer) ? "a comment" : failureWord(answer.failure);

export const commentSuite = <R>(
  name: string,
  subject: CommentSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  /** Each case runs on a new host of the world's seed. */
  const onHost = <A, E>(
    world: CommentWorld,
    effect: Effect.Effect<A, E, CodeHost.CommentWriter | R>,
  ) => effect.pipe(Effect.provide(subject.host(world.seed)));

  /** The held comments as plain data, with no id: what a law can know of a comment whose answer it never saw. */
  const asked = (held: ReadonlyArray<HeldComment>) =>
    held.map((each) => ({ on: targetKey(each.on), text: each.text }));

  describe(`${name}: the comment laws of a code host adapter`, () => {
    // Plant: trim the text in `/github`'s payload (t4); post on Y's target (c); give every comment id 1.
    it.effect.prop(
      "W1 a comment: each text on each target of (a), (b) and (c) answers a posted comment, the host then holds one more comment, on that target only, with the very text, and no two comments share an id",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const asks = world.held.flatMap((target) =>
            world.texts.map((each) => ({
              label: `${target.label}, ${each.label}`,
              on: target.on,
              text: each.text,
            })),
          );

          const seen = yield* onHost(
            world,
            Effect.gen(function* () {
              const steps = [];

              for (const ask of asks) {
                const answer = yield* commentOn(ask.on, ask.text);
                steps.push({ ask, answer, held: yield* subject.comments });
              }

              return steps;
            }),
          );

          const expected: Array<ReturnType<typeof plainComment>> = [];

          for (const { ask, answer, held } of seen) {
            expect(said(answer), `${ask.label}: a comment`).toBe("a comment");

            if (Result.isSuccess(answer)) {
              expected.push({ id: answer.success.id, on: targetKey(ask.on), text: ask.text });
            }

            expect(
              held.map(plainComment),
              `${ask.label}: one more comment, on that target only, with the very text`,
            ).toEqual(expected);
          }

          const ids = expected.map((each) => each.id);
          expect(new Set(ids).size, "no two comments share an id").toBe(ids.length);

          yield* done("W1");
        }),
      run,
    );

    // Plant: `/memory` keeps one comment per target and text.
    it.effect.prop(
      "W2 twice: the same text on the same target twice posts two comments with two ids, and a comment is never deduplicated",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [first] = world.texts;

          if (first === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          const { on } = world.targets.b;

          const seen = yield* onHost(
            world,
            Effect.gen(function* () {
              const one = yield* commentOn(on, first.text);
              const two = yield* commentOn(on, first.text);

              return { one, two, held: yield* subject.comments };
            }),
          );

          expect([said(seen.one), said(seen.two)], "(b) twice: two comments").toEqual([
            "a comment",
            "a comment",
          ]);
          expect(
            Result.isSuccess(seen.one) &&
              Result.isSuccess(seen.two) &&
              seen.one.success.id !== seen.two.success.id,
            "with two ids",
          ).toBe(true);
          expect(seen.held.map(plainComment), "the host holds both").toEqual(
            [seen.one, seen.two].flatMap((each) =>
              Result.isSuccess(each)
                ? [{ id: each.success.id, on: targetKey(on), text: first.text }]
                : [],
            ),
          );

          yield* done("W2");
        }),
      run,
    );

    // Plant: `/github` skips the check ((w) red); `/memory` looks a number up in every repository ((m) red); `Unclear` hides the rule's failure
    // ((y) red); `/memory` gives `missing` for every target it does not hold ((w) red); `/github` drops the read after the pulls route's 404.
    it.effect.prop(
      "W3 a target that is not there: a target not held as its kind in its repository fails HostRefused, kind for one held as the other kind and missing for one not held, and posts nothing anywhere, under no trouble and under an unclear one that applies",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          for (const trouble of [
            Option.none<Trouble>(),
            Option.some<Trouble>({ _tag: "Unclear", applies: true }),
          ]) {
            const seen = yield* onHost(
              world,
              Effect.gen(function* () {
                yield* subject.trouble(trouble);
                const answers = [];

                for (const target of world.unheld) {
                  answers.push({ target, answer: yield* commentOn(target.on, world.line) });
                }

                return { answers, held: yield* subject.comments };
              }),
            );

            const under = Option.isSome(trouble) ? "under an unclear trouble" : "under no trouble";

            for (const { target, answer } of seen.answers) {
              expect(said(answer), `${target.label}, ${under}: refused`).toBe(
                `HostRefused ${target.refused}`,
              );
            }

            expect(asked(seen.held), `${under}: nothing posted anywhere`).toEqual([]);
          }

          yield* done("W3");
        }),
      run,
    );

    // Plant: `/memory` posts before it checks the trouble, or maps `HostUnreadable` to `HostRefused`; `/github` refuses a 403 as `login`.
    it.effect.prop(
      "W4 host failures: HostUnavailable, HostRefused and HostUnreadable set on comment writes fail a comment on (a) and (b) with that error, a refusal with its reason, and post nothing, and after none the same comment posts",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [text] = world.texts;

          if (text === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          for (const target of [...world.targets.a, world.targets.b]) {
            for (const trouble of world.troubles) {
              const label = `${target.label}, ${trouble._tag}`;

              const seen = yield* onHost(
                world,
                Effect.gen(function* () {
                  yield* subject.trouble(Option.some(trouble));
                  const failing = yield* commentOn(target.on, text.text);
                  const between = yield* subject.comments;
                  yield* subject.trouble(Option.none());
                  const again = yield* commentOn(target.on, text.text);

                  return { failing, between, again, held: yield* subject.comments };
                }),
              );

              expect(said(seen.failing), `${label}: fails with it`).toBe(
                said(Result.fail(trouble)),
              );
              expect(asked(seen.between), `${label}: nothing posted`).toEqual([]);
              expect(said(seen.again), `${label}: after none, the same comment posts`).toBe(
                "a comment",
              );
              expect(asked(seen.held), `${label}: and the host holds it`).toEqual([
                { on: targetKey(target.on), text: text.text },
              ]);
            }
          }

          yield* done("W4");
        }),
      run,
    );

    // Plant: map `Unclear` to `HostUnavailable`; keep the comment on (z).
    it.effect.prop(
      "W5 unclear: a comment on (a) and (b) under an unclear trouble fails WriteMayHaveApplied, and read back, the host holds the comment exactly when it applied",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [text] = world.texts;

          if (text === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          for (const target of [...world.targets.a, world.targets.b]) {
            for (const applies of world.unclear) {
              const label = `${target.label}, applies ${applies}`;

              const seen = yield* onHost(
                world,
                Effect.gen(function* () {
                  yield* subject.trouble(Option.some({ _tag: "Unclear", applies }));
                  const answer = yield* commentOn(target.on, text.text);

                  return { answer, held: yield* subject.comments };
                }),
              );

              expect(said(seen.answer), `${label}: may have applied`).toBe("WriteMayHaveApplied");
              expect(asked(seen.held), `${label}: held exactly when it applied`).toEqual(
                applies ? [{ on: targetKey(target.on), text: text.text }] : [],
              );
            }
          }

          yield* done("W5");
        }),
      run,
    );

    // Plant: annotate the text; annotate the comment id before the answer, so a failure carries one; add any extra harmless attribute to
    // `Write.comment`'s attributes.
    it.effect.prop(
      "W6 the span: each comment ends one span codehost.comment with its repository, the target's kind and number, the text's length, and the comment's id and link only on success, and no span, attribute or event holds the text",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [text] = world.texts;

          if (text === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          const cases = [
            ...world.held.flatMap((target) =>
              world.texts.map((each) => ({
                label: `${target.label}, ${each.label}`,
                on: target.on,
                text: each.text,
                trouble: Option.none<Trouble>(),
              })),
            ),
            ...world.unheld.map((target) => ({
              ...target,
              text: text.text,
              trouble: Option.none<Trouble>(),
            })),
            ...[...world.targets.a, world.targets.b].flatMap((target) =>
              [
                ...world.troubles,
                ...world.unclear.map((applies) => ({ _tag: "Unclear" as const, applies })),
              ].map((trouble) => ({
                label: `${target.label}, ${trouble._tag}`,
                on: target.on,
                text: text.text,
                trouble: Option.some<Trouble>(trouble),
              })),
            ),
          ];

          for (const { label, on, text: asked, trouble } of cases) {
            const { answer, spans } = yield* onHost(
              world,
              Effect.andThen(subject.trouble(trouble), traced(commentOn(on, asked))),
            );

            const named = spans.filter((span) => span.name === "codehost.comment");

            expect(named.length, `${label}: one span codehost.comment`).toBe(1);
            expect(named[0]?.status._tag, `${label}: the span ended`).toBe("Ended");

            const attributes = Object.fromEntries(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );
            const issue = on._tag === "OnIssue";
            const comment = Result.getOrUndefined(answer);

            expect(attributes["kalfa.codehost.repository"], `${label}: the repository`).toBe(
              on.id.repository,
            );
            expect(attributes["kalfa.codehost.target"], `${label}: the target's kind`).toBe(
              issue ? "issue" : "change_request",
            );
            expect(attributes["kalfa.codehost.issue.id"], `${label}: the issue's number`).toBe(
              issue ? String(on.id.number) : undefined,
            );
            expect(attributes["vcs.change.id"], `${label}: the change request's number`).toBe(
              issue ? undefined : String(on.id.number),
            );
            expect(
              attributes["kalfa.codehost.comment.length"],
              `${label}: the length in code points`,
            ).toBe(String([...asked].length));
            expect(
              attributes["kalfa.codehost.comment.id"],
              `${label}: the comment's id, only on success`,
            ).toBe(comment === undefined ? undefined : String(comment.id));
            expect(
              attributes["kalfa.codehost.comment.link"],
              `${label}: the comment's link, only on success`,
            ).toBe(comment?.link);

            // The span holds these attributes and no other, so nothing else can ride on it in any form.
            expect(
              Object.keys(attributes).toSorted(),
              `${label}: exactly the attributes the rule names`,
            ).toEqual(
              [
                "kalfa.codehost.repository",
                "kalfa.codehost.target",
                issue ? "kalfa.codehost.issue.id" : "vcs.change.id",
                "kalfa.codehost.comment.length",
                ...(comment === undefined
                  ? []
                  : ["kalfa.codehost.comment.id", "kalfa.codehost.comment.link"]),
              ].toSorted(),
            );

            for (const span of spans) {
              for (const shownText of shown(span)) {
                expect(
                  forms(world.mark).filter((needle) => shownText.includes(needle)),
                  `${label}: no text in a span: ${span.name}`,
                ).toEqual([]);
              }
            }
          }

          yield* done("W6");
        }),
      run,
    );

    // Plant: hand out `{ ...writerOf("comment", ...) }` in the adapter (every move red); hand out a frozen stand-in that answers a made-up
    // Comment and posts nothing (the freeze checks green, "the host holds it, and only it" red).
    it.effect.prop(
      "W7 the comment writer is frozen: on a new host of the world, each move a program could make on the host's comment writer is refused and leaves every key, its value and its prototype as they were, and a comment on each held target after it posts, and the host then holds that one comment with the answer's id, on that target, with the line",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          // A forger's writer answers as a host would, and posts nothing.
          const forged = {
            write: () =>
              Effect.succeed(
                new Comment.Posted({
                  id: Schema.decodeSync(Comment.CommentId)(drawn.id),
                  link: Schema.decodeSync(Comment.Link)(
                    `https://host.invalid/${world.here}/issues/1#c-${drawn.id}`,
                  ),
                }),
              ),
          };

          // Every held target meets every move, each on a new host, so no class of target is left out of a move.
          for (const move of MOVES) {
            for (const target of world.held) {
              yield* onHost(
                world,
                Effect.gen(function* () {
                  const writer = yield* CodeHost.CommentWriter;
                  const label = `(o9) ${target.label}, ${move.label}`;

                  yield* tampered(
                    `(o9) ${name} comment writer, ${target.label}`,
                    writer,
                    forged,
                    move,
                    Effect.gen(function* () {
                      const answer = yield* commentOn(target.on, world.line);
                      const held = yield* subject.comments;

                      expect(said(answer), `${label}: a comment`).toBe("a comment");
                      expect(
                        held.map(plainComment),
                        `${label}: the host holds it, and only it`,
                      ).toEqual(
                        Result.isSuccess(answer)
                          ? [{ id: answer.success.id, on: targetKey(target.on), text: world.line }]
                          : [],
                      );
                    }),
                  );
                }),
              );
            }
          }

          yield* done("W7");
        }),
      run,
    );
  });
};
