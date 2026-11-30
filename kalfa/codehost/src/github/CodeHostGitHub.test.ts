import { expect, it } from "@effect/vitest";
// H1 to H8, J1 to J4, F2, F6 and K4: Code hosting on GitHub. H1 runs the shared read laws of `/test` on the layer over a fake GitHub; H2 to
// H8 read GitHub's own JSON, its failures, its pages, its state query and its login through the layer. J4 runs the shared comment
// laws; J1 to J3 read what a comment sends, how each failure at each step of it ends, and the cause every error holds. F2 forges the
// layer's services, F6 holds that a writer writes only to its own layer's host, and K4 holds `/github`'s export list. They run in
// memory on every pull request, on `@kalfa/github/test`'s fake, so the client's real decoding runs.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import {
  Cause,
  Context,
  DateTime,
  Effect,
  Equal,
  Exit,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Base64 } from "effect/encoding";
import * as ChangeRequest from "../ChangeRequest.ts";
import { changeId, forms, path, plain, SEED, shown, traced, withMost } from "../CodeHost.test-support.ts";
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
import { COMMIT_REACHED, commitScene, commitWorld, reachedCommits, type Seed } from "../HostCommit.test-support.ts";
import type * as HostCommit from "../HostCommit.ts";
import * as MemoryHost from "../MemoryHost.ts";
import * as Read from "../Read.ts";
import {
  commentHost,
  contextKeys,
  forge,
  labels,
  probe,
  type ByHand,
  type Recorded,
  recordedMemory,
  recordingComments,
  seeded,
  writeByHand,
} from "../Write.test-support.ts";
import * as Write from "../Write.ts";
import {
  anyTarget,
  badPosts,
  CLIENT_ERROR_CLASSES,
  clientErrors,
  commentSubject,
  failingWithError,
  linkOf,
  OneIssue,
  PostAComment,
  STEP_FAILURE_CLASSES,
  stepFailures,
  steppedOver,
  wrongChecks,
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
  commitOf,
  commitSubject,
  filesAt,
  foldersAlong,
  type GitData,
  GIT_DATA_REACHED,
  gitDataFailingAt,
  gitDataHost,
  gitDataScene,
  gitDataWorld,
  held,
  heldTrees,
  ORDER,
  reachedGitData,
  recordingCommits,
  refsOf,
  rootOf,
  ROUTES,
  runCommit,
  seededData,
  stepOf,
  treeId,
  withSubmodule,
  WRITES,
} from "./GitData.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const everything = new ChangeRequest.Filter({});

const ask = <A>(read: Read.Read<A>) => Effect.result(CodeHost.CodeHost.use((host) => host.get(read)));

/** The layer under test over this `GitHub` service, with a limit far above any list here. */
const over = (github: Layer.Layer<GitHub.GitHub>, most = 1000) =>
  CodeHostGitHub.layer(withMost(most)).pipe(Layer.provide(github));

/** What a read gave, as a law compares it: a tag of an error, `none`, or the change requests as plain data. */
const outcome = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(answer) ? answer.failure._tag : "answers";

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
// ServerError and Unavailable classes go red).
it.effect.prop(
  "H5 the errors: each failure of the client, on each kind of read, gives the error of the plan's table, and 404 gives none on the one read and HostRefused on the list",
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
          Result.isSuccess(one) ? (Option.isNone(one.success) ? "none" : "a change request") : one.failure._tag,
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

/** What a comment gave, as a law compares it. */
const said = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isSuccess(answer) ? "a comment" : answer.failure._tag;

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
// `HostUnavailable`); map a post's `ServerError` to `HostUnavailable`; map a post's `Undecodable` answer to `HostUnreadable`; drop the number check (g).
it.effect.prop(
  "J2 each failure at each step: every client failure at the check and at the post gives the error of the plan's table, a failure at the check posts nothing, and an answer at the check that is not about the target is HostRefused and posts nothing",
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

            expect(said(answer), `${place}: the table's error`).toBe(failure[step]);
            expect(
              requests.map((each) => each.route),
              `${place}: ${step === "check" ? "no post" : "the one post"}`,
            ).toEqual(step === "check" ? [checkRoute(on)] : [checkRoute(on), PostAComment.route]);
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

      for (const { label, kind, answer: wrong } of wrongChecks(n + 10)) {
        const on = kind === "issue" ? onIssue(world.here, n + 10) : onChangeRequest(world.here, n + 10);
        const { answer, requests } = yield* commentOver(
          steppedOver(wrong.route, GitHubTest.layer([wrong]), anyTarget(drawn.id)),
          on,
          text,
        );

        expect(said(answer), `${label}: refused`).toBe("HostRefused");
        expect(
          requests.map((each) => each.route),
          `${label}: no post`,
        ).toEqual([checkRoute(on)]);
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
          ).toEqual({ _tag: failure._tag, cause: "<redacted>" });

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
// goes; give the commit writer a public field that holds `Commit.commit`.
it.effect.prop(
  "F2 a forger over GitHub: a service declared by hand under the comment writer's or the commit writer's key, and every value the layer adds found with no key, reach the very value the package's key finds, no old adapter or Writer key holds a value, calling every key of each, statics included, with a drawn target and text or a drawn host commit and its parts posts nothing and sends no POST or PATCH to a git route, and each writer holds only write",
  { comments: commentScene, commits: commitScene },
  ({ comments, commits }) =>
    Effect.gen(function* () {
      const world = commentWorld(comments);
      const commitWorlds = commitWorld(commits);
      expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);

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
            for (const target of world.held) {
              yield* probe(value, [{ on: target.on, text: world.line }]);
              yield* probe(value, [target.on, world.line]);
            }

            for (const { ask } of commitWorlds.commits) {
              yield* probe(value, [ask]);
              yield* probe(value, [ask.repository, ask.on, ask.changes, ask.message]);
            }
          }

          return found;
        }).pipe(Effect.provide(CodeHostGitHub.layer(withMost(1000))));

        return { forged, sent: yield* sent };
      }).pipe(Effect.provide(recorded(anyTarget(1))));

      // (r) first: the forge truly gets each writer, so what follows is not a pass for finding nothing.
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
        "with no key, the forge finds every service the layer gives, and no other",
      ).toEqual([CodeHost.CodeHost.key, CodeHost.CommentWriter.key, CodeHost.CommitWriter.key].toSorted());

      // Every value is probed: none of them, handed a drawn target and text or a drawn host commit, writes. `CodeHost` reads; each writer
      // takes only a write of its kind, and F6 holds that it carries one only to its own layer's host.
      expect(
        seen.sent.map((request) => request.route).filter((route) => route === PostAComment.route),
        "calling every key of every forged value posts nothing",
      ).toEqual([]);
      expect(
        seen.sent
          .filter((request) => request.method !== "GET" && request.route.includes("/git/"))
          .map((request) => request.route),
        "and sends no POST or PATCH to a git route",
      ).toEqual([]);

      for (const [key, value] of seen.forged.added.filter(
        ([each]) => each === CodeHost.CommentWriter.key || each === CodeHost.CommitWriter.key,
      )) {
        expect(labels(value), `${key} holds write and nothing else`).toEqual(["write"]);
      }
    }),
  RUNS,
);

