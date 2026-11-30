import { expect, it } from "@effect/vitest";
// H1 to H8, J1 to J4, F2, F6 and K4: Code hosting on GitHub. H1 runs the shared read laws of `/test` on the layer over a fake GitHub; H2 to
// H8 read GitHub's own JSON, its failures, its pages, its state query and its login through the layer. J4 runs the shared comment
// laws; J1 to J3 read what a comment sends, how each failure at each step of it ends, and the cause every error holds. F2 forges the
// host's services, F6 holds that a writer writes only to its own host, each on `layer` and on `granted`, and K4 holds `/github`'s
// export list. They run in memory on every pull request, on `@kalfa/github/test`'s fake, so the client's real decoding runs.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Cause, DateTime, Effect, Equal, Exit, Layer, Option, Predicate, Redacted, Result, Schema } from "effect";
import * as ChangeRequest from "../ChangeRequest.ts";
import { changeId, failureWord, forms, path, plain, SEED, shown, traced, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.ts";
import {
  COMMENT_REACHED,
  commentScene,
  commentWorld,
  onChangeRequest,
  onIssue,
  reachedComments,
} from "../Comment.test-support.ts";
import type * as Comment from "../Comment.ts";
import * as Errors from "../Errors.ts";
import { COMMIT_REACHED, commitScene, commitWorld, reachedCommits } from "../HostCommit.test-support.ts";
import * as MemoryHost from "../MemoryHost.ts";
import * as Read from "../Read.ts";
import {
  commentHost,
  contextKeys,
  forge,
  labels,
  probe,
  type Recorded,
  recordedMemory,
  seeded,
} from "../Write.test-support.ts";
import * as Write from "../Write.ts";
import {
  type Fresh,
  freshComments,
  freshCommits,
  gitHubApp,
  gitHubCommitApp,
  HOSTS,
  posts,
} from "./Apps.test-support.ts";
import {
  CLIENT_ERROR_CLASSES,
  clientErrors,
  failingWithError,
  OneIssue,
  PostAComment,
  casesOf,
  CLIENT_FAILURE_CLASSES,
  clientFailures,
  failures,
  filterSets,
  filtersOf,
  ManyPulls,
  OnePull,
  pagedPulls,
  pagings,
  raw,
  REACHED_CASES,
  reachedCases,
  reachedFilters,
  recorded,
  sent,
  stateFor,
  subject,
  UNREADABLE_CLASSES,
  unreadable,
  unreadables,
  worlds,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import {
  anyTarget,
  badPosts,
  fallbacks,
  linkOf,
  STEP_FAILURE_CLASSES,
  stepFailures,
  steppedOver,
  wrongChecks,
} from "./CommentSteps.test-support.ts";
import { commentSubject } from "./CommentSubject.test-support.ts";
import { held, seededData, stepOf } from "./GitData.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const everything = new ChangeRequest.Filter({});

const ask = <A>(read: Read.Read<A>) => Effect.result(CodeHost.CodeHost.use((host) => host.get(read)));

/** The layer under test over this `GitHub` service, with a limit far above any list here. */
const over = (github: Layer.Layer<GitHub.GitHub>, most = 1000) =>
  CodeHostGitHub.layer(withMost(most)).pipe(Layer.provide(github));

/** What a read gave, as a law compares it: a tag of an error and a refusal's reason, or the word for an answer. */
const outcome = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(answer) ? failureWord(answer.failure) : "answers";

// H1. Plant: read `draft: true` as `Open` (C1 red, a); use `full_name` for the repository's own source (C1 and C4 red); send
// `state: "open"` for every filter (C2 and C4 red); leave the suite call out (the tally below red).
CodeHostTest.suite("github", subject, { runs: 100, timeout: 60_000 });

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("H1 scenario: the suite ran every law it holds to its end on GitHub", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(CodeHostTest.lawsRun("github"), "every law of the shared suite ran to its end on /github").toEqual(
    CodeHostTest.LAWS,
  );
});

// J4. Plant: leave the suite call out (the tally below red).
CodeHostTest.comments("github comments", commentSubject, { runs: 100, timeout: 60_000 });

// Vitest runs the tests of a file in order, so this one runs after every law the suite calls above made.
it("J4 scenario: the comment suite ran every law it holds to its end on GitHub, and the read suite every one of its own", () => {
  // scenario: the suites' own tally; no generated input says which laws a suite names.
  expect(CodeHostTest.lawsRun("github comments"), "every comment law ran to its end on /github").toEqual(
    CodeHostTest.COMMENT_LAWS,
  );
  expect(CodeHostTest.lawsRun("github"), "and every read law").toEqual(CodeHostTest.LAWS);
});

// H2. Plant: read `merge_commit_sha` as merged; read a closed draft as `Draft`; fail on an absent `draft`; keep `null` for a
// null body; compare `full_name` texts for "same repository".
it.effect.prop(
  "H2 each class from GitHub's JSON: a one read and a list of every class of state, source and body give exactly the change request written by hand for it",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const cases = casesOf(world, world.scene.number);
      expect(reachedCases(cases, world), "the generator reaches every class").toBe(REACHED_CASES);

      const answers = yield* Effect.gen(function* () {
        const ones = [];

        for (const each of cases) {
          const one = yield* ask(Read.Read.changeRequest(each.expected.id)).pipe(
            Effect.provide(over(GitHubTest.layer([GitHubTest.answer(OnePull, () => each.pull)]))),
          );

          ones.push({ each, one });
        }

        const list = yield* ask(Read.Read.changeRequests(world.repository, everything)).pipe(
          Effect.provide(
            over(
              GitHubTest.layer([
                GitHubTest.pages(ManyPulls, [
                  cases.slice(0, 10).map((each) => each.pull),
                  cases.slice(10).map((each) => each.pull),
                ]),
              ]),
            ),
          ),
        );

        return { ones, list };
      });

      for (const { each, one } of answers.ones) {
        expect(outcome(one), `${each.label}: read`).toBe("answers");

        const found = Result.isSuccess(one) ? Option.getOrUndefined(one.success) : undefined;

        expect(found === undefined ? undefined : plain(found), `${each.label}: the change request, whole`).toEqual(
          plain(each.expected),
        );
        expect(found !== undefined && Equal.equals(found, each.expected), `${each.label}: and equal`).toBe(true);
      }

      expect(outcome(answers.list), "the list is read").toBe("answers");
      expect(
        Result.isSuccess(answers.list) ? answers.list.success.map(plain) : undefined,
        "the list holds each one, whole, in order of number",
      ).toEqual(cases.map((each) => plain(each.expected)));
    }),
  RUNS,
);

