import { expect, it } from "@effect/vitest";
// H1 to H8 and K4: Code hosting on GitHub. H1 runs the shared read laws of `/test` on the layer over a fake GitHub; H2 to H8 read
// GitHub's own JSON, its failures, its pages, its state query and its login through the layer, and K4 holds `/github`'s export list.
// They run in memory on every pull request, on `@kalfa/github/test`'s fake, so the client's real decoding runs. J1 to J4, the comment
// laws, are in `CodeHostGitHub.comments.test.ts`; F2 and F6, the forgers, in `CodeHostGitHub.forgers.test.ts`.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Equal, Layer, Option, Result } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { changeId, failureWord, plain, SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import * as Read from "../Read.ts";
import {
  casesOf,
  CLIENT_FAILURE_CLASSES,
  clientFailures,
  failures,
  filterSets,
  filtersOf,
  ManyPulls,
  OnePull,
  onePull,
  pagedPulls,
  pagings,
  pullPages,
  raw,
  REACHED_CASES,
  reachedCases,
  reachedFilters,
  recorded,
  sent,
  stateFor,
  subject,
  unreadable,
  UNREADABLE_CLASSES,
  unreadables,
  worlds,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const everything = new ChangeRequest.Filter({});

const ask = <A>(read: Read.Read<A>) =>
  Effect.result(CodeHost.CodeHost.use((host) => host.get(read)));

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
  expect(
    CodeHostTest.lawsRun("github"),
    "every law of the shared suite ran to its end on /github",
  ).toEqual(CodeHostTest.LAWS);
});

// H2. Plant: read `merge_commit_sha` as merged; read a closed draft as `Draft`; fail on an absent `draft`; keep `null` for a null body; compare `full_name`
// texts for "same repository"; read a null `head.repo` as the asked repository (B3); fail a null `head.repo` or `user` (B3, K1); keep `user: null` as none (K1).
it.effect.prop(
  "H2 each class from GitHub's JSON: a one read and a list of every class of state, source, body and author, a gone fork and a user null among them, give exactly the change request written by hand for it, a user null by the ghost",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const cases = casesOf(world, world.scene.number);
      expect(reachedCases(cases, world), "the generator reaches every class").toBe(REACHED_CASES);

      const answers = yield* Effect.gen(function* () {
        const ones = [];

        for (const each of cases) {
          const one = yield* ask(Read.Read.changeRequest(each.expected.id)).pipe(
            Effect.provide(over(GitHubTest.layer([onePull(each.pull)]))),
          );

          ones.push({ each, one });
        }

        const list = yield* ask(Read.Read.changeRequests(world.repository, everything)).pipe(
          Effect.provide(
            over(
              GitHubTest.layer([
                pullPages([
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

        expect(
          found === undefined ? undefined : plain(found),
          `${each.label}: the change request, whole`,
        ).toEqual(plain(each.expected));
        expect(
          found !== undefined && Equal.equals(found, each.expected),
          `${each.label}: and equal`,
        ).toBe(true);
      }

      expect(outcome(answers.list), "the list is read").toBe("answers");
      expect(
        Result.isSuccess(answers.list) ? answers.list.success.map(plain) : undefined,
        "the list holds each one, whole, in order of number",
      ).toEqual(cases.map((each) => plain(each.expected)));
    }),
  RUNS,
);

// H3. Plant: give `mergedAs` the newest commit when `merge_commit_sha` is null; read `merged_at` on an open pull as `Merged`; build the
// classes with `make` and skip the core Schema's decode.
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
          ).pipe(
            Effect.provide(
              over(GitHubTest.layer([raw(OnePull.route, 200, JSON.stringify(each.json))])),
            ),
          ),
        );

        expect(
          exit._tag === "Failure" ? exit.cause.reasons.map((reason) => reason._tag) : ["answered"],
          `${each.label}: one failure, no defect`,
        ).toEqual(["Fail"]);
        expect(
          exit._tag === "Failure"
            ? exit.cause.reasons.flatMap((reason) =>
                reason._tag === "Fail" ? [reason.error._tag] : [],
              )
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
            Effect.provide(
              over(GitHubTest.layer([raw(ManyPulls.route, 200, JSON.stringify(pulls))])),
            ),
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
        const one = yield* ask(Read.Read.changeRequest(id)).pipe(
          Effect.provide(over(failure.answers(OnePull.route))),
        );
        const list = yield* ask(Read.Read.changeRequests(world.repository, everything)).pipe(
          Effect.provide(over(failure.answers(ManyPulls.route))),
        );

        expect(
          Result.isSuccess(one)
            ? Option.isNone(one.success)
              ? "none"
              : "a change request"
            : failureWord(one.failure),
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
        const [first = [], ...rest] = Array.from(
          { length: Math.ceil(all.length / paging.size) },
          (_, index) => all.slice(index * paging.size, (index + 1) * paging.size),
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
              Layer.provideMerge(recorded(GitHubTest.layer([pullPages(pulls)]))),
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
      expect(reachedFilters(filters), "the generator reaches every kind").toBe(
        "none open closed mixed",
      );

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
                recorded(GitHubTest.layer([onePull(titled(title)), pullPages([[titled(title)]])])),
              ),
            ),
          ),
        );

      const first = yield* readOver(`${world.marker} first`);
      const second = yield* readOver(`${world.marker} second`);

      const titles = (seen: typeof first) => [
        Result.isSuccess(seen.one)
          ? Option.map(seen.one.success, (each) => each.title)
          : Option.none(),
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
        expect(request.auth, `${request.route}: the service's own login`).toEqual(
          GitHub.Auth.Login(),
        );
      }

      expect(first.requests.length + second.requests.length, "every read was sent").toBe(4);
    }),
  RUNS,
);

// K4. Plant: export `writerOf` from `/github`; export `Permissions.needs` from it.
it("K4 scenario: the /github entry point exports five layers, the webhook events a watch wakes on and what one describes", () => {
  // scenario: a module's export list is one fixed value; no generated input says what a module exports.
  expect(
    Object.keys(CodeHostGitHub).toSorted(),
    "/github: the five layers, events and describe, and no writerOf",
  ).toEqual([
    "branchDeletion",
    "describe",
    "events",
    "granted",
    "grants",
    "layer",
    "repositoryVariables",
  ]);
});

it.effect.prop(
  "D3 a pull from another base repository cannot prove a close",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const { pull, expected } = casesOf(world, world.scene.number).find(
        ({ expected }) => expected._tag === "Closed",
      )!;
      const base = { ...pull.base, repo: { ...pull.base.repo, full_name: world.other } };
      const answer = yield* ask(Read.Read.changeRequest(expected.id)).pipe(
        Effect.provide(over(GitHubTest.layer([onePull({ ...pull, base })]))),
      );
      expect(outcome(answer)).toBe("HostUnreadable");
    }),
  RUNS,
);