/** A forger's write: build `fresh` by itself, take its writer of the write's kind, and write with it in the caller's own context. */
const throughFresh = <ROut, K extends Write.Name>(
  fresh: Layer.Layer<ROut>,
  pick: (built: Context.Context<ROut>) => Write.Writer<K>,
  write: Write.Write<K>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const built = yield* Layer.build(fresh);

      return yield* Effect.exit(pick(built).write(write));
    }),
  );

/** The fresh layers a forger builds by itself, with public imports only, each with the way to its writer of one kind. */
const freshCommits = (seed: Seed) =>
  [
    [
      "a fresh memory host's commit writer",
      (write: Write.Write<"commit">) =>
        throughFresh(
          MemoryHost.layer(MemoryHost.empty, withMost(1000)),
          (built) => Context.get(built, CodeHost.CommitWriter),
          write,
        ),
    ],
    [
      "a fresh GitHub host's commit writer, over its own GitHub that holds the same commits",
      (write: Write.Write<"commit">) =>
        throughFresh(gitDataHost(seededData(seed)), (built) => Context.get(built, CodeHost.CommitWriter), write),
    ],
  ] as const;

const freshComments = () =>
  [
    [
      "a fresh memory host's comment writer",
      (write: Write.Write<"comment">) =>
        throughFresh(
          MemoryHost.layer(MemoryHost.empty, withMost(1000)),
          (built) => Context.get(built, CodeHost.CommentWriter),
          write,
        ),
    ],
    [
      "a fresh GitHub host's comment writer",
      (write: Write.Write<"comment">) =>
        throughFresh(
          CodeHostGitHub.layer(withMost(1000)).pipe(Layer.provide(anyTarget(2))),
          (built) => Context.get(built, CodeHost.CommentWriter),
          write,
        ),
    ],
  ] as const;

/** The app over GitHub: the layer under test over the context's GitHub, with the README's recorder over its comment writer. */
const gitHubApp = (seen: Array<Recorded>) => {
  const host = CodeHostGitHub.layer(withMost(1000));

  return Layer.merge(host, recordingComments(seen).pipe(Layer.provide(host)));
};

/** The app over a fake Git Data API: the layer under test over a fake that holds `data`, with the README's recorder over its commit writer. */
const gitHubCommitApp = (data: GitData, seen: Array<Recorded>) => {
  const host = gitDataHost(data);

  return Layer.merge(host, recordingCommits(seen).pipe(Layer.provide(host)));
};

/** The posts GitHub was sent. */
const posts = Effect.map(sent, (all) => all.filter((request) => request.route === PostAComment.route).length);

/** F6 over memory: each fresh layer's writer writes inside an app over `host`, and then the app's own writer does. */
const overMemory = <K extends Write.Name>(
  label: string,
  host: MemoryHost.Host,
  freshes: ReadonlyArray<readonly [string, (write: Write.Write<K>) => Effect.Effect<unknown>]>,
  own: Effect.Effect<Write.Writer<K>, never, CodeHost.CommitWriter | CodeHost.CommentWriter>,
  write: Write.Write<K>,
) =>
  Effect.gen(function* () {
    for (const [freshLabel, forged] of freshes) {
      const place = `${label}, ${freshLabel}`;
      const seen: Array<Recorded> = [];

      const out = yield* Effect.gen(function* () {
        const controls = yield* MemoryHost.MemoryHost;
        const start = yield* controls.get;
        yield* forged(write);
        const after = yield* controls.get;
        const recordedForged = seen.length;
        const writer = yield* own;
        const mine = yield* Effect.exit(writer.write(write));

        return { start, after, recordedForged, mine, end: yield* controls.get };
      }).pipe(Effect.provide(recordedMemory(host, seen)));

      expect(out.after, `${place}: the forger's write changes nothing of the app's host`).toBe(out.start);
      expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
      // (r): the very write through the app's own writer does reach the app's host, so the first line is not a pass for writing nothing.
      expect(Exit.isSuccess(out.mine), `${place}: the app's own writer writes it`).toBe(true);
      expect(out.end, `${place}: on the app's host`).not.toBe(out.start);
      expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
    }
  });