// H3. Plant: take a null `head.repo` as the asked repository; give `mergedAs` the newest commit when `merge_commit_sha` is null;
// read `merged_at` on an open pull as `Merged`; build the classes with `make` and skip the core Schema's decode.
it.effect.prop(
  "H3 what cannot be read: every answer GitHub cannot fully describe, or one the core's words refuse, fails the one read with HostUnreadable, never a defect and never none",
  { drawn: unreadables },
  ({ drawn }) =>
    Effect.gen(function* () {
      const number = drawn.world.scene.number + drawn.place;
      const answers = unreadable(drawn.world, number, drawn.required);
      expect(answers.length, "the generator reaches every class").toBe(UNREADABLE_CLASSES);

      for (const each of answers) {
        const exit = yield* Effect.exit(
          CodeHost.CodeHost.use((host) =>
            host.get(Read.Read.changeRequest(changeId(drawn.world.repository, number))),
          ).pipe(Effect.provide(over(GitHubTest.layer([raw(OnePull.route, 200, JSON.stringify(each.json))])))),
        );

        expect(
          exit._tag === "Failure" ? exit.cause.reasons.map((reason) => reason._tag) : ["answered"],
          `${each.label}: one failure, no defect`,
        ).toEqual(["Fail"]);
        expect(
          exit._tag === "Failure"
            ? exit.cause.reasons.flatMap((reason) => (reason._tag === "Fail" ? [reason.error._tag] : []))
            : [],
          `${each.label}: HostUnreadable`,
        ).toEqual(["HostUnreadable"]);
      }
    }),
  RUNS,
);

