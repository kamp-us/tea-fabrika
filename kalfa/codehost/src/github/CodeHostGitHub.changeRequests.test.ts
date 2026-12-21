import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Option, Redacted, Result, Layer } from "effect";
import { TestClock } from "effect/testing";

import { changeScene, changeWorld } from "../ChangeRequest.test-support.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import {
  changeId,
  failureWord,
  path,
  SEED,
  shown,
  traced,
  withMost,
} from "../CodeHost.test-support.ts";
import type * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import type * as Errors from "../Errors.ts";
import { ChangeRequests } from "../index.ts";
import { changeRequestSubject } from "./ChangeRequestSubject.test-support.ts";
import {
  asked,
  failingAt,
  NEVER_WAIT,
  OnePull,
  onePull,
  PostAComment,
  raw,
  recorded,
  sent,
  toPull,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf, GRANT_SECRET } from "./Grants.test-support.ts";
import { ClosePull, PostPull } from "./Routes.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const subject = "GitHub default layer";
CodeHostTest.changeRequests(subject, changeRequestSubject, {
  runs: RUNS.arbitrary.runs,
  timeout: RUNS.timeout,
});
it("G11 scenario: GitHub runs every shared change request law", () => {
  expect(CodeHostTest.lawsRun(subject)).toEqual([...CodeHostTest.CHANGE_REQUEST_LAWS].toSorted());
});

const CREATE = PostPull.route;
const CLOSE = ClosePull.route;
const GET = OnePull.route;
const NOTE = PostAComment.route;

const word = (result: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(result) ? failureWord(result.failure) : "answers";

it.effect.prop(
  "G8/G9 granted open and close check action, target and expiry and use only the grant token",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const { repository } = world;
      const [ask] = world.asks;
      const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
      const openGrant = yield* grantOf(repository, ["open"], expires);
      const closeGrant = yield* grantOf(repository, ["close"], expires);
      const closed = new ChangeRequest.Closed({ ...world.draft, _tag: "Closed" });
      const replies = [
        raw(CREATE, 201, JSON.stringify(toPull(world.draft))),
        onePull(toPull(world.draft)),
        raw(CLOSE, 200, JSON.stringify(toPull(closed))),
        GitHubTest.answer(
          PostAComment,
          () => ({ id: 4, html_url: "https://example.test/comment" }),
          { status: 201 },
        ),
      ];
      const open = (target = repository) => ChangeRequests.open(target, ask);
      const close = (target = repository) =>
        ChangeRequests.close(changeId(target, world.draft.id.number), world.note);
      const cases = [
        { grant: openGrant, call: open(), outcome: "answers", routes: [CREATE], span: "open" },
        {
          grant: closeGrant,
          call: close(),
          outcome: "answers",
          routes: [GET, CLOSE, NOTE],
          span: "close",
        },
        { grant: closeGrant, call: open(), outcome: "HostRefused grant", routes: [], span: "open" },
        {
          grant: openGrant,
          call: close(),
          outcome: "HostRefused grant",
          routes: [],
          span: "close",
        },
        ...[world.other, path(repository.toUpperCase())].flatMap((target) => [
          {
            grant: openGrant,
            call: open(target),
            outcome: "HostRefused grant",
            routes: [],
            span: "open",
          },
          {
            grant: closeGrant,
            call: close(target),
            outcome: "HostRefused grant",
            routes: [],
            span: "close",
          },
        ]),
        {
          grant: openGrant,
          call: open(),
          outcome: "HostRefused expired",
          routes: [],
          span: "open",
        },
        {
          grant: closeGrant,
          call: close(),
          outcome: "HostRefused expired",
          routes: [],
          span: "close",
        },
      ];
      for (const each of cases) {
        if (each.outcome === "HostRefused expired")
          yield* TestClock.setTime(DateTime.toEpochMillis(expires));
        const result = yield* Effect.gen(function* () {
          const trace = yield* traced(
            Effect.result(
              Effect.asVoid<
                ChangeRequest.ChangeRequest,
                Errors.OpenError | Errors.CloseError,
                CodeHost.OpenWriter | CodeHost.CloseWriter
              >(each.call),
            ),
          );
          return { ...trace, requests: yield* sent };
        }).pipe(
          Effect.provide(
            CodeHostGitHub.granted(each.grant, withMost(10)).pipe(
              Layer.provideMerge(recorded(GitHubTest.layer(replies, NEVER_WAIT))),
            ),
          ),
        );
        expect(word(result.answer)).toBe(each.outcome);
        expect(result.requests.map(({ route }) => route)).toEqual(each.routes);
        for (const request of result.requests) {
          expect(asked(request)).toBe(repository);
          expect(request.auth._tag).toBe("Token");
          if (request.auth._tag === "Token")
            expect(Redacted.value(request.auth.token)).toBe(GRANT_SECRET);
        }
        const posted = result.requests.find(({ route }) => route === NOTE);
        if (posted !== undefined) expect(posted.body).toEqual({ body: world.note });
        const publicSpans = result.spans.filter((span) => span.name.startsWith("codehost."));
        expect(publicSpans.map((span) => span.name)).toEqual([`codehost.${each.span}`]);
        const [span] = publicSpans;
        expect(span?.status._tag).toBe("Ended");
        if (each.outcome === "answers") {
          expect(span?.attributes.get("vcs.change.id")).toBe(String(world.draft.id.number));
          expect(span?.attributes.get("vcs.change.state")).toBe(
            each.span === "open" ? "wip" : "closed",
          );
        }
        for (const traced of result.spans) {
          expect(shown(traced).join(" ")).not.toContain(world.marker);
          expect(shown(traced).join(" ")).not.toContain(GRANT_SECRET);
        }
      }
    }),
  RUNS,
);