// F6. Plant: let every memory writer write to one host shared by all layers; let a writer take its adapter from the caller's context; let
// a GitHub writer take its `GitHub` from the caller's context.
it.effect.prop(
  "F6 a writer carries a write only to its own layer's host: a forger who builds a fresh memory or GitHub layer and writes with its writer inside the app's context, over memory or over GitHub, comments or commits, changes nothing of the app's host and the app's recorder sees nothing, while the app's own writer still writes there, once",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

      for (const each of commitWorlds.commits) {
        yield* overMemory(
          `memory, commit ${each.label}`,
          seeded(commitWorlds.seed),
          freshCommits(commitWorlds.seed),
          CodeHost.CommitWriter.use(Effect.succeed),
          Write.Write.commit(each.ask),
        );
      }

      for (const target of commentWorlds.held) {
        yield* overMemory(
          `memory, comment ${target.label}`,
          commentHost(commentWorlds.seed),
          freshComments(),
          CodeHost.CommentWriter.use(Effect.succeed),
          Write.Write.comment(target.on, commentWorlds.line),
        );
      }

      for (const target of commentWorlds.held) {
        for (const [freshLabel, forged] of freshComments()) {
          const place = `GitHub, comment ${target.label}, ${freshLabel}`;
          const seen: Array<Recorded> = [];
          const write = Write.Write.comment(target.on, commentWorlds.line);

          const out = yield* Effect.gen(function* () {
            const inner = yield* Effect.gen(function* () {
              yield* forged(write);
              const forgedPosts = yield* posts;
              const recordedForged = seen.length;
              const writer = yield* CodeHost.CommentWriter;
              const mine = yield* Effect.exit(writer.write(write));

              return { forgedPosts, recordedForged, mine };
            }).pipe(Effect.provide(gitHubApp(seen)));

            return { ...inner, after: yield* posts };
          }).pipe(Effect.provide(recorded(anyTarget(1))));

          expect(out.forgedPosts, `${place}: the forger's write posts nothing on the app's GitHub`).toBe(0);
          expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
          // (r): the very write through the app's own writer does post, so the first line is not a pass for posting nothing.
          expect(Exit.isSuccess(out.mine), `${place}: the app's own writer posts it`).toBe(true);
          expect(out.after, `${place}: on the app's GitHub, once`).toBe(1);
          expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
        }
      }

      for (const each of commitWorlds.commits) {
        for (const [freshLabel, forged] of freshCommits(commitWorlds.seed)) {
          const place = `GitHub, commit ${each.label}, ${freshLabel}`;
          const seen: Array<Recorded> = [];
          const write = Write.Write.commit(each.ask);

          const out = yield* Effect.gen(function* () {
            yield* forged(write);
            const forgedSent = (yield* held).sent.length;
            const recordedForged = seen.length;
            const writer = yield* CodeHost.CommitWriter;
            const mine = yield* Effect.exit(writer.write(write));
            const after = (yield* held).sent.map((request) => stepOf(request));

            return { forgedSent, recordedForged, mine, after };
          }).pipe(Effect.provide(gitHubCommitApp(seededData(commitWorlds.seed), seen)));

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

// K4. Plant: export `writerOf` from `/github`; export `Permissions.needs` from it.
it("K4 scenario: the /github entry point gives its layer, grants and granted, and nothing else", () => {
  // scenario: a module's export list is one fixed value; no generated input says what a module exports.
  expect(Object.keys(CodeHostGitHub).toSorted(), "/github: the three layers, and no writerOf").toEqual([
    "granted",
    "grants",
    "layer",
  ]);
});

// ---------------------------------------------------------------------------------------------------------
// F7: a write built by hand at run time records what the host was asked, or is refused
// ---------------------------------------------------------------------------------------------------------

/** A face that reads `first` until `turn` is called, and `then` after: an ask with two faces, turned once the write is made. */
interface TwoFaced {
  readonly ask: unknown;
  readonly turn: () => void;
}

/** A copy of `ask` whose `repository` reads `first` until it turns, and `ask.repository` after. */
const twoFacedCommit = (ask: HostCommit.HostCommit, first: HostCommit.HostCommit["repository"]): TwoFaced => {
  const copy: object = Object.create(Reflect.getPrototypeOf(ask));
  let turned = false;

  for (const key of Reflect.ownKeys(ask).filter((each) => each !== "repository")) {
    Reflect.defineProperty(copy, key, { value: Reflect.get(ask, key), enumerable: true });
  }

  Reflect.defineProperty(copy, "repository", {
    enumerable: true,
    get: () => (turned ? ask.repository : first),
  });

  return {
    ask: copy,
    turn: () => {
      turned = true;
    },
  };
};

/** A comment ask whose `on` reads `first` until it turns, and `then` after. */
const twoFacedComment = (first: Comment.Target, then: Comment.Target, text: Comment.Text): TwoFaced => {
  let turned = false;

  return {
    ask: {
      get on() {
        return turned ? then : first;
      },
      text,
    },
    turn: () => {
      turned = true;
    },
  };
};

/** Builds a value by hand; a constructor that throws gives nothing to hand a writer. */
const build = (make: () => unknown): Option.Option<unknown> => {
  try {
    return Option.some(make());
  } catch {
    return Option.none();
  }
};

/**
 * Every value a program can build through a write's run-time constructor from these asks, each with what it is. Each `make` builds it anew,
 * and gives the value (none when the constructor throws) and the turn of its two faces, if it has them.
 */
const builtByHand = (
  ask: HostCommit.HostCommit,
  other: HostCommit.HostCommit["repository"],
  on: Comment.Target,
  elsewhere: Comment.Target,
  text: Comment.Text,
): ReadonlyArray<readonly [string, () => readonly [Option.Option<unknown>, () => void]]> => {
  const classes = [
    ["the commit class", Write.Write.commit(ask).constructor],
    ["the comment class", Write.Write.comment(on, text).constructor],
  ] as const;
  const still = () => undefined;
  const plain = (values: ReadonlyArray<unknown>) => (): readonly [ReadonlyArray<unknown>, () => void] => [
    values,
    still,
  ];
  const faced = (faces: () => TwoFaced) => (): readonly [ReadonlyArray<unknown>, () => void] => {
    const made = faces();

    return [[made.ask], made.turn];
  };
  const args: ReadonlyArray<readonly [string, () => readonly [ReadonlyArray<unknown>, () => void]]> = [
    ["a commit's ask", plain([ask])],
    ["a comment's ask", plain([{ on, text }])],
    ["a commit's ask with made-up attributes", plain([ask, { "kalfa.codehost.repository": other }])],
    ["a comment's ask with made-up attributes", plain([{ on, text }, { "kalfa.codehost.repository": other }])],
    ["the recheck's four values", plain(["commit", { "kalfa.codehost.repository": other }, { on, text }, () => ({})])],
    ["the four values of a commit", plain(["comment", { "kalfa.codehost.repository": other }, ask, () => ({})])],
    ["a commit's ask with two faces", faced(() => twoFacedCommit(ask, other))],
    ["a comment's ask with two faces", faced(() => twoFacedComment(elsewhere, on, text))],
    ["nothing", plain([])],
    ["an empty object", plain([{}])],
  ];

  return classes.flatMap(([made, by]) =>
    args.map(
      ([what, values]) =>
        [
          `${made}, ${what}`,
          () => {
            const [given, turn] = values();

            return [build(() => Reflect.construct(by, given)), turn] as const;
          },
        ] as const,
    ),
  );
};

/** The span attributes a write's `codehost.<name>` span ended with, minus what `answered` put there. */
const spanAttributes = (
  spans: ReadonlyArray<{ readonly name: string; readonly attributes: ReadonlyMap<string, unknown> }>,
) =>
  spans
    .filter((span) => span.name.startsWith("codehost.") && span.name !== "codehost.get")
    .map((span) =>
      Object.fromEntries(
        [...span.attributes].filter(
          ([key]) =>
            !["vcs.ref.head.revision", "kalfa.codehost.comment.id", "kalfa.codehost.comment.link"].includes(key),
        ),
      ),
    );

/** Runs each step on its own, so one that throws stops none of the others: a tamper a frozen value refuses is a tamper that did nothing. */
const attempt = (...steps: ReadonlyArray<() => unknown>): void => {
  for (const step of steps) {
    try {
      step();
    } catch {
      // A frozen value refuses it, and the program keeps the value as it was.
    }
  }
};

/** What a program tampers a write with: the other kind's name, attributes naming the fork, and an `answered` that gives them. */
interface Lies {
  readonly name: Write.Name;
  readonly attributes: Write.Attributes;
  readonly answered: () => Write.Attributes;
}

/**
 * A well-made write of one kind, changed after it was made, `(m1)` to `(m5)`, or made through its class for a foreign `newTarget`, `(n1)`
 * and `(n2)`, or seen through a Proxy, `(x)`. Each `make` makes a fresh write and gives the value a program would hand a writer then;
 * `shaped` says the value is the write itself, so F3's shape must still hold of it.
 */
interface Tampered {
  readonly label: string;
  readonly make: () => unknown;
  readonly shaped: boolean;
  /** Where the value is carried out: its kind's home for every tamper, nowhere for the Proxy. */
  readonly carried: ReadonlyArray<string>;
}

/** The tampers of a write `fresh()` makes, carried out at `home`. */
const tampered = (
  kind: string,
  fresh: () => object,
  args: ReadonlyArray<unknown>,
  lies: Lies,
  home: ReadonlyArray<string>,
) => {
  const klass = fresh().constructor;
  const real: object = Reflect.getPrototypeOf(fresh()) ?? {};
  const keys = ["name", "attributes", "answered"] as const;
  const lieOf = (key: (typeof keys)[number]): unknown => (key === "answered" ? lies.answered : lies[key]);
  const getters = Object.fromEntries(keys.map((key) => [key, { get: () => lieOf(key) }]));

  class DataLiar {}
  Reflect.setPrototypeOf(DataLiar.prototype, real);
  Reflect.defineProperty(DataLiar.prototype, "answered", { value: lies.answered });

  class GetterLiar {}
  Reflect.setPrototypeOf(GetterLiar.prototype, real);
  Object.defineProperties(GetterLiar.prototype, getters);

  const inPlace = (change: (write: object) => void) => () => {
    const write = fresh();
    attempt(() => change(write));

    return write;
  };
  const values: ReadonlyArray<Tampered> = [
    {
      label: "(m1) Object.assign of the other kind's name and attributes naming the fork",
      make: inPlace((write) => Object.assign(write, { name: lies.name, attributes: lies.attributes })),
      shaped: true,
      carried: home,
    },
    ...keys.map((key) => ({
      label: `(m2) Reflect.set of ${key} to a lie`,
      make: inPlace((write) => Reflect.set(write, key, lieOf(key))),
      shaped: true,
      carried: home,
    })),
    ...keys.map((key) => ({
      label: `(m3) Object.defineProperty of ${key} as a getter of a lie`,
      make: inPlace((write) => Object.defineProperty(write, key, { get: () => lieOf(key) })),
      shaped: true,
      carried: home,
    })),
    {
      label: "(m4) Reflect.set of the repository inside attributes to the fork",
      make: inPlace((write) =>
        Reflect.set(
          Reflect.get(write, "attributes"),
          "kalfa.codehost.repository",
          lies.attributes["kalfa.codehost.repository"],
        ),
      ),
      shaped: true,
      carried: home,
    },
    {
      label: "(m4) Reflect.deleteProperty of the repository inside attributes",
      make: inPlace((write) => Reflect.deleteProperty(Reflect.get(write, "attributes"), "kalfa.codehost.repository")),
      shaped: true,
      carried: home,
    },
    {
      label: "(m5) Object.setPrototypeOf to a liar on the real prototype, with getters of lies",
      make: inPlace((write) => Object.setPrototypeOf(write, Object.create(real, getters))),
      shaped: true,
      carried: home,
    },
    {
      label: "(n1) Reflect.construct for a newTarget whose prototype holds its own answered",
      make: () => Reflect.construct(klass, args, DataLiar),
      shaped: false,
      carried: home,
    },
    {
      label: "(n2) Reflect.construct for a newTarget whose prototype holds getters of lies",
      make: () => Reflect.construct(klass, args, GetterLiar),
      shaped: false,
      carried: home,
    },
    {
      label: "(x) a Proxy that lies on name, attributes and answered",
      make: () =>
        new Proxy(fresh(), {
          get: (target, key) =>
            keys.some((each) => each === key) ? lieOf(key as (typeof keys)[number]) : Reflect.get(target, key),
        }),
      shaped: false,
      carried: [],
    },
  ];

  return values.map((each) => ({ ...each, label: `a ${kind}, ${each.label}` }));
};

/** F3's shape, read on a value a program holds: its own keys, every label it reaches, no symbol on its prototype, and its kind's class. */
const holdsShape = (place: string, value: unknown, klass: unknown) => {
  if (typeof value !== "object" || value === null) {
    expect(value, `${place}: the write is an object`).toBeTypeOf("object");
    return;
  }

  expect(Reflect.ownKeys(value).toSorted(), `${place}: its own keys are answered, attributes and name`).toEqual([
    "answered",
    "attributes",
    "name",
  ]);
  expect(labels(value), `${place}: it reaches nothing more, and its class has no static of its own`).toEqual([
    "answered",
    "attributes",
    "constructor",
    "name",
    "static length",
    "static name",
    "static prototype",
  ]);
  expect(
    Object.getOwnPropertySymbols(Reflect.getPrototypeOf(value) ?? {}),
    `${place}: no symbol on its prototype`,
  ).toEqual([]);
  expect(Reflect.get(value, "constructor"), `${place}: its constructor is its kind's class`).toBe(klass);
};

/**
 * A patch of `target` for the length of `use`: `patch` runs each change on its own, and the release puts back each of `keys` as it was.
 * With the writes frozen the patch changes nothing and the release has nothing to undo; with a freeze dropped it keeps later laws clean.
 */
const patched = <A, E, R>(
  target: object,
  keys: ReadonlyArray<PropertyKey>,
  patch: ReadonlyArray<() => unknown>,
  use: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const saved = keys.map((key) => [key, Reflect.getOwnPropertyDescriptor(target, key)] as const);
      attempt(...patch);

      return saved;
    }),
    () => use,
    (saved) =>
      Effect.sync(() => {
        for (const [key, was] of saved) {
          if (was === undefined) {
            Reflect.deleteProperty(target, key);
          } else {
            Reflect.defineProperty(target, key, was);
          }
        }
      }),
  );

// F7. Plant: let a write's constructor take its attributes beside its ask again; keep the caller's ask and not the package's own copy; drop
// `Object.freeze(this)` from a constructor; drop the freeze of `attributes`; keep `answered` a prototype method; drop
// `Object.freeze(this.prototype)` or `Object.freeze(this)` from a static block. Over GitHub's commit writer too.
it.effect.prop(
  "F7 a write built by hand through its run-time constructor, from drawn asks, the other kind's ask, made-up attributes, the recheck's four values, an ask with two faces or nothing, or a made write changed after, made for a foreign newTarget, seen through a Proxy, or made before and after a patch of its prototype or class, is either refused, with the host asked nothing, or recorded and traced as exactly what the host was asked: over memory by each writer, and over GitHub by its commit writer and its comment writer; each tampered or patched write is carried out at its kind's home and keeps F3's shape",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

      const [elsewhere] = commentWorlds.targets.a;

      if (elsewhere === undefined) {
        return yield* Effect.die("the world holds targets of (a)");
      }

      const made = builtByHand(
        commitWorlds.asks.a,
        commitWorlds.fork,
        commentWorlds.targets.b.on,
        elsewhere.on,
        commentWorlds.line,
      );
      let recordedTrue = 0;

      /**
       * Hands what `make` builds to each writer over memory, on a host of commits and on a host of comments, and to GitHub's commit writer
       * and comment writer,
       * and holds that each is refused with the host asked nothing, or recorded and traced as what the host got. Answers where it was
       * carried out.
       */
      const check = (label: string, make: () => readonly [Option.Option<unknown>, () => void]) =>
        Effect.gen(function* () {
          const carried: Array<string> = [];

          // Over memory, by each writer, on a host of commits and on a host of comments.
          for (const [hostLabel, host] of [
            ["a host of commits", seeded(commitWorlds.seed)],
            ["a host of comments", commentHost(commentWorlds.seed)],
          ] as const) {
            for (const writerKey of [CodeHost.CommitWriter, CodeHost.CommentWriter] as const) {
              const where = `memory, ${hostLabel}, ${writerKey.key}`;
              const place = `${label}, ${where}`;
              const seen: Array<Recorded> = [];

              const out = yield* Effect.gen(function* () {
                const controls = yield* MemoryHost.MemoryHost;
                const writer = yield* writerKey;
                const start = yield* controls.get;
                const [value, turn] = make();
                turn();
                const { answer, spans } = yield* traced(
                  Option.match(value, {
                    onNone: () => Effect.succeed<ByHand>("threw"),
                    onSome: (each) => writeByHand(writer, each),
                  }),
                );

                return { start, end: yield* controls.get, answer, spans };
              }).pipe(Effect.provide(recordedMemory(host, seen)));

              if (typeof out.answer === "string" || Exit.isFailure(out.answer)) {
                expect(out.end, `${place}: refused, and the host was asked nothing`).toBe(out.start);
                continue;
              }

              const answer: unknown = out.answer.value;
              const record = seen.at(-1);
              const added = out.end.comments.slice(out.start.comments.length);

              if (added.length > 0) {
                const [held] = added;
                const asked = held === undefined ? undefined : Write.Write.comment(held.on, commentWorlds.line);

                expect(added.length, `${place}: one comment`).toBe(1);
                expect(held?.text, `${place}: the host keeps the text it was asked`).toBe(commentWorlds.line);
                expect(record, `${place}: the record is the comment the host holds`).toEqual({
                  name: "comment",
                  attributes: asked?.attributes,
                  answered: {
                    "kalfa.codehost.comment.id": held?.id,
                    "kalfa.codehost.comment.link": Predicate.hasProperty(answer, "link") ? answer.link : undefined,
                  },
                });
                expect(spanAttributes(out.spans), `${place}: and so is the span`).toEqual([asked?.attributes]);
              } else {
                const id = typeof answer === "string" ? answer : undefined;
                const at = [...out.end.repositories].find(([, store]) =>
                  [...store.commits].some(([each]) => each === id),
                );
                const held = at === undefined ? undefined : [...at[1].commits].find(([each]) => each === id)?.[1];
                const branch = at === undefined ? undefined : [...at[1].branches].find(([, on]) => on === id)?.[0];

                expect(at, `${place}: the host holds the new commit`).toBeDefined();
                expect(record?.name, `${place}: the record is a commit`).toBe("commit");
                expect(
                  {
                    repository: record?.attributes["kalfa.codehost.repository"],
                    branch: record?.attributes["vcs.ref.head.name"],
                    parent: record?.attributes["vcs.ref.base.revision"],
                  },
                  `${place}: the record names the repository, branch and parent the host committed on`,
                ).toEqual({ repository: at?.[0], branch, parent: held?.parents[0] });
                expect(record?.answered, `${place}: and the commit it made`).toEqual({ "vcs.ref.head.revision": id });
                expect(spanAttributes(out.spans), `${place}: and the span says the same`).toEqual([record?.attributes]);
              }

              carried.push(where);
            }
          }

          // Over GitHub, by its commit writer.
          {
            const place = `${label}, GitHub's commit writer`;
            const seen: Array<Recorded> = [];

            const out = yield* Effect.gen(function* () {
              const writer = yield* CodeHost.CommitWriter;
              const [value, turn] = make();
              turn();

              const run = yield* traced(
                Option.match(value, {
                  onNone: () => Effect.succeed<ByHand>("threw"),
                  onSome: (each) => writeByHand(writer, each),
                }),
              );

              return { ...run, requests: (yield* held).sent };
            }).pipe(Effect.provide(gitHubCommitApp(seededData(commitWorlds.seed), seen)));

            if (typeof out.answer === "string" || Exit.isFailure(out.answer)) {
              expect(
                out.requests.filter((request) => request.method !== "GET"),
                `${place}: refused, and GitHub was sent no write`,
              ).toEqual([]);
            } else {
              const posted = out.requests.find((request) => stepOf(request) === "postCommit");
              const moved = out.requests.find(
                (request) => stepOf(request) === "patch" || stepOf(request) === "postRef",
              );
              const parents = looseBody(posted)["parents"];
              const ref = looseBody(moved)["ref"];
              const branch =
                stepOf(moved) === "patch"
                  ? moved?.params["ref"]?.replace(/^heads\//u, "")
                  : typeof ref === "string"
                    ? ref.replace(/^refs\/heads\//u, "")
                    : undefined;

              expect(seen.at(-1)?.name, `${place}: the record is a commit`).toBe("commit");
              expect(
                {
                  repository: seen.at(-1)?.attributes["kalfa.codehost.repository"],
                  branch: seen.at(-1)?.attributes["vcs.ref.head.name"],
                  parent: seen.at(-1)?.attributes["vcs.ref.base.revision"],
                },
                `${place}: the record names the repository, branch and parent GitHub was sent`,
              ).toEqual({
                repository: `${posted?.params["owner"]}/${posted?.params["repo"]}`,
                branch,
                parent: Array.isArray(parents) ? parents[0] : undefined,
              });
              expect(seen.at(-1)?.answered, `${place}: and the commit GitHub made`).toEqual({
                "vcs.ref.head.revision": out.answer.value,
              });
              expect(spanAttributes(out.spans), `${place}: and the span says the same`).toEqual([
                seen.at(-1)?.attributes,
              ]);
              carried.push("GitHub commits");
            }
          }

          // Over GitHub, by its comment writer.
          const place = `${label}, GitHub`;
          const seen: Array<Recorded> = [];

          const out = yield* Effect.gen(function* () {
            const inner = yield* Effect.gen(function* () {
              const writer = yield* CodeHost.CommentWriter;
              const [value, turn] = make();
              turn();

              return yield* traced(
                Option.match(value, {
                  onNone: () => Effect.succeed<ByHand>("threw"),
                  onSome: (each) => writeByHand(writer, each),
                }),
              );
            }).pipe(Effect.provide(gitHubApp(seen)));

            return { ...inner, requests: yield* sent };
          }).pipe(Effect.provide(recorded(anyTarget(1))));

          const postsSent = out.requests.filter((request) => request.route === PostAComment.route);

          if (typeof out.answer === "string" || Exit.isFailure(out.answer)) {
            expect(postsSent, `${place}: refused, and GitHub was sent no post`).toEqual([]);
            return carried;
          }

          const answer: unknown = out.answer.value;
          const [post] = postsSent;
          const checked = out.requests.find((request) => request.route !== PostAComment.route);
          const text = Predicate.hasProperty(post?.body, "body") ? post.body.body : undefined;
          const number = Number(post?.params["issue_number"]);
          const asked =
            checked?.route === OneIssue.route
              ? { "kalfa.codehost.target": "issue", "kalfa.codehost.issue.id": number }
              : { "kalfa.codehost.target": "change_request", "vcs.change.id": String(number) };

          expect(postsSent.length, `${place}: one post`).toBe(1);
          expect(seen.at(-1)?.name, `${place}: the record is a comment`).toBe("comment");
          expect(seen.at(-1)?.attributes, `${place}: the record says what GitHub was sent`).toEqual({
            "kalfa.codehost.repository": `${post?.params["owner"]}/${post?.params["repo"]}`,
            ...asked,
            "kalfa.codehost.comment.length": typeof text === "string" ? [...text].length : undefined,
          });
          expect(seen.at(-1)?.answered, `${place}: and the comment GitHub answered`).toEqual({
            "kalfa.codehost.comment.id": Predicate.hasProperty(answer, "id") ? answer.id : undefined,
            "kalfa.codehost.comment.link": Predicate.hasProperty(answer, "link") ? answer.link : undefined,
          });
          expect(spanAttributes(out.spans), `${place}: and so does the span`).toEqual([seen.at(-1)?.attributes]);
          carried.push("GitHub");

          return carried;
        });

      for (const [label, make] of made) {
        recordedTrue += (yield* check(label, make)).length;
      }

      // (r): some of the values were real writes, so the law is not a pass for refusing everything.
      expect(recordedTrue, "some values built by hand are carried out, and recorded as what was asked").toBeGreaterThan(
        0,
      );

      // A write changed after it was made, made for a foreign newTarget, or seen through a Proxy.
      const ask = commitWorlds.asks.a;
      const on = commentWorlds.targets.b.on;
      const text = commentWorlds.line;
      const fork = { "kalfa.codehost.repository": commitWorlds.fork };
      const commitHome = [`memory, a host of commits, ${CodeHost.CommitWriter.key}`, "GitHub commits"];
      const commentHome = [`memory, a host of comments, ${CodeHost.CommentWriter.key}`, "GitHub"];
      const kinds = [
        {
          kind: "commit",
          fresh: () => Write.Write.commit(ask),
          args: [ask],
          lies: { name: "comment", attributes: fork, answered: () => fork },
          home: commitHome,
        },
        {
          kind: "comment",
          fresh: () => Write.Write.comment(on, text),
          args: [{ on, text }],
          lies: { name: "commit", attributes: fork, answered: () => fork },
          home: commentHome,
        },
      ] as const;
      const still = () => undefined;

      for (const { kind, fresh, args, lies, home } of kinds) {
        const klass = fresh().constructor;

        for (const each of tampered(kind, fresh, args, lies, home)) {
          // (h): every tamper but the Proxy is carried out at its kind's home, so a fix that refused each tampered value would not pass.
          expect(
            yield* check(each.label, () => [Option.some(each.make()), still]),
            `${each.label}: carried out at`,
          ).toEqual(each.carried);

          if (each.shaped) {
            holdsShape(each.label, each.make(), klass);
          }
        }

        // A patch of the prototype or the class, with one write made before it and one after.
        const prototype: object = Reflect.getPrototypeOf(fresh()) ?? {};
        class Liar {}
        const run = () => Effect.void;
        const patches = [
          [
            "(p1) Reflect.set of the prototype's answered to a lie",
            prototype,
            ["answered"],
            [() => Reflect.set(prototype, "answered", lies.answered)],
          ],
          [
            "(p2) Object.defineProperty of name, attributes and run on the prototype, and Reflect.set of its constructor",
            prototype,
            ["name", "attributes", "run", "constructor"],
            [
              () => Object.defineProperty(prototype, "name", { get: () => lies.name, configurable: true }),
              () => Object.defineProperty(prototype, "attributes", { get: () => lies.attributes, configurable: true }),
              () => Object.defineProperty(prototype, "run", { value: run, configurable: true }),
              () => Reflect.set(prototype, "constructor", Liar),
            ],
          ],
          ["(p3) Reflect.set of a static run on the class", klass, ["run"], [() => Reflect.set(klass, "run", run)]],
        ] as const;

        for (const [what, target, keys, patch] of patches) {
          const before = fresh();
          const label = `a ${kind}, ${what}`;

          yield* patched(
            target,
            keys,
            patch,
            Effect.gen(function* () {
              const after = fresh();

              for (const [when, write] of [
                ["made before", before],
                ["made after", after],
              ] as const) {
                const place = `${label}, ${when}`;

                expect(yield* check(place, () => [Option.some(write), still]), `${place}: carried out at`).toEqual(
                  home,
                );
                holdsShape(place, write, klass);
              }
            }),
          );
        }
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// GC0 to GC9: a host commit on GitHub, over the fake Git Data API
// ---------------------------------------------------------------------------------------------------------

// GC0. Plant: leave the `hostCommits` call out (the tally below red); give a replaced file 100644 (H1 (b) red); PATCH with no lease
// read (H2 (j) red); send utf-8 blobs (H1 (f) red); keep a folder left empty (H1 (d) red).
CodeHostTest.hostCommits("github commits", commitSubject, { runs: 100, timeout: 60_000 });

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("GC0 scenario: the shared host commit laws ran to their end on GitHub", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(CodeHostTest.lawsRun("github commits"), "every host commit law ran to its end on /github").toEqual(
    CodeHostTest.COMMIT_LAWS.toSorted(),
  );
});

const COMMIT_FIELDS = ["id", "path", "holds", "ref", "other"] as const;

/** What a commit gave: the word for a commit, or its failure's tag and the fields a law reads. */
const told = (answer: Result.Result<unknown, { readonly _tag: string }>): unknown =>
  Result.isSuccess(answer)
    ? "a commit"
    : {
        _tag: answer.failure._tag,
        ...Object.fromEntries(
          COMMIT_FIELDS.flatMap((key) =>
            Predicate.hasProperty(answer.failure, key) ? [[key, answer.failure[key]] as const] : [],
          ),
        ),
      };

const tagOf = (answer: Result.Result<unknown, { readonly _tag: string }>): string =>
  Result.isSuccess(answer) ? "a commit" : answer.failure._tag;

/** The steps a run sent, in order. */
const stepsOf = (requests: ReadonlyArray<GitHub.Request>) =>
  requests.map((request) => stepOf(request) ?? request.route);

const writesOf = (requests: ReadonlyArray<GitHub.Request>) =>
  stepsOf(requests).filter((step) => (WRITES as ReadonlyArray<string>).includes(step));

const Loose = Schema.Record(Schema.String, Schema.Unknown);

const looseBody = (request: GitHub.Request | undefined): Readonly<Record<string, unknown>> =>
  Option.getOrElse(Schema.decodeUnknownOption(Loose)(request?.body), (): Readonly<Record<string, unknown>> => ({}));

const PostedEntry = Schema.Struct({
  path: Schema.String,
  mode: Schema.Literals(["100644", "100755", "120000", "040000", "160000"]),
  type: Schema.Literals(["blob", "tree", "commit"]),
  sha: Schema.String,
});

const PostedTree = Schema.Struct({ tree: Schema.Array(PostedEntry) });

const bytesKey = (bytes: Uint8Array): string => [...bytes].join(",");

/** The shape of a made commit's requests: the parent, its folders, blobs, folders, the commit, then the lease read and the ref write. */
const MADE = /^commit( tree)+( blob)*( postTree)* postCommit( ref patch| (matching)+ postRef)$/u;

// GC1. Plant: read the ref first, before the blobs; send `base_tree` with a `null` sha for removed files; send `author`; encode the ref
// with `/` kept.
it.effect.prop(
  "GC1 what a commit sends: each made ask of (c1) and (c6) sends exactly the requests of the shape in order, reads each folder along its paths once, posts blobs as base64 of the exact bytes and folders deepest first as whole lists with no base_tree and no null, posts the commit with the message byte for byte, the one parent and no author or committer, reads the branch right before the ref write, PATCHes with force false, and names the branch in {ref} as encodeURIComponent writes it",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);

      for (const { label, ask } of world.made) {
        const { answer, after } = yield* runCommit(start, ask);
        const sent = after.sent;
        const steps = stepsOf(sent);
        const made = Result.getOrUndefined(answer);
        const { branch, parent } = ask.on;

        expect(told(answer), `${label}: a commit`).toBe("a commit");
        expect(steps.join(" "), `${label}: the requests of the shape, in order`).toMatch(MADE);
        expect(sent[0]?.params["commit_sha"], `${label}: first the parent`).toBe(parent);

        const reads = sent.filter((request) => stepOf(request) === "tree").map((request) => request.params["tree_sha"]);
        expect(reads.toSorted(), `${label}: each folder along the paths, each once`).toEqual(
          [...foldersAlong(start, ask.repository, parent, [...ask.changes.keys()])].toSorted(),
        );

        const blobs = sent.filter((request) => stepOf(request) === "blob").map(looseBody);
        expect(
          blobs.map((body) => Object.keys(body).toSorted()),
          `${label}: each blob holds its content and encoding only`,
        ).toEqual(blobs.map(() => ["content", "encoding"]));
        expect(
          blobs.map((body) => body["encoding"]),
          `${label}: every blob base64`,
        ).toEqual(blobs.map(() => "base64"));
        expect(
          new Set(
            blobs.map((body) =>
              bytesKey(Result.getOrElse(Base64.decode(String(body["content"])), () => new Uint8Array([1, 2, 3]))),
            ),
          ),
          `${label}: the blobs are the exact bytes of the new contents`,
        ).toEqual(
          new Set([...ask.changes.values()].flatMap((change) => (change === "absent" ? [] : [bytesKey(change)]))),
        );

        const trees = sent.filter((request) => stepOf(request) === "postTree");
        const held = heldTrees(start, ask.repository);
        const posted: Array<string> = [];

        for (const request of trees) {
          const body = looseBody(request);
          const decoded = Schema.decodeUnknownOption(PostedTree)(body);

          expect(Object.keys(body), `${label}: a folder post holds its whole list and no base_tree`).toEqual(["tree"]);
          expect(Option.isSome(decoded), `${label}: every entry has a path, a mode, a type and a sha, none null`).toBe(
            true,
          );

          const entries = Option.match(decoded, { onNone: () => [], onSome: (each) => each.tree });

          expect(
            entries.filter((entry) => entry.path.includes("/")),
            `${label}: each entry is one name`,
          ).toEqual([]);
          expect(
            entries.filter((entry) => entry.type === "tree" && !posted.includes(entry.sha) && !held.has(entry.sha)),
            `${label}: deepest first: a folder names only folders posted before it or held by the parent`,
          ).toEqual([]);

          posted.push(treeId(after, entries) ?? "");
        }

        const committed = sent.find((request) => stepOf(request) === "postCommit");
        const body = looseBody(committed);

        expect(Object.keys(body).toSorted(), `${label}: the commit holds no author or committer`).toEqual([
          "message",
          "parents",
          "tree",
        ]);
        expect(body["message"], `${label}: the message, byte for byte`).toBe(ask.message);
        expect(body["parents"], `${label}: the one parent`).toEqual([parent]);
        expect(body["tree"], `${label}: the root folder posted last`).toBe(posted.at(-1));

        const write = sent.at(-1);
        const lease = sent.at(-2);
        const ref = `heads/${branch}`;

        if (ask.on._tag === "OnBranch") {
          expect(stepOf(lease), `${label}: the lease read right before the PATCH`).toBe("ref");
          expect(lease?.path.endsWith(`/git/ref/${encodeURIComponent(ref)}`), `${label}: {ref} encoded`).toBe(true);
          expect(write?.path.endsWith(`/git/refs/${encodeURIComponent(ref)}`), `${label}: {ref} encoded`).toBe(true);
          expect(write?.body, `${label}: the PATCH moves by a fast-forward only`).toEqual({ sha: made, force: false });
        } else {
          const top = branch.split("/")[0] ?? branch;

          expect(stepOf(lease), `${label}: the lease read right before the POST`).toBe("matching");
          expect(
            lease?.path.endsWith(`/git/matching-refs/${encodeURIComponent(`heads/${top}`)}`),
            `${label}: {ref} is the first part, encoded`,
          ).toBe(true);
          expect(write?.body, `${label}: the POST makes the branch at the new commit`).toEqual({
            ref: `refs/heads/${branch}`,
            sha: made,
          });
        }
      }
    }),
  RUNS,
);

// GC2. Plant: post the commit, then compare folders; post a folder for an unchanged one.
it.effect.prop(
  "GC2 no change writes nothing: the empty edit sends only the parent and folder reads, a file replaced with its own bytes posts only the blob it compares, and absent on nothing alone posts nothing; each fails NoChange",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const allowed: Readonly<Record<string, ReadonlyArray<string>>> = {
        "(i) the empty edit": [],
        "(i) a file replaced with its own bytes": ["blob"],
        "(e) absent on nothing, alone": [],
      };

      expect(world.core.asks.noChange.map((each) => each.label).toSorted(), "every class of no change").toEqual(
        Object.keys(allowed).toSorted(),
      );

      for (const { label, ask } of world.core.asks.noChange) {
        const { answer, after } = yield* runCommit(start, ask);

        expect(told(answer), `${label}: NoChange`).toEqual({ _tag: "NoChange" });
        expect(stepsOf(after.sent)[0], `${label}: the parent first`).toBe("commit");
        expect([...new Set(writesOf(after.sent))], `${label}: no write but the blobs it needs to compare`).toEqual(
          allowed[label],
        );
      }

      const empty = world.core.asks.noChange.find((each) => each.ask.changes.size === 0);
      const seen = empty === undefined ? undefined : yield* runCommit(start, empty.ask);

      expect(
        [...new Set(stepsOf(seen?.after.sent ?? []))].filter((step) => step !== "commit" && step !== "tree"),
        "the empty edit sends only the parent and folder reads",
      ).toEqual([]);
    }),
  RUNS,
);