// H4. Plant: drop unreadable items from the stream.
it.effect.prop(
  "H4 a list is never cut by an unreadable item: a list with one unreadable pull among readable ones fails HostUnreadable, never a shorter list, whatever the filter",
  { drawn: unreadables },
  ({ drawn }) =>
    Effect.gen(function* () {
      const readable = casesOf(drawn.world, drawn.world.scene.number).map((each) => each.pull);
      const at = drawn.place % (readable.length + 1);
      const answers = unreadable(drawn.world, drawn.world.scene.number + 500, drawn.required);
      expect(answers.length, "the generator reaches every class").toBe(UNREADABLE_CLASSES);

      for (const each of answers) {
        const pulls = [...readable.slice(0, at), each.json, ...readable.slice(at)];

        for (const filter of [everything, new ChangeRequest.Filter({ states: ["Merged"] })]) {
          const answer = yield* ask(Read.Read.changeRequests(drawn.world.repository, filter)).pipe(
            Effect.provide(over(GitHubTest.layer([raw(ManyPulls.route, 200, JSON.stringify(pulls))]))),
          );

          expect(outcome(answer), `${each.label}, at ${at}: HostUnreadable`).toBe("HostUnreadable");
        }
      }
    }),
  RUNS,
);

// H5. Plant: keep the message-text check `isRateLimit` (the 403 with the primary limit's text and no header gives
// `HostUnavailable`); map 404 on the list to `[]`; map 404 on the one read to `HostRefused`; map
// `RateLimited` to `HostRefused`; map an `Undecodable` answer to `HostUnavailable`; map every `LoginFailed` to `HostRefused` (its
// ServerError and Unavailable classes go red); map a read's 404 to `denied` (the list's 404 red).
it.effect.prop(
  "H5 the errors: each failure of the client, on each kind of read, gives the error and the refusal's reason of the plan's table, and 404 gives none on the one read and HostRefused missing on the list",
  { drawn: failures },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { world } = drawn;
      const each = clientFailures(world.scene.words[1], DateTime.makeUnsafe(drawn.seconds * 1000));
      expect(each.length, "the generator reaches every class").toBe(CLIENT_FAILURE_CLASSES);

      const id = changeId(world.repository, world.scene.number);

      for (const failure of each) {
        const one = yield* ask(Read.Read.changeRequest(id)).pipe(Effect.provide(over(failure.answers(OnePull.route))));
        const list = yield* ask(Read.Read.changeRequests(world.repository, everything)).pipe(
          Effect.provide(over(failure.answers(ManyPulls.route))),
        );

        expect(
          Result.isSuccess(one) ? (Option.isNone(one.success) ? "none" : "a change request") : failureWord(one.failure),
          `${failure.label}: the one read`,
        ).toBe(failure.one);
        expect(outcome(list), `${failure.label}: the list`).toBe(failure.list);
      }
    }),
  RUNS,
);

