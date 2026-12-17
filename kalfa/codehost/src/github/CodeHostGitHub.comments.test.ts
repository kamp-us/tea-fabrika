// J4 and J1 to J3: comments on GitHub. J4 runs the shared comment laws W1 to W7 of `/test` on the layer over a fake GitHub; J1 to J3
// read what a comment sends, how each failure at each step of it ends, and the cause every error holds. They run in memory on every
// pull request, on `@kalfa/github/test`'s fake, so the client's real decoding runs. H1 to H8 and K4 are in `CodeHostGitHub.test.ts`, F2
// and F6 in `CodeHostGitHub.forgers.test.ts`.
import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Cause, DateTime, Effect, Exit, Layer, Predicate, Redacted, Result, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { changeId, forms, path, SEED, shown, traced, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import {
  COMMENT_REACHED,
  commentScene,
  commentWorld,
  onChangeRequest,
  onIssue,
  reachedComments,
} from "../Comment.test-support.ts";
import * as Errors from "../Errors.ts";
import * as Read from "../Read.ts";
import {
  CLIENT_ERROR_CLASSES,
  clientErrors,
  failingWithError,
  ManyPulls,
  OneIssue,
  OnePull,
  PostAComment,
  raw,
  unreadable,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import {
  anyTarget,
  badPosts,
  checkRoute,
  commentOn,
  commentOver,
  fallbacks,
  linkOf,
  said,
  STEP_FAILURE_CLASSES,
  stepFailures,
  steppedOver,
  wrongChecks,
} from "./CommentSteps.test-support.ts";
import { commentSubject } from "./CommentSubject.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const everything = new ChangeRequest.Filter({});

const ask = <A>(read: Read.Read<A>) =>
  Effect.result(CodeHost.CodeHost.use((host) => host.get(read)));

/** The layer under test over this `GitHub` service, with a limit far above any list here. */
const over = (github: Layer.Layer<GitHub.GitHub>, most = 1000) =>
  CodeHostGitHub.layer(withMost(most)).pipe(Layer.provide(github));

// J4. Plant: leave the suite call out (the tally below red).
CodeHostTest.comments("github comments", commentSubject, { runs: 100, timeout: 60_000 });

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("J4 scenario: the comment suite ran every law it holds to its end on GitHub", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(
    CodeHostTest.lawsRun("github comments"),
    "every comment law ran to its end on /github",
  ).toEqual(CodeHostTest.COMMENT_LAWS);
});

const Body = Schema.Struct({ body: Schema.String });

// J1. Plant: send `body: text.trim()` (t4); check a change request with the issue route; split the path at the last `/`.
it.effect.prop(
  "J1 what a comment sends: one check of the target's kind, then one post whose payload is exactly the text, with the owner and the repository split as the reads split them, and the answer's id and link are the Comment",
  { drawn: commentScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commentWorld(drawn);
      expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

      const n = drawn.base.number;
      // Paths with dots, dashes and nested parts: the client sends all past the first slash as the repository.
      const repositories = [
        world.here,
        path(`${world.here}/n.e-s_t`),
        path(`x.y-z/${drawn.word}.git-x`),
      ];
      const targets = repositories.flatMap((repository) => [
        onChangeRequest(repository, n),
        onIssue(repository, n + 10),
      ]);

      for (const on of targets) {
        for (const { label, text } of world.texts) {
          const place = `${on._tag} ${on.id.repository}, ${label}`;
          const { answer, requests } = yield* commentOver(anyTarget(drawn.id), on, text);
          const slash = on.id.repository.indexOf("/");
          const owner = on.id.repository.slice(0, slash);
          const repo = on.id.repository.slice(slash + 1);
          const number = String(on.id.number);
          const [check, post] = requests;

          expect(
            requests.map((each) => each.route),
            `${place}: one check of the target's kind, then one post`,
          ).toEqual([checkRoute(on), PostAComment.route]);
          expect(check?.params, `${place}: the check's owner, repository and number`).toEqual(
            on._tag === "OnIssue"
              ? { owner, repo, issue_number: number }
              : { owner, repo, pull_number: number },
          );
          expect(post?.params, `${place}: the post's owner, repository and number`).toEqual({
            owner,
            repo,
            issue_number: number,
          });
          expect(post?.body, `${place}: the payload is exactly the text`).toEqual({ body: text });
          expect(Schema.decodeUnknownSync(Body)(post?.body).body, `${place}: byte for byte`).toBe(
            text,
          );
          expect(
            Result.isSuccess(answer)
              ? { id: answer.success.id, link: answer.success.link }
              : answer.failure._tag,
            `${place}: the answer's id and link are the comment`,
          ).toEqual({
            id: drawn.id,
            link: linkOf({ owner, repo, issue_number: number }, drawn.id),
          });
        }
      }
    }),
  RUNS,
);