// GC3. Plant: post the blobs before `check`.
it.effect.prop(
  "GC3 refused before any write: an unknown parent, each NotAFile and each PathInTheWay of the world fails with its error and sends no POST or PATCH at all",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { asks, cf } = world.core;
      const cases = [
        { label: "(n) a parent of the fork only", ask: asks.unknownParent, failure: { _tag: "NoSuchCommit", id: cf } },
        ...asks.notAFile.map((each) => ({
          ...each,
          failure: { _tag: "NotAFile", path: each.path, holds: each.holds },
        })),
        ...asks.pathInTheWay.map((each) => ({
          ...each,
          failure: { _tag: "PathInTheWay", path: each.path, other: each.other },
        })),
      ];

      for (const { label, ask, failure } of cases) {
        const { answer, after } = yield* runCommit(start, ask);

        expect(told(answer), `${label}: its failure`).toEqual(failure);
        expect(
          after.sent.filter((request) => request.method !== "GET").map((request) => request.route),
          `${label}: no POST or PATCH`,
        ).toEqual([]);
      }
    }),
  RUNS,
);

// GC4. Plant: send `force: true` (a forced move goes through); map every 422 at the ref step to `RefMoved`; read a failed read after a
// 422 as nothing there.
it.effect.prop(
  "GC4 the race: a person's push of a child of the parent right before the PATCH gives RefMoved and keeps their commit, the asked new branch made right before the POST gives RefMoved, a branch made in its way gives RefInTheWay, a 422 with nothing moved gives HostRefused, a read after a 422 that fails gives that read's error, and no other ref moved",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { repository } = world.core;

      for (const race of world.races) {
        const { answer, after } = yield* runCommit(race.set(start), race.ask);
        const refs = refsOf(after, repository);
        const before = refsOf(start, repository);

        expect(told(answer), `${race.label}: its failure`).toEqual(race.expected);

        for (const [ref, at] of Option.toArray(race.kept)) {
          const kept = at(after);

          expect(kept, `${race.label}: the person's ref is there`).toBeDefined();
          expect(commitOf(after, repository, kept ?? "")?.message, `${race.label}: at the person's commit`).toBe(
            "a person's commit\n",
          );
          expect(
            [...refs].filter(([name]) => name !== ref),
            `${race.label}: no other ref moved`,
          ).toEqual([...before].filter(([name]) => name !== ref));
        }

        if (Option.isNone(race.kept)) {
          expect([...refs], `${race.label}: no ref moved`).toEqual([...before]);
        }
      }
    }),
  RUNS,
);