// H6. Plant: drop `Stream.take` (the count red); take before the filter (a wrong TooMany or a short list); send `per_page: 30`.
it.effect.prop(
  "H6 paging stops: the layer asks pages 1 to p only, where page p holds the pull past the limit, and fails TooMany; every request asks 100 a page; a list that ends before the limit asks every page and is given whole",
  { paging: pagings },
  ({ paging }) =>
    Effect.gen(function* () {
      const filter = new ChangeRequest.Filter({ states: ["Open"] });
      const long = pagedPulls(paging, paging.most + 1);
      const short = pagedPulls(paging, paging.most);
      const pageOf = (index: number) => Math.floor(index / paging.size) + 1;
      const passingAt = long.pulls.length - 1;
      const p = pageOf(passingAt);

      // Pages past the one that holds the pull past the limit: they must never be asked.
      const pages = (pulls: typeof long.pulls, extra: number) => {
        const tail = Array.from({ length: extra * paging.size }, (_, index) => ({
          ...pulls[pulls.length - 1]!,
          number: 5000 + index,
        }));
        const all = [...pulls, ...tail];
        const [first = [], ...rest] = Array.from({ length: Math.ceil(all.length / paging.size) }, (_, index) =>
          all.slice(index * paging.size, (index + 1) * paging.size),
        );

        return [first, ...rest] as const;
      };

      const read = (pulls: ReturnType<typeof pages>) =>
        Effect.gen(function* () {
          const answer = yield* ask(Read.Read.changeRequests(paging.world.repository, filter));

          return { answer, requests: yield* sent };
        }).pipe(
          Effect.provide(
            CodeHostGitHub.layer(withMost(paging.most)).pipe(
              Layer.provideMerge(recorded(GitHubTest.layer([GitHubTest.pages(ManyPulls, pulls)]))),
            ),
          ),
        );

      const longPages = pages(long.pulls, paging.past);
      const tooLong = yield* read(longPages);
      const whole = yield* read(pages(short.pulls, 0));

      expect(p, "the pull past the limit is before the last page").toBeLessThan(longPages.length);
      expect(outcome(tooLong.answer), "past the limit: TooMany").toBe("TooMany");
      expect(
        tooLong.requests.map((each) => Number(each.query["page"] ?? 1)),
        "pages 1 to p, and no page after",
      ).toEqual(Array.from({ length: p }, (_, index) => index + 1));

      expect(outcome(whole.answer), "within the limit: a list").toBe("answers");
      expect(
        Result.isSuccess(whole.answer) ? whole.answer.success.map(plain) : undefined,
        "given whole, in order of number",
      ).toEqual(short.passed.map(plain));
      expect(whole.requests.length, "every page is asked").toBe(
        Math.max(1, Math.ceil(short.pulls.length / paging.size)),
      );

      for (const request of [...tooLong.requests, ...whole.requests]) {
        // The first request carries the number, and each next one the text of GitHub's next link.
        expect(String(request.query["per_page"]), "100 a page, GitHub's largest").toBe("100");
        expect(request.route, "the list route").toBe(ManyPulls.route);
      }
    }),
  RUNS,
);

// H7. Plant: always send `all`; send `open` for `[Merged, Closed]`.
it.effect.prop(
  "H7 the state query: each filter sends the state of the plan's rule, read off the recorded request",
  { drawn: filterSets },
  ({ drawn }) =>
    Effect.gen(function* () {
      const filters = filtersOf(drawn.world, drawn.drawn, drawn.withSource);
      expect(reachedFilters(filters), "the generator reaches every kind").toBe("none open closed mixed");

      for (const filter of filters) {
        const requests = yield* Effect.gen(function* () {
          yield* ask(Read.Read.changeRequests(drawn.world.repository, filter));

          return yield* sent;
        }).pipe(
          Effect.provide(
            CodeHostGitHub.layer(withMost(1000)).pipe(
              Layer.provideMerge(recorded(GitHubTest.layer([GitHubTest.pages(ManyPulls, [[]])]))),
            ),
          ),
        );

        expect(
          requests.map((each) => each.query["state"]),
          `states ${JSON.stringify(filter.states)}`,
        ).toEqual([stateFor(filter.states)]);
      }
    }),
  RUNS,
);

