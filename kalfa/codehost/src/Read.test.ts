import { expect, it } from "@effect/vitest";
import { Arbitrary, DateTime, Effect, Option, Redacted, Result, type Tracer } from "effect";
import { between, failureWord, lying, SEED, shown, traced, withMost } from "./CodeHost.test-support.ts";
import { CodeHost, Comment, Errors, Issue, Read } from "./index.ts";
import { byUpdate, hereOf, issueIdOf, issueWorlds, openIssue, second } from "./Issue.test-support.ts";
import {
  before,
  byUpdate as commentsByUpdate,
  filterOf,
  hereOf as commentsHere,
  issueCommentWorlds,
} from "./IssueComment.test-support.ts";
import { check, plainChecks, plainReviews, reviewCheckScene } from "./ReviewCheck.test-support.ts";

const run = { arbitrary: { runs: 100, seed: SEED } };

type World = typeof reviewCheckScene extends Arbitrary.Arbitrary<infer A> ? A : never;

const candidates = ({ marker }: World) => {
  const old = check(`a ${marker}`, "Passed");
  const firstName = check(`Z ${marker}`, "Failed");
  const last = check(old.name, "None");
  return { old, firstName, last };
};

it.effect.prop(
  "Read passes the exact target and limit once, bounds candidates before folding, and keeps failure identity",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, repository, head, earlier, request, approval, marker } = world;
      const { old, firstName, last } = candidates(world);
      const refs = [id, world.across, world.beside];
      const commits = [
        [repository, head],
        [world.other, head],
        [repository, earlier],
      ] as const;
      const most = world.most;
      const at = Math.max(3, most);
      const fillers = Array.from({ length: at - 3 }, (_, index) => check(`~ ${marker} ${index}`, "Pending"));
      const checks = [old, firstName, ...fillers, last];
      const reviews = [approval, request, world.replaced];
      expect(checks.length).toBe(at);
      expect(new Set(checks.map((row) => row.name)).size).toBe(at - 1);
      expect(firstName.name < last.name).toBe(true);
      expect(firstName.name.localeCompare(last.name)).toBeGreaterThan(0);
      const calls: Array<ReadonlyArray<unknown>> = [];
      const error = new Errors.HostUnreadable({ cause: Redacted.make(marker) });
      const host = (limit: number) =>
        CodeHost.make(
          lying([], {
            reviews: (asked, bound) => {
              calls.push(["reviews", asked, bound]);
              return asked === id ? Effect.succeed(reviews) : Effect.fail(error);
            },
            checks: (repo, commit, bound) => {
              calls.push(["checks", repo, commit, bound]);
              return repo === repository && commit === head ? Effect.succeed(checks) : Effect.fail(error);
            },
          }),
          withMost(limit),
        );
      expect(plainReviews((yield* host(at).get(Read.Read.reviews(id))).reviews)).toEqual(plainReviews(reviews));
      const set = yield* host(at).get(Read.Read.checks(repository, head));
      expect(plainChecks(set.checks)).toEqual(plainChecks([firstName, last, ...fillers]));
      expect(yield* Effect.flip(host(at - 1).get(Read.Read.checks(repository, head)))).toMatchObject({
        _tag: "TooMany",
        most: at - 1,
      });
      for (const ref of refs.slice(1)) {
        expect(yield* Effect.flip(host(most).get(Read.Read.reviews(ref)))).toBe(error);
      }
      for (const [repo, commit] of commits.slice(1)) {
        expect(yield* Effect.flip(host(most).get(Read.Read.checks(repo, commit)))).toBe(error);
      }
      expect(calls).toEqual([
        ["reviews", id, at],
        ["checks", repository, head, at],
        ["checks", repository, head, at - 1],
        ["reviews", world.across, most],
        ["reviews", world.beside, most],
        ["checks", world.other, head, most],
        ["checks", repository, earlier, most],
      ]);
    }),
  run,
);

const assertSpan = (
  spans: ReadonlyArray<Tracer.NativeSpan>,
  attributes: Record<string, string | number>,
  privateTexts: ReadonlyArray<string>,
) => {
  expect(spans.map((span) => span.name)).toEqual(["codehost.get"]);
  const [span] = spans;
  expect(span?.status._tag).toBe("Ended");
  expect(Object.fromEntries(span?.attributes ?? [])).toEqual(attributes);
  expect(span?.events).toEqual([]);
  expect(spans.flatMap(shown).some((text) => privateTexts.some((field) => text.includes(field)))).toBe(false);
};