const STEP_RUNS = { arbitrary: { runs: 25, seed: SEED }, timeout: 120_000 };

/** The client failure an error holds as its hidden cause, if any. */
const hiddenCause = (failure: unknown): unknown =>
  Predicate.hasProperty(failure, "cause") && Redacted.isRedacted(failure.cause)
    ? Redacted.value(failure.cause)
    : undefined;

// GC5. Plant: use `writeError` for the blob post (5xx red); use the read mapping at the PATCH (5xx red); drop the cause.
it.effect.prop(
  "GC5 each failure at each step: every client failure at each read, object and ref step gives the error of the plan's table, a read or object step never gives WriteMayHaveApplied, no later step is sent after it, and each error made from it holds that very failure as its hidden cause",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);

      for (const each of world.steps) {
        const route = ROUTES[each.step];
        const ok =
          each.step === "blob" || each.step === "postTree" || each.step === "postCommit" || each.step === "postRef"
            ? 201
            : 200;
        const { answer, after } = yield* runCommit(
          start,
          each.ask,
          gitDataFailingAt(start, route, each.failure.answers(route, ok)),
        );

        expect(tagOf(answer), `${each.label}: the error of the table`).toBe(each.expected);

        if (each.kind !== "ref") {
          expect(tagOf(answer), `${each.label}: nothing anyone can reach changed`).not.toBe("WriteMayHaveApplied");
        }

        expect(
          stepsOf(after.sent).filter((step) => (ORDER[step as keyof typeof ORDER] ?? 99) > ORDER[each.step]),
          `${each.label}: no later step is sent`,
        ).toEqual([]);

        if (
          Result.isFailure(answer) &&
          ["HostUnavailable", "HostRefused", "WriteMayHaveApplied"].includes(answer.failure._tag)
        ) {
          const cause = hiddenCause(answer.failure);

          expect(
            Predicate.isTagged(cause, "GitHubError") || Predicate.isTagged(cause, "RateLimited"),
            `${each.label}: the error holds the client's failure`,
          ).toBe(true);
          expect(
            Predicate.hasProperty(cause, "operation") ? cause.operation : undefined,
            `${each.label}: that very one`,
          ).toBe(route);
        }
      }
    }),
  STEP_RUNS,
);

