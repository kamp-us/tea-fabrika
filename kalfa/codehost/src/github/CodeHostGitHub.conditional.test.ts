// D7 and D8: every repeat of a watch, and of a listener's `Subject.read`, goes conditional through the live client. `CodeHostGitHub.layer` runs over `GitHubLive.layer` with a
// synthetic token, whose HTTP client is a stand-in `fetch`: it gives each page an ETag, keeps the `If-None-Match` of each request,
// and answers 304 when that is the page's ETag now. No request leaves the process.
import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Duration,
  Effect,
  Layer,
  Option,
  PubSub,
  Redacted,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import * as ChangeRequest from "../ChangeRequest.ts";
import { between, finished, SEED, turns, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { Read } from "../Read.ts";
import { reviewCheckScene } from "../ReviewCheck.test-support.ts";
import * as Subject from "../Subject.ts";
import { toPull } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { deliver } from "./Deliveries.test-support.ts";
import { reviewRow, runRow, statusAt, statusPage } from "./ReviewChecks.test-support.ts";

type World = typeof reviewCheckScene extends Arbitrary.Arbitrary<infer A> ? A : never;

const API = "https://api.github.com";
const settings: GitHubSettings.Values = {
  apiUrl: Schema.decodeUnknownSync(GitHubSettings.ApiUrl)(API),
  webUrl: Schema.decodeUnknownSync(GitHubSettings.WebUrl)("https://github.com"),
  pollInterval: Schema.decodeUnknownSync(GitHubSettings.PollInterval)("30 seconds"),
  redirects: Schema.decodeUnknownSync(GitHubSettings.Redirects)(0),
  longestWait: Schema.decodeUnknownSync(GitHubSettings.LongestWait)("0 seconds"),
  rememberedAnswers: GitHubSettings.RememberedAnswers.make(500),
};
const every = Duration.seconds(30);

/** One GET the stand-in read: its page, and the tag it came with. */
interface Asked {
  readonly page: string;
  readonly ifNoneMatch: string | null;
}

/** What the stand-in holds: each page's version, the tag it gave each page last, and every GET it read. */
interface Host {
  readonly versions: Map<string, number>;
  readonly given: Map<string, string>;
  readonly asked: Array<Asked>;
}

/** A page's key: its path and page number. */
const pageOf = (url: URL) =>
  `${decodeURIComponent(url.pathname)}#${url.searchParams.get("page") ?? "1"}`;

/**
 * (g) A stand-in `fetch` for a world: each list route has `pages` pages of one item; each page's body and tag follow its version, and
 * the weak page's tag is `W/"..."`.
 */
const standIn = (
  world: World,
  row: ChangeRequest.Draft,
  pages: number,
  weak: number,
  host: Host,
) => {
  const repository = world.repository;
  const tag = (page: string, version: number, index: number) =>
    index === weak
      ? `W/"${encodeURIComponent(page)}-${version}"`
      : `"${encodeURIComponent(page)}-${version}"`;
  const bodyOf = (url: URL, version: number): unknown => {
    const path = decodeURIComponent(url.pathname).replace(`/repos/${repository}`, "");
    const page = Number(url.searchParams.get("page") ?? "1");
    const titled = (number: number) =>
      toPull(
        new ChangeRequest.Draft({
          ...row,
          id: new ChangeRequest.ChangeRequestId({
            repository,
            number: ChangeRequest.ChangeNumber.make(number),
          }),
          title: `${world.marker} v${version}`,
        }),
      );
    if (path === `/pulls/${world.id.number}`) return titled(world.id.number);
    if (path === "/pulls") return [titled(world.id.number + page - 1)];
    if (path === `/pulls/${world.id.number}/reviews`)
      return [reviewRow(version % 2 === 0 ? world.approval : world.request, page)];
    if (path === `/commits/${world.head}/status`)
      return statusPage(world.head, statusAt("ci", version % 2 === 0 ? "pending" : "success"));
    if (path === `/commits/${world.head}/check-runs`)
      return {
        total_count: pages,
        check_runs: [
          runRow(
            world.head,
            `run-${page}`,
            "completed",
            version % 2 === 0 ? "success" : "failure",
            "2024-01-01T10:00:00Z",
            "2024-01-01T09:00:00Z",
            page,
          ),
        ],
      };
    return undefined;
  };
  const paged = (url: URL) =>
    !decodeURIComponent(url.pathname).endsWith("/status") &&
    !/\/pulls\/\d+$/u.test(decodeURIComponent(url.pathname));
  const fetch: typeof globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const page = pageOf(url);
    const ifNoneMatch = request.headers.get("if-none-match");
    host.asked.push({ page, ifNoneMatch });
    const version = host.versions.get(page) ?? 0;
    host.versions.set(page, version);
    const index = [...host.versions.keys()].indexOf(page);
    const etag = tag(page, version, index);
    if (ifNoneMatch === etag)
      return Promise.resolve(new Response(null, { status: 304, headers: { etag } }));
    const body = bodyOf(url, version);
    if (body === undefined)
      return Promise.resolve(new Response('{"message":"Not Found"}', { status: 404 }));
    host.given.set(page, etag);
    const number = Number(url.searchParams.get("page") ?? "1");
    const next = new URL(url);
    next.searchParams.set("page", String(number + 1));
    const link = paged(url) && number < pages ? { link: `<${next.toString()}>; rel="next"` } : {};
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", etag, ...link },
      }),
    );
  };
  return fetch;
};