it.effect.prop(
  "Read emits one safe get span with the public count only on success",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, repository, head, request, marker } = world;
      const { old, last } = candidates(world);
      const privateTexts = [marker, request.reviewer.name, String(request.reviewer.id), old.name];
      const reviewAttrs = {
        "kalfa.codehost.read": "reviews",
        "kalfa.codehost.repository": repository,
        "vcs.change.id": String(id.number),
      };
      const checkAttrs = {
        "kalfa.codehost.read": "checks",
        "kalfa.codehost.repository": repository,
        "vcs.ref.head.revision": head,
      };
      const refusal = new Errors.HostRefused({ reason: "missing", cause: Redacted.make(marker) });
      const review = Read.Read.reviews(id);
      const checks = Read.Read.checks(repository, head);
      const successful = lying([], {
        reviews: () => Effect.succeed([request, request]),
        checks: () => Effect.succeed([old, last]),
      });
      const refused = lying([], { reviews: () => Effect.fail(refusal), checks: () => Effect.fail(refusal) });
      for (const { read, attrs, count } of [
        { read: review, attrs: reviewAttrs, count: 2 },
        { read: checks, attrs: checkAttrs, count: 1 },
      ]) {
        const observe = (host: CodeHost.CodeHost["Service"]) => traced(Effect.result(host.get<unknown>(read)));
        const success = yield* observe(CodeHost.make(successful, withMost(2)));
        expect(Result.isSuccess(success.answer)).toBe(true);
        assertSpan(success.spans, { ...attrs, "kalfa.codehost.count": count }, privateTexts);
        const empty = yield* observe(
          CodeHost.make(
            lying([], { reviews: () => Effect.succeed([]), checks: () => Effect.succeed([]) }),
            withMost(2),
          ),
        );
        expect(Result.isSuccess(empty.answer)).toBe(true);
        assertSpan(empty.spans, { ...attrs, "kalfa.codehost.count": 0 }, privateTexts);
        const denied = yield* observe(CodeHost.make(refused, withMost(2)));
        expect(failureWord(Result.getOrThrow(Result.flip(denied.answer)))).toBe("HostRefused missing");
        assertSpan(denied.spans, attrs, privateTexts);
        const overflow = yield* observe(CodeHost.make(successful, withMost(1)));
        expect(failureWord(Result.getOrThrow(Result.flip(overflow.answer)))).toBe("TooMany");
        assertSpan(overflow.spans, attrs, privateTexts);
      }
    }),
  run,
);

// The core's own part of I2 and I1, over stand-in adapters: whatever order an adapter answers in, the page is in update order; an
// answer of another repository, one the filter does not pass, or one of another id, fails HostUnreadable.
// Plant: the core skips its sort; the core skips its `matches` check; the core drops the issue id check; the core drops the
// number half of the id check.
it.effect.prop(
  "Read.issues sorts the adapter's answer by update time and refuses an issue the read did not ask for; Read.issue refuses another id",
  { world: issueWorlds, keys: Arbitrary.array(between(0, 999), { minLength: 24, maxLength: 24 }) },
  ({ world, keys }) =>
    Effect.gen(function* () {
      const here = hereOf(world);
      const shuffled = here.toSorted((a, b) => (keys[here.indexOf(a)] ?? 0) - (keys[here.indexOf(b)] ?? 0));
      const handed: Array<number> = [];
      const answering = (answer: ReadonlyArray<Issue.Issue>, one: Option.Option<Issue.Issue> = Option.none()) =>
        CodeHost.make(
          lying([], {
            issues: (_repository, _filter, most) => {
              handed.push(most);
              return Effect.succeed(answer);
            },
            issue: () => Effect.succeed(one),
          }),
          withMost(here.length + 1),
        );
      const everything = new Issue.Filter({});

      const page = yield* answering(shuffled).get(Read.Read.issues(world.repository, everything));
      expect(
        page.issues.map((each) => DateTime.toEpochMillis(each.updatedAt)),
        "oldest update first",
      ).toEqual(here.map((each) => DateTime.toEpochMillis(each.updatedAt)).toSorted((a, b) => a - b));
      expect(handed, "the limit, as set").toEqual([here.length + 1]);

      const [first] = here.toSorted(byUpdate);
      const elsewhere = world.held.find((each) => each.id.repository === world.other);
      if (first === undefined || elsewhere === undefined) return yield* Effect.die("a world holds these");
      const open = new Issue.Filter({ states: ["Open"] });
      const late = new Issue.Filter({ updatedSince: Issue.Since.from(second(world.start + 1)) });
      const wrong = [
        ["another repository", everything, [...here, elsewhere]],
        ["a state the filter does not pass", open, here],
        ["an issue before the point", late, [...here.filter((each) => late.matches(each)), first]],
      ] as const;
      for (const [label, filter, answer] of wrong) {
        const result = yield* Effect.result(answering(answer).get(Read.Read.issues(world.repository, filter)));
        expect(Result.isFailure(result) ? failureWord(result.failure) : "a page", label).toBe("HostUnreadable");
      }

      const others = [
        ["another repository", elsewhere],
        ["another number of the same repository", openIssue(issueIdOf(world.repository, first.id.number + 1))],
      ] as const;
      for (const [label, answer] of others) {
        const other = yield* Effect.result(answering([], Option.some(answer)).get(Read.Read.issue(first.id)));
        expect(Result.isFailure(other) ? failureWord(other.failure) : "an issue", `an answer of ${label}`).toBe(
          "HostUnreadable",
        );
      }
    }),
  run,
);