it.effect.prop(
  "G2 public open preserves definite refusals without probing Contents and verifies the returned draft tag",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const { repository } = world;
      const local = world.asks[0];
      const ask = new ChangeRequest.OpenAsk({
        ...local,
        source: { ...local.source, repository: path(`${repository.split("/")[0]}/fork`) },
      });
      const fork = new ChangeRequest.Open({
        ...world.draft,
        _tag: "Open",
        source: new ChangeRequest.SourceBranch({
          ...world.draft.source,
          repository: Option.some(ask.source.repository),
        }),
      });
      const invalidField = (field: "head" | "base", code: string) =>
        raw(
          CREATE,
          422,
          JSON.stringify({
            message: "Validation Failed",
            errors: [{ resource: "PullRequest", field, code }],
          }),
        );
      const grant = yield* grantOf(
        repository,
        ["open", "close"],
        DateTime.add(yield* DateTime.now, { seconds: 1 }),
      );
      for (const [reply, expected] of [
        [invalidField("head", "invalid"), "HostRefused denied"],
        [invalidField("base", "invalid"), "HostRefused denied"],
        ...["Head", "Base"].map(
          (part) =>
            [
              raw(
                CREATE,
                422,
                JSON.stringify({
                  message: "Validation Failed",
                  errors: [
                    {
                      resource: "PullRequest",
                      code: "custom",
                      message: `${part} sha can't be blank`,
                    },
                  ],
                }),
              ),
              "HostRefused denied",
            ] as const,
        ),
        [invalidField("head", "missing"), "NoSuchBranch"],
        [invalidField("base", "missing"), "NoSuchBranch"],
        [raw(CREATE, 201, JSON.stringify(toPull(fork))), "WriteMayHaveApplied"],
      ] as const) {
        const result = yield* Effect.gen(function* () {
          const answer = yield* Effect.result(ChangeRequests.open(repository, ask));
          return { answer, requests: yield* sent };
        }).pipe(
          Effect.provide(
            CodeHostGitHub.granted(grant, withMost(10)).pipe(
              Layer.provideMerge(recorded(GitHubTest.layer([reply], NEVER_WAIT))),
            ),
          ),
        );
        expect(word(result.answer)).toBe(expected);
        expect(result.requests.map(({ route }) => route)).toEqual([CREATE]);
        const failure = Result.getFailure(result.answer);
        expect(Option.isSome(failure) && Redacted.isRedacted(failure.value.cause)).toBe(true);
      }
    }),
  RUNS,
);