// H8. Plant: pass a `{ token }` to `call`; build the layer over a GitHub service it makes itself.
it.effect.prop(
  "H8 however the client logs in: every request goes with the service's own login, and each of two layers over two GitHub services gives its own service's answers",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const [base] = casesOf(world, world.scene.number);

      if (base === undefined) {
        return yield* Effect.die("the world has cases");
      }

      const titled = (title: string) => ({ ...base.pull, title });
      const id = base.expected.id;

      const readOver = (title: string) =>
        Effect.gen(function* () {
          const one = yield* ask(Read.Read.changeRequest(id));
          const many = yield* ask(Read.Read.changeRequests(world.repository, everything));

          return { one, many, requests: yield* sent };
        }).pipe(
          Effect.provide(
            CodeHostGitHub.layer(withMost(1000)).pipe(
              Layer.provideMerge(
                recorded(
                  GitHubTest.layer([
                    GitHubTest.answer(OnePull, () => titled(title)),
                    GitHubTest.pages(ManyPulls, [[titled(title)]]),
                  ]),
                ),
              ),
            ),
          ),
        );

      const first = yield* readOver(`${world.marker} first`);
      const second = yield* readOver(`${world.marker} second`);

      const titles = (seen: typeof first) => [
        Result.isSuccess(seen.one) ? Option.map(seen.one.success, (each) => each.title) : Option.none(),
        Result.isSuccess(seen.many) ? seen.many.success.map((each) => each.title) : [],
      ];

      expect(titles(first), "the first layer gives the first service's answers").toEqual([
        Option.some(`${world.marker} first`),
        [`${world.marker} first`],
      ]);
      expect(titles(second), "the second layer gives the second service's answers").toEqual([
        Option.some(`${world.marker} second`),
        [`${world.marker} second`],
      ]);

      for (const request of [...first.requests, ...second.requests]) {
        expect(request.auth, `${request.route}: the service's own login`).toEqual(GitHub.Auth.Login());
      }

      expect(first.requests.length + second.requests.length, "every read was sent").toBe(4);
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// Comments: J1 to J3
// ---------------------------------------------------------------------------------------------------------

const commentOn = (on: Comment.Target, text: Comment.Text) =>
  Effect.result(CodeHost.CommentWriter.use((writer) => writer.write(Write.Write.comment(on, text))));

/** What a comment gave, as a law compares it: the word for a comment, or its failure's tag and a refusal's reason. */
const said = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isSuccess(answer) ? "a comment" : failureWord(answer.failure);

/** A comment over this `GitHub` service, with the requests it sent. */
const commentOver = (github: Layer.Layer<GitHub.GitHub>, on: Comment.Target, text: Comment.Text) =>
  Effect.gen(function* () {
    const answer = yield* commentOn(on, text);

    return { answer, requests: yield* sent };
  }).pipe(Effect.provide(CodeHostGitHub.layer(withMost(1000)).pipe(Layer.provideMerge(recorded(github)))));

/** The route a comment's check reads: the pulls route for a change request, the issues route for an issue. */
const checkRoute = (on: Comment.Target): GitHub.RouteName => (on._tag === "OnIssue" ? OneIssue.route : OnePull.route);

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
      const repositories = [world.here, path(`${world.here}/n.e-s_t`), path(`x.y-z/${drawn.word}.git-x`)];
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
            on._tag === "OnIssue" ? { owner, repo, issue_number: number } : { owner, repo, pull_number: number },
          );
          expect(post?.params, `${place}: the post's owner, repository and number`).toEqual({
            owner,
            repo,
            issue_number: number,
          });
          expect(post?.body, `${place}: the payload is exactly the text`).toEqual({ body: text });
          expect(Schema.decodeUnknownSync(Body)(post?.body).body, `${place}: byte for byte`).toBe(text);
          expect(
            Result.isSuccess(answer) ? { id: answer.success.id, link: answer.success.link } : answer.failure._tag,
            `${place}: the answer's id and link are the comment`,
          ).toEqual({ id: drawn.id, link: linkOf({ owner, repo, issue_number: number }, drawn.id) });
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
              on._tag === "OnChangeRequest" && step === "check" && failure.label === "(e3) ClientError 404";

            expect(said(answer), `${place}: the table's error`).toBe(fallsBack ? "HostRefused kind" : failure[step]);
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
        const on = kind === "issue" ? onIssue(world.here, n + 10) : onChangeRequest(world.here, n + 10);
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
    ...(span.status._tag === "Ended" && Exit.isFailure(span.status.exit) ? [Cause.pretty(span.status.exit.cause)] : []),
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
              ask(Read.Read.changeRequests(world.here, everything)).pipe(Effect.provide(over(github))),
          },
          ...[
            {
              label: "a comment's check of a change request",
              on: onChangeRequest(world.here, n),
              route: OnePull.route,
            },
            { label: "a comment's check of an issue", on: onIssue(world.here, n + 10), route: OneIssue.route },
            { label: "a comment's post", on: onIssue(world.here, n + 10), route: PostAComment.route },
          ].map(({ label, on, route }) => ({
            label,
            route,
            run: (github: Layer.Layer<GitHub.GitHub>): Effect.Effect<Failed> =>
              commentOn(on, text).pipe(Effect.provide(over(steppedOver(route, github, anyTarget(drawn.id))))),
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

          expect(cause !== undefined && Redacted.isRedacted(cause), `${place}: a hidden cause`).toBe(true);
          expect(cause === undefined ? undefined : Redacted.value(cause), `${place}: the very client failure`).toBe(
            thrown,
          );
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
          Effect.provide(over(GitHubTest.layer([raw(OnePull.route, 200, JSON.stringify(refusedBranch?.json))]))),
        ),
        yield* commentOn(onIssue(world.here, n + 10), text).pipe(
          Effect.provide(
            over(
              steppedOver(
                PostAComment.route,
                GitHubTest.layer([raw(PostAComment.route, 201, JSON.stringify({ id: 0, html_url: "https://x/y" }))]),
                anyTarget(drawn.id),
              ),
            ),
          ),
        ),
      ];

      expect(decoded.map(said), "an answer the core's words refuse").toEqual(["HostUnreadable", "WriteMayHaveApplied"]);

      for (const answer of decoded) {
        const cause =
          Result.isFailure(answer) && !Predicate.isTagged(answer.failure, "TooMany") ? answer.failure.cause : undefined;

        expect(cause !== undefined && Schema.isSchemaError(Redacted.value(cause)), "holds its SchemaError").toBe(true);
      }
    }),
  RUNS,
);