// J2. Plant: keep the message-text check on a post's or a check's `ClientError` (the 403 with the primary limit's text and no header gives
// `HostUnavailable`); map a post's `ServerError` to `HostUnavailable`; map a post's `Undecodable` answer to `HostUnreadable`; drop the number check (g);
// map a read's 404 to `denied` ((e3) 404 red); map a write's 404 to `missing` (the post red); swap `moved` and `kind` ((g) red); give `kind`
// for any 2xx after the pulls route's 404 ((v3) red); drop the 401 line of the reason ((e10) red).
it.effect.prop(
  "J2 each failure at each step: every client failure at the check and at the post gives the error and the refusal's reason of the plan's table, a failure at the check posts nothing, a 404 at a change request's check reads the issues route and gives kind for an issue there and missing for anything else but a failure, and an answer at the check that is not about the target is HostRefused moved or kind and posts nothing",
  { drawn: commentScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commentWorld(drawn);
      const failures = stepFailures(drawn.word, DateTime.makeUnsafe(drawn.base.account * 1000));
      expect(failures.length, "the generator reaches every class").toBe(STEP_FAILURE_CLASSES);

      const n = drawn.base.number;
      const targets = [onChangeRequest(world.here, n), onIssue(world.here, n + 10)];
      const text = world.line;

      for (const on of targets) {
        for (const failure of failures) {
          for (const step of ["check", "post"] as const) {
            const route = step === "check" ? checkRoute(on) : PostAComment.route;
            const failingLayer = failure.answers(route, step === "check" ? 200 : 201);
            const { answer, requests } = yield* commentOver(
              steppedOver(route, failingLayer, anyTarget(drawn.id)),
              on,
              text,
            );
            const place = `${on._tag}, ${failure.label} at the ${step}`;
            // The plain fake holds every number as an issue on the issues route, so a change request's 404 there is the other kind.
            const fallsBack =
              on._tag === "OnChangeRequest" &&
              step === "check" &&
              failure.label === "(e3) ClientError 404";

            expect(said(answer), `${place}: the table's error`).toBe(
              fallsBack ? "HostRefused kind" : failure[step],
            );
            expect(
              requests.map((each) => each.route),
              `${place}: ${step === "check" ? "no post" : "the one post"}`,
            ).toEqual(
              fallsBack
                ? [OnePull.route, OneIssue.route]
                : step === "check"
                  ? [checkRoute(on)]
                  : [checkRoute(on), PostAComment.route],
            );
          }
        }

        for (const [label, body] of badPosts(drawn.id)) {
          const { answer, requests } = yield* commentOver(
            steppedOver(
              PostAComment.route,
              GitHubTest.layer([raw(PostAComment.route, 201, JSON.stringify(body))]),
              anyTarget(drawn.id),
            ),
            on,
            text,
          );

          expect(said(answer), `${on._tag}, ${label}: may have posted`).toBe("WriteMayHaveApplied");
          expect(requests.length, `${on._tag}, ${label}: one check and one post`).toBe(2);
        }
      }

      for (const { label, kind, answer: wrong, refused } of wrongChecks(n + 10)) {
        const on =
          kind === "issue" ? onIssue(world.here, n + 10) : onChangeRequest(world.here, n + 10);
        const { answer, requests } = yield* commentOver(
          steppedOver(wrong.route, GitHubTest.layer([wrong]), anyTarget(drawn.id)),
          on,
          text,
        );

        expect(said(answer), `${label}: refused`).toBe(refused);
        expect(
          requests.map((each) => each.route),
          `${label}: no post`,
        ).toEqual([checkRoute(on)]);
      }

      for (const { label, answer: fallback, gives } of fallbacks(n + 10)) {
        const on = onChangeRequest(world.here, n + 10);
        const { answer, requests } = yield* commentOver(
          steppedOver(
            OnePull.route,
            GitHubTest.layer([raw(OnePull.route, 404, JSON.stringify({ message: "Not Found" }))]),
            steppedOver(OneIssue.route, GitHubTest.layer([fallback]), anyTarget(drawn.id)),
          ),
          on,
          text,
        );

        expect(said(answer), `${label}: after the pulls route's 404`).toBe(gives);
        expect(
          requests.map((each) => each.route),
          `${label}: the pulls route, then the issues route, and no post`,
        ).toEqual([OnePull.route, OneIssue.route]);
      }
    }),
  RUNS,
);

/** Every failure a read or a comment over the layer may give. */
type Failed = Result.Result<unknown, Errors.ReadError | Errors.WriteError>;

const CoreError = Schema.Union([
  Errors.HostUnavailable,
  Errors.HostRefused,
  Errors.HostUnreadable,
  Errors.WriteMayHaveApplied,
]);

/** Every text a run shows: each span's name, attributes and events, and the render of each failed span's cause. */
const rendered = (spans: ReadonlyArray<Parameters<typeof shown>[0]>): ReadonlyArray<string> =>
  spans.flatMap((span) => [
    ...shown(span),
    ...(span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
      ? [Cause.pretty(span.status.exit.cause)]
      : []),
  ]);