/** The layer under test over the live client and the stand-in, with deliveries from `source`. */
const live = (fetch: typeof globalThis.fetch, source: PubSub.PubSub<CodeHostGitHub.Delivery>) =>
  CodeHostGitHub.layer(withMost(10), { deliveries: Stream.fromPubSub(source) }).pipe(
    Layer.provide(
      GitHubLive.layer({
        login: new GitHub.Login.Token({ token: Redacted.make("ghp_mock") }),
        settings,
      }).pipe(Layer.provide(FetchHttpClient.layer)),
    ),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );

const watch = <A>(read: Read<A>) =>
  Stream.unwrap(CodeHost.CodeHost.useSync((host) => host.watch(read)));

// D7. Plant: send the adapter's reads with `singleAttempt: true`, so none is remembered; put a value that changes on each read in a list
// query (a new `per_page` each time).
it.effect.prop(
  "D7 every repeat goes conditional through the live client: a timed and a woken repeat send on each GET the tag it last got, GitHub's 304 gives nothing new and marks each call a remembered answer, and a changed page brings the new answer",
  {
    world: reviewCheckScene,
    pages: between(1, 3),
    weak: between(0, 3),
    changed: between(0, 3),
    into: between(1, 999),
  },
  ({ world, pages, weak, changed, into }) =>
    Effect.gen(function* () {
      const first = world.seed.changeRequests.find(Schema.is(ChangeRequest.Draft));
      if (first === undefined) return yield* Effect.die("the world holds a draft");
      const row = new ChangeRequest.Draft({ ...first, id: world.id });
      const r = world.repository;
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly read: Read<unknown>;
        readonly delivery: CodeHostGitHub.Delivery;
      }> = [
        {
          label: "changeRequest",
          read: Read.changeRequest(world.id),
          delivery: deliver.pullRequest("d", r, world.id.number),
        },
        {
          label: "changeRequests",
          read: Read.changeRequests(r, new ChangeRequest.Filter({})),
          delivery: deliver.pullRequest("d", r, world.id.number),
        },
        {
          label: "reviews",
          read: Read.reviews(world.id),
          delivery: deliver.review("d", r, world.id.number),
        },
        {
          label: "checks",
          read: Read.checks(r, world.head),
          delivery: deliver.status("d", r, world.head),
        },
      ];
      for (const { label, read, delivery } of cases) {
        const host: Host = { versions: new Map(), given: new Map(), asked: [] };
        const spans: Array<Tracer.Span> = [];
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
        const source = yield* PubSub.unbounded<CodeHostGitHub.Delivery>();
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* turns;
            const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
            const [opening] = yield* pull;
            expect(
              host.asked.every((each) => each.ifNoneMatch === null),
              `${label}: the first read sends no tag`,
            ).toBe(true);
            const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
            /** A repeat: every GET carries the tag its page last got, every answer is 304, and each call is a remembered answer. */
            const repeated = (kind: string, move: Effect.Effect<void>) =>
              Effect.gen(function* () {
                const given = new Map(host.given);
                const from = host.asked.length;
                const fromSpan = spans.length;
                yield* move;
                const asked = host.asked.slice(from);
                expect(asked.length, `${label} ${kind}: it read again`).toBeGreaterThan(0);
                expect(
                  new Set(asked.map((each) => each.page)),
                  `${label} ${kind}: the same pages`,
                ).toEqual(new Set(given.keys()));
                for (const each of asked) {
                  expect(
                    each.ifNoneMatch,
                    `${label} ${kind}: ${each.page} sends its last tag`,
                  ).toBe(given.get(each.page));
                }
                const calls = spans.slice(fromSpan).filter((span) => span.name === "github.call");
                expect(calls.length, `${label} ${kind}: one call for each GET`).toBe(asked.length);
                for (const call of calls) {
                  expect(
                    call instanceof Tracer.NativeSpan
                      ? call.attributes.get("kalfa.github.remembered_answer")
                      : undefined,
                    `${label} ${kind}: a remembered answer`,
                  ).toBe(true);
                }
                expect(waiting.pollUnsafe(), `${label} ${kind}: nothing new`).toBe(undefined);
              });
            yield* repeated("timed", TestClock.adjust(every));
            const at = Duration.millis(
              Math.max(1, Math.floor((Duration.toMillis(every) * into) / 1000)),
            );
            yield* repeated(
              "woken",
              Effect.andThen(
                TestClock.adjust(at),
                Effect.andThen(PubSub.publish(source, delivery), turns),
              ),
            );
            const keys = [...host.versions.keys()];
            const page = keys[changed % keys.length];
            if (page === undefined) return yield* Effect.die("a read asked a page");
            host.versions.set(page, (host.versions.get(page) ?? 0) + 1);
            yield* PubSub.publish(source, delivery);
            yield* turns;
            const [after] = yield* finished(waiting, `${label}: the changed page's answer`);
            expect(Option.some(after), `${label}: a new answer`).not.toEqual(Option.some(opening));
          }).pipe(
            Effect.provide(live(standIn(world, row, pages, weak, host), source)),
            Effect.withTracer(tracer),
          ),
        );
      }
    }),
  { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 },
);