// F2. Plant: give `/github`'s comment writer a public field that holds its adapter function; let a writer take a bare ask where a write
// goes; give the commit writer a public field that holds `Commit.commit`; add the grant to `granted`'s context; let the grant miss
// `comment`.
for (const host of HOSTS) {
  it.effect.prop(
    `F2 over ${host.label}: a forger over GitHub: a service declared by hand under the comment writer's or the commit writer's key, and every value the host adds found with no key, reach the very value the package's key finds, no old adapter or Writer key holds a value, calling every key of each, statics included, with a drawn target and text or a drawn host commit and its parts posts nothing and sends no request to a git route, and each writer holds only write`,
    { comments: commentScene, commits: commitScene },
    ({ comments, commits }) =>
      Effect.gen(function* () {
        const world = commentWorld(comments);
        const commitWorlds = commitWorld(commits);
        expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);
        expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);

        // One subject per repository the probes write to, since one grant opens one repository; each with what its writes need.
        const subjects = [
          {
            repository: world.here,
            needs: ["read", "comment"] as const,
            named: world.held.map((target) => target.on.id.repository),
            args: world.held.flatMap((target) => [[{ on: target.on, text: world.line }], [target.on, world.line]]),
          },
          {
            repository: commitWorlds.repository,
            needs: ["push"] as const,
            named: commitWorlds.commits.map(({ ask }) => ask.repository),
            args: commitWorlds.commits.flatMap(({ ask }) => [
              [ask],
              [ask.repository, ask.on, ask.changes, ask.message],
            ]),
          },
        ];

        for (const subject of subjects) {
          const { layer, grant } = yield* host.on(subject.repository);
          const now = yield* DateTime.now;

          // (r) first: every probe names the subject's repository, and a grant opens what its writes need there now, so "posts
          // nothing" below is not a pass for a refused guard.
          expect(new Set(subject.named), "every probe names the subject's repository").toEqual(
            new Set([subject.repository]),
          );
          expect(
            Option.match(grant, {
              onNone: () => true,
              onSome: (each) => subject.needs.every((action) => each.opens(subject.repository, action, now)),
            }),
            "the grant opens every action the probed writes need, on their repository, now",
          ).toBe(true);

          const seen = yield* Effect.gen(function* () {
            const before = yield* contextKeys;
            const forged = yield* Effect.gen(function* () {
              const found = yield* forge(before);
              const values = [
                Option.getOrUndefined(found.comments),
                Option.getOrUndefined(found.commits),
                ...found.added.map(([, each]) => each),
              ];

              for (const value of values) {
                for (const args of subject.args) {
                  yield* probe(value, args);
                }
              }

              return found;
            }).pipe(Effect.provide(layer));

            return { forged, sent: yield* sent };
          }).pipe(Effect.provide(recorded(anyTarget(1))));

          // (r): the forge truly gets each writer, so what follows is not a pass for finding nothing.
          expect(Option.isSome(seen.forged.comments), "the forge reaches the comment writer").toBe(true);
          expect(Option.getOrUndefined(seen.forged.comments), "the very value the package's key finds").toBe(
            Option.getOrUndefined(seen.forged.ownComments),
          );
          expect(Option.isSome(seen.forged.commits), "the forge reaches the commit writer").toBe(true);
          expect(Option.getOrUndefined(seen.forged.commits), "the very value the package's key finds").toBe(
            Option.getOrUndefined(seen.forged.ownCommits),
          );
          expect(seen.forged.old, "no old adapter or Writer key holds a value").toEqual([]);
          expect(
            seen.forged.added.map(([key]) => key).toSorted(),
            "with no key, the forge finds every service the host gives, and no other",
          ).toEqual([CodeHost.CodeHost.key, CodeHost.CommentWriter.key, CodeHost.CommitWriter.key].toSorted());

          // Every value is probed: none of them, handed a drawn target and text or a drawn host commit, writes. `CodeHost` reads; each
          // writer takes only a write of its kind, and F6 holds that it carries one only to its own host.
          expect(
            seen.sent.map((request) => request.route).filter((route) => route === PostAComment.route),
            "calling every key of every forged value posts nothing",
          ).toEqual([]);
          // Any request to a git route: a reached commit writer reads the parent first, and this fake dies there before any POST.
          expect(
            seen.sent.filter((request) => request.route.includes("/git/")).map((request) => request.route),
            "and sends no request to a git route",
          ).toEqual([]);

          for (const [key, value] of seen.forged.added.filter(
            ([each]) => each === CodeHost.CommentWriter.key || each === CodeHost.CommitWriter.key,
          )) {
            expect(labels(value), `${key} holds write and nothing else`).toEqual(["write"]);
          }
        }
      }),
    RUNS,
  );
}