// J3. Plant: drop the cause in `readError`; hold the cause as `Schema.Defect()`.
it.effect.prop(
  "J3 the hidden cause: every error the layer makes from a client failure, on a read and on a comment, holds that very failure as its hidden cause, writes it as <redacted> in JSON, and no span, render or failure shows GitHub's text; a decode failure holds its SchemaError",
  { drawn: commentScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commentWorld(drawn);
      const mark = world.mark;
      const errors = clientErrors(mark, DateTime.makeUnsafe(drawn.base.account * 1000));
      expect(errors.length, "the generator reaches every class").toBe(CLIENT_ERROR_CLASSES);
      const n = drawn.base.number;
      const id = changeId(world.here, n);
      const text = world.line;

      for (const each of errors) {
        const asks = [
          ...(each.none
            ? []
            : [
                {
                  label: "a one read",
                  route: OnePull.route,
                  run: (github: Layer.Layer<GitHub.GitHub>): Effect.Effect<Failed> =>
                    ask(Read.Read.changeRequest(id)).pipe(Effect.provide(over(github))),
                },
              ]),
          {
            label: "a list read",
            route: ManyPulls.route,
            run: (github: Layer.Layer<GitHub.GitHub>): Effect.Effect<Failed> =>
              ask(Read.Read.changeRequests(world.here, everything)).pipe(
                Effect.provide(over(github)),
              ),
          },
          ...[
            {
              label: "a comment's check of a change request",
              on: onChangeRequest(world.here, n),
              route: OnePull.route,
            },
            {
              label: "a comment's check of an issue",
              on: onIssue(world.here, n + 10),
              route: OneIssue.route,
            },
            {
              label: "a comment's post",
              on: onIssue(world.here, n + 10),
              route: PostAComment.route,
            },
          ].map(({ label, on, route }) => ({
            label,
            route,
            run: (github: Layer.Layer<GitHub.GitHub>): Effect.Effect<Failed> =>
              commentOn(on, text).pipe(
                Effect.provide(over(steppedOver(route, github, anyTarget(drawn.id)))),
              ),
          })),
        ];

        for (const { label, route, run } of asks) {
          const thrown = each.error(route);
          const place = `${each.label}, ${label}`;
          const { answer, spans } = yield* traced(run(failingWithError(thrown)));

          expect(Result.isFailure(answer), `${place}: fails`).toBe(true);

          if (Result.isSuccess(answer)) {
            continue;
          }

          const failure = answer.failure;
          const cause = Predicate.isTagged(failure, "TooMany") ? undefined : failure.cause;

          expect(
            cause !== undefined && Redacted.isRedacted(cause),
            `${place}: a hidden cause`,
          ).toBe(true);
          expect(
            cause === undefined ? undefined : Redacted.value(cause),
            `${place}: the very client failure`,
          ).toBe(thrown);
          expect(
            Predicate.isTagged(failure, "TooMany")
              ? undefined
              : Schema.encodeSync(Schema.toCodecJson(CoreError))(failure),
            `${place}: JSON writes <redacted>`,
          ).toEqual({
            _tag: failure._tag,
            ...(Predicate.isTagged(failure, "HostRefused") ? { reason: failure.reason } : {}),
            cause: "<redacted>",
          });

          const texts = [String(failure), Cause.pretty(Cause.fail(failure)), ...rendered(spans)];

          expect(
            texts.filter((each) => forms(mark).some((needle) => each.includes(needle))),
            `${place}: no span, render or failure shows GitHub's text`,
          ).toEqual([]);
        }
      }

      // A decode failure under the error: the core's words refuse an answer, and the error holds why.
      const [refusedBranch] = unreadable(world.world, n, "number").filter((each) =>
        each.label.startsWith("a source branch"),
      );
      const decoded: ReadonlyArray<Failed> = [
        yield* ask(Read.Read.changeRequest(id)).pipe(
          Effect.provide(
            over(GitHubTest.layer([raw(OnePull.route, 200, JSON.stringify(refusedBranch?.json))])),
          ),
        ),
        yield* commentOn(onIssue(world.here, n + 10), text).pipe(
          Effect.provide(
            over(
              steppedOver(
                PostAComment.route,
                GitHubTest.layer([
                  raw(PostAComment.route, 201, JSON.stringify({ id: 0, html_url: "https://x/y" })),
                ]),
                anyTarget(drawn.id),
              ),
            ),
          ),
        ),
      ];

      expect(decoded.map(said), "an answer the core's words refuse").toEqual([
        "HostUnreadable",
        "WriteMayHaveApplied",
      ]);

      for (const answer of decoded) {
        const cause =
          Result.isFailure(answer) && !Predicate.isTagged(answer.failure, "TooMany")
            ? answer.failure.cause
            : undefined;

        expect(
          cause !== undefined && Schema.isSchemaError(Redacted.value(cause)),
          "holds its SchemaError",
        ).toBe(true);
      }
    }),
  RUNS,
);