// D8. Plant: send the adapter's reads with `singleAttempt: true`, so none is remembered and the second read sends no tag.
it.effect.prop(
  "D8 two reads of one subject of each kind, as the listener reads it, through one live client: the second sends on each GET the tag the first got, GitHub's 304 costs no budget and gives an equal answer, and a changed page gives a new one",
  { world: reviewCheckScene, pages: between(1, 3), weak: between(0, 3), changed: between(0, 3) },
  ({ world, pages, weak, changed }) =>
    Effect.gen(function* () {
      const first = world.seed.changeRequests.find(Schema.is(ChangeRequest.Draft));
      if (first === undefined) return yield* Effect.die("the world holds a draft");
      const row = new ChangeRequest.Draft({ ...first, id: world.id });
      const { repository, number } = world.id;
      const subjects: ReadonlyArray<Subject.Subject> = [
        { _tag: "changeRequest", repository, number },
        { _tag: "reviews", repository, number },
        { _tag: "checks", repository, commit: world.head },
      ];
      for (const subject of subjects) {
        const host: Host = { versions: new Map(), given: new Map(), asked: [] };
        const source = yield* PubSub.unbounded<CodeHostGitHub.Delivery>();
        yield* Effect.gen(function* () {
          const opening = yield* Subject.read(subject);
          const asked = host.asked.splice(0);
          expect(
            asked.every((each) => each.ifNoneMatch === null),
            `${subject._tag}: the first read sends no tag`,
          ).toBe(true);
          const given = new Map(host.given);
          expect(yield* Subject.read(subject), `${subject._tag}: an equal answer`).toEqual(opening);
          expect(
            host.asked.splice(0),
            `${subject._tag}: each page again, with the tag it last got`,
          ).toEqual(asked.map(({ page }) => ({ page, ifNoneMatch: given.get(page) })));
          const keys = [...host.versions.keys()];
          const page = keys[changed % keys.length]!;
          host.versions.set(page, (host.versions.get(page) ?? 0) + 1);
          expect(yield* Subject.read(subject), `${subject._tag}: a changed page`).not.toEqual(
            opening,
          );
        }).pipe(Effect.provide(live(standIn(world, row, pages, weak, host), source)));
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 30, full: 100 }), seed: SEED } },
);