/** F6 over memory: each fresh host's writer writes inside an app over `host`, and then the app's own writer does. */
const overMemory = <K extends Write.Name>(
  label: string,
  host: MemoryHost.Host,
  freshes: ReadonlyArray<Fresh<K>>,
  own: Effect.Effect<Write.Writer<K>, never, CodeHost.CommitWriter | CodeHost.CommentWriter>,
  write: Write.Write<K>,
) =>
  Effect.gen(function* () {
    for (const fresh of freshes) {
      const place = `${label}, ${fresh.label}`;
      const seen: Array<Recorded> = [];

      const out = yield* Effect.gen(function* () {
        const start = yield* MemoryHost.get;
        const forged = yield* fresh.write(write);
        const after = yield* MemoryHost.get;
        const recordedForged = seen.length;
        const writer = yield* own;
        const mine = yield* Effect.exit(writer.write(write));

        return { start, forged, after, recordedForged, mine, end: yield* MemoryHost.get };
      }).pipe(Effect.provide(recordedMemory(host, seen)));

      // (r): a forger over GitHub writes on its own fake, so the next line is not a pass for a write that never left.
      expect(!fresh.own || Exit.isSuccess(out.forged), `${place}: the forger's write succeeds on its own host`).toBe(
        true,
      );
      expect(out.after, `${place}: the forger's write changes nothing of the app's host`).toBe(out.start);
      expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
      // (r): the very write through the app's own writer does reach the app's host, so the first line is not a pass for writing nothing.
      expect(Exit.isSuccess(out.mine), `${place}: the app's own writer writes it`).toBe(true);
      expect(out.end, `${place}: on the app's host`).not.toBe(out.start);
      expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
    }
  });