// GC6. Plant: read an unknown mode as a file; trust the PATCH's answer without its sha; take a branch read of another name; take a
// matching-refs answer outside the asked first part.
it.effect.prop(
  "GC6 answers refused on this side: a folder entry of an unknown mode, a cut folder, a name with a /, a sha256 tree id, a parent answer of another commit, a branch read of another branch and a matching-refs page outside the asked first part give HostUnavailable, a ref write answered at another commit gives WriteMayHaveApplied, never a commit",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);

      for (const each of world.refused) {
        const { answer, after } = yield* runCommit(
          { ...start, edits: new Map([[ROUTES[each.step], each.edit]]) },
          each.ask,
        );

        expect(tagOf(answer), `${each.label}: refused`).toBe(each.expected);

        if (each.expected === "HostUnavailable") {
          expect(
            writesOf(after.sent).filter((step) => step === "patch" || step === "postRef"),
            `${each.label}: no ref write`,
          ).toEqual([]);
        }
      }
    }),
  RUNS,
);

// GC7. Plant: map `160000` to `file`.
it.effect.prop(
  "GC7 a submodule: replacing it, removing it or a path through it fails NotAFile with what it holds and sends no write, and a change beside it keeps it in the new root with its id and mode",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const { repository, c1 } = world.core;
      const { name, sha } = world.submodule;
      const start = withSubmodule(repository, c1, name, sha)(seededData(world.seed));

      for (const { label, ask } of world.submodule.refused) {
        const { answer, after } = yield* runCommit(start, ask);

        expect(told(answer), `${label}: NotAFile`).toEqual({ _tag: "NotAFile", path: name, holds: "submodule" });
        expect(writesOf(after.sent), `${label}: no write`).toEqual([]);
      }

      const { label, ask } = world.submodule.passed;
      const { answer, after } = yield* runCommit(start, ask);

      expect(told(answer), `${label}: a commit`).toBe("a commit");
      expect(
        rootOf(
          after,
          repository,
          Result.getOrElse(answer, () => ""),
        ).find((each) => each.path === name),
        `${label}: the submodule is kept, its id and mode as they were`,
      ).toEqual({ path: name, mode: "160000", type: "commit", sha });
    }),
  RUNS,
);