// The core's own part of IC1 and IC2, over stand-in adapters: whatever order an adapter answers in, the page is in update order, at most
// the limit; an answer on a change request, of another repository, of another issue than the one named, or before the point, fails
// HostUnreadable. Plant: the core skips its `OnIssue` check (d); the core skips its sort; the core skips its repository check (b).
it.effect.prop(
  "Read.issueComments sorts the adapter's answer by update time, cuts it at the limit, and refuses a comment the read did not ask for",
  {
    world: issueCommentWorlds,
    keys: Arbitrary.array(between(0, 999), { minLength: 40, maxLength: 40 }),
  },
  ({ world, keys }) =>
    Effect.gen(function* () {
      const here = commentsHere(world);
      const shuffled = here.toSorted((a, b) => (keys[here.indexOf(a)] ?? 0) - (keys[here.indexOf(b)] ?? 0));
      const handed: Array<number> = [];
      const answering = (answer: ReadonlyArray<Comment.Comment>, most: number) =>
        CodeHost.make(
          lying([], {
            issueComments: (_repository, _filter, limit) => {
              handed.push(limit);
              return Effect.succeed(answer);
            },
          }),
          withMost(most),
        );
      const everything = filterOf(undefined, before(world));

      const whole = yield* answering(shuffled, here.length + 1).get(
        Read.Read.issueComments(world.repository, everything),
      );
      expect(
        whole.comments.map((each) => DateTime.toEpochMillis(each.updatedAt)),
        "oldest update first",
      ).toEqual(here.map((each) => DateTime.toEpochMillis(each.updatedAt)).toSorted((a, b) => a - b));
      expect(Option.isNone(whole.next), "the whole list: no next").toBe(true);
      const cut = yield* answering(shuffled, world.most).get(Read.Read.issueComments(world.repository, everything));
      expect(cut.comments.length, "at most the limit").toBe(world.most);
      expect(Option.isSome(cut.next), "more: a next point").toBe(true);
      expect(handed, "the limit, as set").toEqual([here.length + 1, world.most]);

      const [first] = here.toSorted(commentsByUpdate);
      const onChange = world.held.comments.find(
        (each) => each.on._tag === "OnChangeRequest" && each.on.id.repository === world.repository,
      );
      const elsewhere = world.held.comments.find(
        (each) => each.on._tag === "OnIssue" && each.on.id.repository === world.other,
      );
      if (first === undefined || onChange === undefined || elsewhere === undefined) {
        return yield* Effect.die("a world holds these");
      }
      const named = filterOf(Option.getOrThrow(Option.fromNullishOr(world.issues[1]?.[1])), before(world));
      const late = filterOf(undefined, Comment.Since.from(DateTime.add(first.updatedAt, { seconds: 1 })));
      const wrong = [
        ["a comment on a change request", everything, [...here, onChange]],
        ["another repository", everything, [...here, elsewhere]],
        ["another issue than the one named", named, here],
        ["a comment before the point", late, [...here.filter((each) => late.matches(each)), first]],
      ] as const;
      for (const [label, filter, answer] of wrong) {
        const result = yield* Effect.result(
          answering(answer, here.length + 2).get(Read.Read.issueComments(world.repository, filter)),
        );
        expect(Result.isFailure(result) ? failureWord(result.failure) : "a page", label).toBe("HostUnreadable");
      }
    }),
  run,
);