// L13 on GitHub. Plant: send the note through the combined close, so the pull is read and patched; drop the grant check; map a 404 to
// `HostRefused`; take a reply that is not GitHub's 201 as posted.
it.effect.prop(
  "L13 GitHub: a close note sends one note POST with the note as its body, byte for byte, and never reads or patches the pull, only under a close grant for its repository; a 404 is NoSuchChangeRequest, a lost or unreadable reply may have applied, and other failures map as a comment's do",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const { repository } = world;
      const number = world.draft.id.number;
      const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
      const grants = {
        close: yield* grantOf(repository, ["close"], expires),
        comment: yield* grantOf(repository, ["comment"], expires),
        open: yield* grantOf(repository, ["open"], expires),
        read: yield* grantOf(repository, ["read"], expires),
      };
      const posted = GitHubTest.answer(
        PostAComment,
        () => ({ id: 4, html_url: "https://example.test/comment" }),
        { status: 201 },
      );
      const lost = (mayHaveApplied: boolean) =>
        failingAt(
          NOTE,
          new GitHub.Unavailable({ mayHaveApplied, cause: new Error(world.marker) }),
          [],
        );
      const replies = (reply: GitHubTest.Answer) => GitHubTest.layer([reply], NEVER_WAIT);
      const cases: ReadonlyArray<{
        readonly grant: keyof typeof grants;
        readonly target?: typeof repository;
        readonly github: Layer.Layer<GitHub.GitHub>;
        readonly outcome: string;
        readonly sends: boolean;
      }> = [
        { grant: "close", github: replies(posted), outcome: "answers", sends: true },
        {
          grant: "close",
          github: replies(raw(NOTE, 404, "{}")),
          outcome: "NoSuchChangeRequest",
          sends: true,
        },
        ...[500, 502, 503].map((status) => ({
          grant: "close" as const,
          github: replies(raw(NOTE, status, "{}")),
          outcome: "WriteMayHaveApplied",
          sends: true,
        })),
        {
          grant: "close",
          github: replies(raw(NOTE, 307, "{}", { location: "https://example.test/elsewhere" })),
          outcome: "WriteMayHaveApplied",
          sends: true,
        },
        {
          grant: "close",
          github: replies(raw(NOTE, 201, "{")),
          outcome: "WriteMayHaveApplied",
          sends: true,
        },
        {
          grant: "close",
          github: replies(
            raw(NOTE, 200, JSON.stringify({ id: 4, html_url: "https://example.test/comment" })),
          ),
          outcome: "WriteMayHaveApplied",
          sends: true,
        },
        { grant: "close", github: lost(true), outcome: "WriteMayHaveApplied", sends: true },
        { grant: "close", github: lost(false), outcome: "HostUnavailable", sends: true },
        ...[403, 410, 422].map((status) => ({
          grant: "close" as const,
          github: replies(raw(NOTE, status, "{}")),
          outcome: "HostRefused denied",
          sends: true,
        })),
        {
          grant: "close",
          github: replies(raw(NOTE, 401, "{}")),
          outcome: "HostRefused login",
          sends: true,
        },
        {
          grant: "close",
          github: replies(raw(NOTE, 403, "{}", { "retry-after": "100" })),
          outcome: "HostUnavailable",
          sends: true,
        },
        ...(["comment", "open", "read"] as const).map((grant) => ({
          grant,
          github: replies(posted),
          outcome: "HostRefused grant",
          sends: false,
        })),
        ...[world.other, path(repository.toUpperCase())].map((target) => ({
          grant: "close" as const,
          target,
          github: replies(posted),
          outcome: "HostRefused grant",
          sends: false,
        })),
      ];

      for (const each of cases) {
        const id = changeId(each.target ?? repository, number);
        const result = yield* Effect.gen(function* () {
          const trace = yield* traced(Effect.result(ChangeRequests.noteClose(id, world.note)));
          return { ...trace, requests: yield* sent };
        }).pipe(
          Effect.provide(
            CodeHostGitHub.granted(grants[each.grant], withMost(10)).pipe(
              Layer.provideMerge(recorded(each.github)),
            ),
          ),
        );
        const label = `${each.grant} ${each.outcome}`;
        expect(word(result.answer), label).toBe(each.outcome);
        if (each.outcome === "NoSuchChangeRequest")
          expect(Result.getFailure(result.answer)).toMatchObject({ value: { id } });
        expect(
          result.requests.map(({ route }) => route),
          `${label}: one note POST, no read, no PATCH`,
        ).toEqual(each.sends ? [NOTE] : []);
        for (const request of result.requests) {
          expect(asked(request)).toBe(repository);
          expect(request.params["issue_number"]).toBe(String(number));
          expect(request.body).toEqual({ body: world.note });
          expect(request.auth._tag).toBe("Token");
          if (request.auth._tag === "Token")
            expect(Redacted.value(request.auth.token)).toBe(GRANT_SECRET);
        }
        const publicSpans = result.spans.filter((span) => span.name.startsWith("codehost."));
        expect(publicSpans.map((span) => span.name)).toEqual(["codehost.closeNote"]);
        for (const span of result.spans) {
          expect(shown(span).join(" ")).not.toContain(world.marker);
          expect(shown(span).join(" ")).not.toContain(GRANT_SECRET);
        }
      }
    }),
  RUNS,
);