// F6. Plant: let every memory writer write to one host shared by all layers; let a writer take its adapter from the caller's context; let
// a GitHub writer take its `GitHub` from the caller's context; let `granted` send with the caller's `GitHub`.
for (const host of HOSTS) {
  it.effect.prop(
    `F6 over ${host.label}: a writer carries a write only to its own host: a forger who builds a fresh memory host or a fresh ${host.label} host and writes with its writer inside the app's context, over memory or over GitHub, comments or commits, writes on its own host and changes nothing of the app's host, the app's recorder sees nothing, while the app's own writer still writes there, once`,
    { commits: commitScene, comments: commentScene },
    ({ commits, comments }) =>
      Effect.gen(function* () {
        const commitWorlds = commitWorld(commits);
        const commentWorlds = commentWorld(comments);
        expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
        expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

        // The forger's hosts and the app's are made apart, each for the repository its writes name.
        const commitFreshes = freshCommits(commitWorlds.seed, (yield* host.on(commitWorlds.repository)).layer);
        const commentFreshes = freshComments((yield* host.on(commentWorlds.here)).layer);
        const commitApp = (yield* host.on(commitWorlds.repository)).layer;
        const commentApp = (yield* host.on(commentWorlds.here)).layer;

        for (const each of commitWorlds.commits) {
          yield* overMemory(
            `memory, commit ${each.label}`,
            seeded(commitWorlds.seed),
            commitFreshes,
            CodeHost.CommitWriter.use(Effect.succeed),
            Write.Write.commit(each.ask),
          );
        }

        for (const target of commentWorlds.held) {
          yield* overMemory(
            `memory, comment ${target.label}`,
            commentHost(commentWorlds.seed),
            commentFreshes,
            CodeHost.CommentWriter.use(Effect.succeed),
            Write.Write.comment(target.on, commentWorlds.line),
          );
        }

        for (const target of commentWorlds.held) {
          for (const fresh of commentFreshes) {
            const place = `GitHub, comment ${target.label}, ${fresh.label}`;
            const seen: Array<Recorded> = [];
            const write = Write.Write.comment(target.on, commentWorlds.line);

            const out = yield* Effect.gen(function* () {
              const inner = yield* Effect.gen(function* () {
                const forged = yield* fresh.write(write);
                const forgedPosts = yield* posts;
                const recordedForged = seen.length;
                const writer = yield* CodeHost.CommentWriter;
                const mine = yield* Effect.exit(writer.write(write));

                return { forged, forgedPosts, recordedForged, mine };
              }).pipe(Effect.provide(gitHubApp(seen, commentApp)));

              return { ...inner, after: yield* posts };
            }).pipe(Effect.provide(recorded(anyTarget(1))));

            expect(
              !fresh.own || Exit.isSuccess(out.forged),
              `${place}: the forger's write succeeds on its own host`,
            ).toBe(true);
            expect(out.forgedPosts, `${place}: the forger's write posts nothing on the app's GitHub`).toBe(0);
            expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
            // (r): the very write through the app's own writer does post, so the first line is not a pass for posting nothing.
            expect(Exit.isSuccess(out.mine), `${place}: the app's own writer posts it`).toBe(true);
            expect(out.after, `${place}: on the app's GitHub, once`).toBe(1);
            expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
          }
        }

        for (const each of commitWorlds.commits) {
          for (const fresh of commitFreshes) {
            const place = `GitHub, commit ${each.label}, ${fresh.label}`;
            const seen: Array<Recorded> = [];
            const write = Write.Write.commit(each.ask);

            const out = yield* Effect.gen(function* () {
              const forged = yield* fresh.write(write);
              const forgedSent = (yield* held).sent.length;
              const recordedForged = seen.length;
              const writer = yield* CodeHost.CommitWriter;
              const mine = yield* Effect.exit(writer.write(write));
              const after = (yield* held).sent.map((request) => stepOf(request));

              return { forged, forgedSent, recordedForged, mine, after };
            }).pipe(Effect.provide(gitHubCommitApp(seededData(commitWorlds.seed), seen, commitApp)));

            expect(
              !fresh.own || Exit.isSuccess(out.forged),
              `${place}: the forger's write succeeds on its own host`,
            ).toBe(true);
            expect(out.forgedSent, `${place}: the forger's write sends nothing to the app's GitHub`).toBe(0);
            expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
            // (r): the very write through the app's own writer does commit, so the first line is not a pass for writing nothing.
            expect(Exit.isSuccess(out.mine), `${place}: the app's own writer makes the commit`).toBe(true);
            expect(
              out.after.filter((step) => step === "postCommit" || step === "patch" || step === "postRef"),
              `${place}: on the app's GitHub, once`,
            ).toEqual(["postCommit", each.ask.on._tag === "OnBranch" ? "patch" : "postRef"]);
            expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
          }
        }
      }),
    RUNS,
  );
}

// K4. Plant: export `writerOf` from `/github`; export `Permissions.needs` from it.
it("K4 scenario: the /github entry point gives its layer, grants and granted, and nothing else", () => {
  // scenario: a module's export list is one fixed value; no generated input says what a module exports.
  expect(Object.keys(CodeHostGitHub).toSorted(), "/github: the three layers, and no writerOf").toEqual([
    "granted",
    "grants",
    "layer",
  ]);
});