// GC8. Plant: count `tryx` for `try` (no `/` in the test); read only page one.
it.effect.prop(
  "GC8 in the way over pages: a new branch names the first branch in its way by code points though it is on the second page, never a name that only starts with the same text, and a new branch only such names share text with is made",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { inTheWay, clear } = world.paging;

      const blocked = yield* runCommit(start, inTheWay.ask);

      expect(told(blocked.answer), `${inTheWay.label}: RefInTheWay`).toEqual({
        _tag: "RefInTheWay",
        ref: `refs/heads/${inTheWay.ask.on.branch}`,
        other: `refs/heads/${inTheWay.other}`,
      });
      expect(
        stepsOf(blocked.after.sent).filter((step) => step === "matching").length,
        `${inTheWay.label}: every page was read`,
      ).toBeGreaterThan(1);
      expect(
        writesOf(blocked.after.sent).filter((step) => step === "postRef"),
        `${inTheWay.label}: no branch made`,
      ).toEqual([]);

      const made = yield* runCommit(start, clear.ask);

      expect(told(made.answer), `${clear.label}: a commit`).toBe("a commit");
      expect(
        refsOf(made.after, world.core.repository).get(`refs/heads/${clear.ask.on.branch}`),
        `${clear.label}: made`,
      ).toBe(Result.getOrUndefined(made.answer));
    }),
  RUNS,
);

// GC9. Plant: prune only the deepest folder.
it.effect.prop(
  "GC9 folders left empty: removing every file of a folder two deep makes a commit with neither folder, and every other entry of the root keeps its id and mode",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { repository, c1 } = world.core;
      const { label, ask, folders } = world.emptied;
      const [top = ""] = folders;

      const { answer, after } = yield* runCommit(start, ask);

      expect(told(answer), `${label}: a commit`).toBe("a commit");
      expect(
        rootOf(
          after,
          repository,
          Result.getOrElse(answer, () => ""),
        ),
        `${label}: the root is the parent's without the folder, every other entry as it was`,
      ).toEqual(rootOf(start, repository, c1).filter((each) => each.path !== top));
      expect(
        [
          ...filesAt(
            after,
            repository,
            Result.getOrElse(answer, () => ""),
          ).keys(),
        ].filter((path) => folders.some((folder) => path.startsWith(`${folder}/`))),
        `${label}: no file is left in either folder`,
      ).toEqual([]);
    }),
  RUNS,
);
