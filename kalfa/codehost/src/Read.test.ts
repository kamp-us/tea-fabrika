import { expect, it } from "@effect/vitest";
import { type Arbitrary, Effect, Redacted, Result, type Tracer } from "effect";
import { failureWord, lying, SEED, shown, traced, withMost } from "./CodeHost.test-support.ts";
import { CodeHost, Errors, Read } from "./index.ts";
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
