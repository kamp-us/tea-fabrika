// RD1 to RD4 of ticket 3521, and RD5 to RD8 of ticket 4166: one pass over the App's own deliveries, against a scripted GitHub that keeps a list of attempts and pages it by
// cursor, newest first, as GitHub's docs say. It proves the choice made here, not GitHub: its real order, how long a new attempt takes to be
// listed, the code it lists for a refused connection and its limits stay unproven. No request leaves the process, and every key is made up.
import { generateKeyPairSync } from "node:crypto";

import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import * as GitHubTest from "@kalfa/github/test";
import {
  Arbitrary,
  Array as Arr,
  Clock,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Redacted,
  Schema,
  Semaphore,
} from "effect";
import { TestClock } from "effect/testing";

import { between, SEED } from "../CodeHost.test-support.ts";
import { redeliverer } from "./Webhook.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((n) => Arr.getUnsafe(choices, n)));
const flip = Arbitrary.schema(Schema.Boolean);

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;
/** When the first pass of every law begins. */
const NOW = 20 * DAY;
const options = {
  window: Duration.days(3),
  overlap: Duration.minutes(1),
  pause: Duration.seconds(1),
  timeout: Duration.seconds(30),
};

const LIST = "GET /app/hook/deliveries";
const ATTEMPT = "POST /app/hook/deliveries/{delivery_id}/attempts";

/** One attempt as GitHub lists it. Its id is text, since GitHub's may be larger than a JavaScript number holds. */
interface Attempt {
  readonly id: string;
  readonly guid: string;
  readonly at: number;
  readonly redelivery: boolean;
  readonly event: string;
  /** The code of the answer; `null` or none where GitHub got none. */
  readonly code?: number | null;
  /** When the attempt shows in the list. */
  readonly listed: number;
}

/** The codes a delivery may end with: the ones GitHub counts as a success, and every other, a refused connection's zero, null or none among them. */
const PASSED = [200, 201, 202, 204, 302, 399] as const;
const FAILED = [0, 100, 199, 400, 401, 404, 429, 499, 500, 502, 503, 504, null, undefined] as const;
/** The six events the receiver takes, by the law's own list, and others an App can get. */
const TAKEN = [
  "pull_request",
  "pull_request_review",
  "check_run",
  "status",
  "repository_ruleset",
  "repository",
] as const;
const OTHERS = ["push", "issues", "ping", "check_suite", "installation"] as const;

type Fault = "none" | "outage" | "limited" | "hangs" | "refused" | "login";

/** A scripted GitHub: its list, every request it was sent, and what goes wrong with the next ones. */
const scripted = (attempts: ReadonlyArray<Attempt>, page: number, delay = 0) => {
  const rows = [...attempts];
  const lists: Array<string | undefined> = [];
  const asked: Array<{ readonly id: string; readonly at: number }> = [];
  /** Every id GitHub was sent a request for, answered or not. */
  const tried: Array<string> = [];
  /** When each of those requests began, and when it ended, whether answered, timed out or canceled. */
  const sent: Array<{ readonly at: number; ended?: number }> = [];
  /** What happens to the request, by its route and how many of that route came before it. */
  const faults = {
    list: (_n: number): Fault => "none",
    ask: (_id: string, _n: number): Fault => "none",
  };
  let now = 0;
  const next = () => String(1 + Math.max(0, ...rows.map(({ id }) => Number(id))));
  const row = ({ id, guid, at, redelivery, event, code }: Attempt) => {
    // (GitHub's docs do not say what `status` reads for a 202, so the code goes by `status_code`)
    const told = {
      guid,
      delivered_at: new Date(at).toISOString(),
      redelivery,
      duration: 0.1,
      status: code === 200 ? "OK" : code === 202 ? "Accepted" : "failed to connect",
      ...(code === undefined ? {} : { status_code: code }),
      event,
      action: null,
      installation_id: null,
      repository_id: null,
    };
    return `{"id":${id},${JSON.stringify(told).slice(1)}`;
  };
  const reply = (fault: Fault): GitHub.Reply | undefined =>
    fault === "outage"
      ? { status: 503, headers: {}, body: "" }
      : fault === "limited"
        ? { status: 429, headers: {}, body: '{"message":"slow down"}' }
        : fault === "refused"
          ? { status: 422, headers: {}, body: '{"message":"no such delivery"}' }
          : fault === "login"
            ? { status: 401, headers: {}, body: '{"message":"Bad credentials"}' }
            : undefined;
  const answers: ReadonlyArray<GitHubTest.Answer> = [
    {
      route: LIST,
      reply: (request) => {
        const cursor = request.query["cursor"];
        lists.push(cursor === undefined ? undefined : String(cursor));
        const broken = reply(faults.list(lists.length - 1));
        if (broken) return broken;
        const seen = rows
          .filter((one) => one.listed <= now)
          .toSorted((a, b) => b.at - a.at || Number(b.id) - Number(a.id));
        const from = cursor === undefined ? 0 : seen.findIndex(({ id }) => id === cursor) + 1;
        const part = seen.slice(from, from + page);
        const more = from + page < seen.length;
        const link = `<https://api.github.com/app/hook/deliveries?per_page=100&cursor=${part.at(-1)?.id}>; rel="next"`;
        return {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8", ...(more ? { link } : {}) },
          body: `[${part.map(row).join(",")}]`,
        };
      },
    },
    {
      route: ATTEMPT,
      reply: (request) => {
        const id = String(request.params["delivery_id"]);
        const broken = reply(faults.ask(id, asked.length));
        if (broken) return broken;
        asked.push({ id, at: now });
        const first = rows.find((one) => one.id === id);
        if (first === undefined) throw new Error(`no delivery ${id}`);
        rows.push({
          id: next(),
          guid: first.guid,
          at: now,
          redelivery: true,
          event: first.event,
          code: 202,
          listed: now + delay,
        });
        return { status: 202, headers: {}, body: "{}" };
      },
    },
  ];
  /** The fake client; a request that hangs is one it never answers. */
  const layer = Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const fake = yield* GitHub.GitHub;
      let asks = 0;
      return GitHub.GitHub.of({
        ...fake,
        send: (request) =>
          Effect.gen(function* () {
            now = yield* Clock.currentTimeMillis;
            if (request.route === ATTEMPT) tried.push(String(request.params["delivery_id"]));
            const fault =
              request.route === LIST
                ? faults.list(lists.length)
                : faults.ask(String(request.params["delivery_id"]), asks++);
            const answer = fault === "hangs" ? Effect.never : fake.send(request);
            if (request.route !== ATTEMPT) return yield* answer;
            const one: (typeof sent)[number] = { at: now };
            sent.push(one);
            return yield* answer.pipe(
              Effect.ensuring(
                Effect.map(Clock.currentTimeMillis, (at) => {
                  one.ended = at;
                }),
              ),
            );
          }),
      });
    }),
  ).pipe(Layer.provide(GitHubTest.layer(answers, { longestWait: "0 seconds" })));
  return { rows, lists, asked, tried, sent, faults, layer, next };
};

/** Runs an effect to its end while the test's clock goes on second by second. */
const running = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const fiber = yield* Effect.forkChild(effect, { startImmediately: true });
  for (let n = 0; n < 2000 && fiber.pollUnsafe() === undefined; n += 1)
    yield* TestClock.adjust(Duration.seconds(1));
  const exit = fiber.pollUnsafe();
  if (exit === undefined) return yield* Effect.die("the pass never ended");
  yield* Fiber.interrupt(fiber);
  return exit;
});

/** A delivery's whole history: when it first came, against the window's edge, and how each attempt ended. */
const History = Arbitrary.all({
  event: pick([...TAKEN, ...TAKEN, ...OTHERS]),
  at: pick(["fresh", "old", "just inside", "just outside", "outside"] as const),
  n: between(0, 10_000),
  codes: Arbitrary.array(
    Arbitrary.all({ passed: pick([false, false, true]), n: between(0, 100) }).pipe(
      Arbitrary.map(({ passed, n }) =>
        passed ? PASSED[n % PASSED.length] : FAILED[n % FAILED.length],
      ),
    ),
    { minLength: 1, maxLength: 3 },
  ),
  large: pick([false, false, false, false, true]),
});
type History = typeof History extends Arbitrary.Arbitrary<infer A> ? A : never;

const START = NOW - 3 * DAY;
const ages: Record<History["at"], (n: number) => number> = {
  fresh: (n) => NOW - 5 * SECOND - (n % 50) * SECOND,
  old: (n) => START + HOUR + (n % 60) * HOUR,
  "just inside": () => START + SECOND,
  "just outside": () => START - SECOND,
  outside: (n) => START - HOUR - n * SECOND,
};

/** The attempts of every history, and which of them GitHub never tried again though they failed: the law's own marks. */
const listOf = (histories: ReadonlyArray<History>) => {
  const wanted = new Set<string>();
  const attempts = histories.flatMap(({ event, at, n, codes, large }, h) =>
    codes.map((code, k): Attempt => {
      // (past 2^53 a JavaScript number cannot hold the id, and another delivery's would be asked for)
      const id = large
        ? String(9_007_199_254_740_993n + BigInt(h * 10 + k * 2))
        : String(1000 + h * 10 + k);
      const failed = code === null || code === undefined || code < 200 || code > 399;
      const inside = at !== "outside" && at !== "just outside";
      const taken = (TAKEN as ReadonlyArray<string>).includes(event);
      if (codes.length === 1 && failed && inside && taken && !large) wanted.add(id);
      const when = Math.min(NOW - 1, ages[at](n) + k * 3 * SECOND);
      return {
        id,
        guid: `guid-${h}`,
        at: when,
        redelivery: k > 0,
        event,
        ...(code === undefined ? {} : { code }),
        listed: when,
      };
    }),
  );
  return { attempts, wanted };
};

const passing = Effect.fnUntraced(function* (made = options) {
  yield* TestClock.setTime(NOW);
  return yield* redeliverer(made);
});

// RD1. Plants: judge an attempt by `status === "OK"`, and a 202 is asked for; drop the grouping by guid, and one already tried again is asked for;
// round a large id, and another delivery is asked for.
it.effect.prop(
  "RD1 property: over any history of deliveries, however GitHub pages it, a pass asks once for exactly the originals inside the window, of the six events the receiver takes, that failed and were never tried again, at least a pause apart, and says how many",
  {
    histories: Arbitrary.array(History, { minLength: 0, maxLength: 12 }),
    page: between(1, 5),
  },
  ({ histories, page }) =>
    Effect.gen(function* () {
      const { attempts, wanted } = listOf(histories);
      const host = scripted(attempts, page);
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        const exit = yield* running(pass);
        expect(exit, "it says how many").toEqual(Exit.succeed({ requested: wanted.size }));
        expect(host.asked.map(({ id }) => id).toSorted(), "asked for").toEqual(
          [...wanted].toSorted(),
        );
        for (const [n, { at }] of host.asked.entries())
          if (n > 0)
            expect(at - host.asked[n - 1]!.at, "a pause between two").toBeGreaterThanOrEqual(
              Duration.toMillis(options.pause),
            );
      }).pipe(Effect.provide(host.layer));
    }),
  check(200),
);

/** A failed original of one of the six events. */
const failedAt = (id: number, at: number, listed = at): Attempt => ({
  id: String(id),
  guid: `guid-${id}`,
  at,
  redelivery: false,
  event: "status",
  code: 503,
  listed,
});
const quiet = (id: number, at: number): Attempt => ({ ...failedAt(id, at), code: 202 });

// RD2. Plants: forget the guids already asked for, and one whose new attempt is not listed yet is asked for twice; drop the overlap, and a
// failure GitHub listed late is never asked for; keep no mark, and the second pass reads every page again.
it.effect.prop(
  "RD2 property: later passes of one life ask for nothing twice, even while the new attempt is not listed yet, ask for each new failure, one listed late among them, and read one page once nothing is new; a pass with its memory lost asks for nothing twice once the attempts are listed",
  {
    old: Arbitrary.array(flip, { minLength: 8, maxLength: 20 }),
    fresh: between(0, 3),
    page: between(1, 4),
    slow: flip,
    wait: pick([1 * SECOND, 20 * SECOND, 5 * 60 * SECOND]),
  },
  ({ old, fresh, page, slow, wait }) =>
    Effect.gen(function* () {
      const past = old.map((failed, n) =>
        (failed ? failedAt : quiet)(1000 + n, START + HOUR + n * HOUR),
      );
      const near = Array.from({ length: fresh }, (_, n) =>
        failedAt(2000 + n, NOW - (n + 1) * SECOND),
      );
      // (an attempt GitHub finished before the pass, and listed only after it)
      const late = failedAt(3000, NOW - 20 * SECOND, NOW + 40 * SECOND);
      const host = scripted([...past, ...near, late], page, slow ? 30 * SECOND : 0);
      const failures = [...past, ...near].filter(({ code }) => code === 503).map(({ id }) => id);
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        yield* running(pass);
        const asked = () => host.asked.map(({ id }) => id).toSorted();
        // (a long first pass can see the late one itself)
        const first = asked().filter((id) => id !== late.id);
        expect(first, "the first pass").toEqual(failures.toSorted());
        yield* TestClock.adjust(Duration.millis(wait));
        yield* running(pass);
        expect(
          asked().filter((id) => id !== late.id),
          "nothing twice",
        ).toEqual(first);
        yield* TestClock.adjust(Duration.seconds(41));
        const then = yield* Clock.currentTimeMillis;
        host.rows.push(failedAt(9000, then - SECOND));
        yield* running(pass);
        const all = [...failures, late.id, "9000"].toSorted();
        expect(asked(), "and each new failure once").toEqual(all);
        // The host starts again: the memory is lost, and every attempt is listed.
        yield* TestClock.adjust(Duration.minutes(5));
        yield* running(pass);
        yield* TestClock.adjust(Duration.minutes(5));
        const quietly = host.lists.length;
        yield* running(pass);
        expect(host.lists.length - quietly, "with nothing new, a later pass reads one page").toBe(
          1,
        );
        const reborn = yield* redeliverer(options);
        expect(yield* running(reborn.pass), "a new life finds all of it done").toEqual(
          Exit.succeed({ requested: 0 }),
        );
        expect(asked()).toEqual(all);
        expect(host.lists.length - quietly - 1, "after it read the whole window").toBeGreaterThan(
          1,
        );
      }).pipe(Effect.provide(host.layer));
    }),
  check(60),
);

// RD2. Plant: take the mark when the pass ends, and a delivery that failed while a long pass ran is never asked for.
it.effect.prop(
  "RD2 property, a long pass: the next pass looks back from where the last one began, so a delivery that failed while it ran, after its list was read, is asked for once, however much longer than the overlap it took",
  {
    overlap: between(1, 8),
    after: between(1, 5),
    longer: between(1, 5),
    page: between(1, 5),
  },
  ({ overlap, after, longer, page }) =>
    Effect.gen(function* () {
      // (a pause after each but the last, so the pass runs `overlap + after + longer` seconds)
      const count = overlap + after + longer + 1;
      const host = scripted(
        Array.from({ length: count }, (_, n) => failedAt(1000 + n, NOW - (n + 1) * SECOND)),
        page,
      );
      yield* Effect.gen(function* () {
        const { pass } = yield* passing({ ...options, overlap: Duration.seconds(overlap) });
        // (the list is read whole before the first request, so this one fails after it was read, while the pass still asks)
        let failed: number | undefined;
        host.faults.ask = (_id, k) => {
          if (k === after && failed === undefined) {
            failed = host.asked.at(-1)!.at;
            host.rows.push(failedAt(3000, failed));
          }
          return "none";
        };
        expect(yield* running(pass)).toEqual(Exit.succeed({ requested: count }));
        expect(
          host.asked.at(-1)!.at - failed!,
          "it ran on for longer than the overlap",
        ).toBeGreaterThan(overlap * SECOND);
        expect(yield* running(pass), "the next pass asks for it").toEqual(
          Exit.succeed({ requested: 1 }),
        );
        yield* running(pass);
        expect(
          host.asked.filter(({ id }) => id === "3000"),
          "once",
        ).toHaveLength(1);
      }).pipe(Effect.provide(host.layer));
    }),
  check(60),
);

// RD3. Plants: move the mark before the pass ends, and the rest is never asked for; fail the pass on a delivery GitHub refuses, and it is asked
// for again by every later pass; take a refused login for a refused delivery, and what was left is never asked for.
it.effect.prop(
  "RD3 property: a page or a request that GitHub does not answer, answers with an outage or a rate limit, or answers by refusing the login, ends the pass with its error, nothing more is asked in it, and the next pass asks for all that was left, once each; one delivery GitHub refuses to send holds up no other, the pass ends well with a warning that names only the reason, and no later pass asks for it",
  {
    failures: between(1, 6),
    page: between(1, 3),
    at: pick(["list", "ask"] as const),
    fault: pick(["outage", "limited", "hangs", "refused", "login"] as const),
    n: between(0, 20),
    warm: flip,
  },
  ({ failures, page, at, fault, n, warm }) =>
    Effect.gen(function* () {
      const rows = Array.from({ length: failures }, (_, k) =>
        failedAt(1000 + k, NOW - (k + 1) * 10 * 60 * SECOND),
      );
      // (warm: a pass that ended well came before, so the broken one starts from its mark)
      const host = scripted(warm ? [] : rows, page);
      const warnings: Array<string> = [];
      // (the structured form, so that an id in an annotation shows too)
      const logger = Logger.map(Logger.formatStructured, ({ level, message, annotations }) => {
        if (level.toUpperCase() === "WARN") warnings.push(JSON.stringify({ message, annotations }));
      });
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        if (warm) {
          yield* TestClock.setTime(NOW - 2 * HOUR);
          yield* running(pass);
          yield* TestClock.setTime(NOW);
          host.rows.push(...rows);
        }
        const from = host.lists.length;
        const pages = Math.ceil(failures / page);
        const broken = at === "list" ? from + (n % pages) : n % failures;
        /** One delivery GitHub refuses to send: that is its answer, and it stays so. */
        const settled = at === "ask" && fault === "refused";
        let bad: string | undefined;
        if (at === "list") host.faults.list = (k) => (k === broken ? fault : "none");
        else
          host.faults.ask = (id, k) => {
            if (k === broken) bad ??= id;
            return id === bad ? fault : "none";
          };
        const exit = yield* running(pass);
        const inBroken = host.asked.length;
        const triedInBroken = host.tried.length;
        host.faults.list = () => "none";
        if (!settled) host.faults.ask = () => "none";
        yield* TestClock.adjust(Duration.minutes(5));
        const before = host.lists.length;
        const later = yield* running(pass);
        const all = rows.map(({ id }) => id).toSorted();

        if (settled) {
          expect(
            host.tried.filter((id) => id === bad),
            "the refused delivery is asked for once, over both passes",
          ).toHaveLength(1);
          expect(exit, "the pass ends well and counts what was accepted").toEqual(
            Exit.succeed({ requested: failures - 1 }),
          );
          expect(host.tried.slice(0, triedInBroken).toSorted(), "each asked for once").toEqual(all);
          expect(host.asked.map(({ id }) => id).toSorted(), "the others accepted").toEqual(
            all.filter((id) => id !== bad),
          );
          expect(later, "nothing is left").toEqual(Exit.succeed({ requested: 0 }));
          // (the mark moved: the later pass stops at the page that holds the newest original, past the new attempts)
          expect(host.lists.length - before, "it reads only the new pages").toBe(
            Math.floor((failures - 1) / page) + 1,
          );
          expect(warnings, "one warning").toHaveLength(1);
          expect(warnings[0], "with the reason").toContain("denied");
          expect(warnings[0], "and no id or guid").not.toMatch(/guid-|10\d\d/);
          return;
        }
        expect(Exit.isFailure(exit), "the pass fails").toBe(true);
        const tag = fault === "refused" || fault === "login" ? "HostRefused" : "HostUnavailable";
        expect(Exit.isFailure(exit) && String(exit.cause), "with the host's error").toContain(tag);
        expect(inBroken, "asked for in the broken pass").toBe(at === "list" ? 0 : broken);
        expect(triedInBroken, "and nothing more").toBe(at === "list" ? 0 : broken + 1);
        expect(later, "the next pass asks for what was left").toEqual(
          Exit.succeed({ requested: failures - inBroken }),
        );
        expect(host.asked.map(({ id }) => id).toSorted(), "once each").toEqual(all);
      }).pipe(Effect.provide(Layer.merge(host.layer, Logger.layer([logger]))));
    }),
  check(100),
);

const PAUSE = Duration.toMillis(options.pause);
/** Waits in milliseconds, on both sides of the pause. */
const GAPS = [0, 1, 400, 999, 1000, 1001, 5000] as const;

// RD5. Plants: forget the last request when a pass begins, and the next pass asks at once; sleep the whole pause each time, and a pass that
// comes later still waits; note only an accepted request, and a retry comes at once.
it.effect.prop(
  "RD5 property: over a run of passes, each request goes out at the later of its pass's beginning and a pause after the last request ended, whether that one was accepted, refused, failed or timed out, in this pass or an earlier one; the first request ever does not wait",
  {
    rounds: Arbitrary.array(
      Arbitrary.all({
        fresh: between(0, 2),
        fault: pick(["none", "none", "refused", "outage", "limited", "login", "hangs"] as const),
        gap: pick(GAPS),
      }),
      { minLength: 2, maxLength: 5 },
    ),
  },
  ({ rounds }) =>
    Effect.gen(function* () {
      const host = scripted([failedAt(1000, NOW - SECOND)], 100);
      /** When each pass began, and how many requests came before it. */
      const passes: Array<{ readonly began: number; readonly before: number }> = [];
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        const script = Effect.gen(function* () {
          for (const [n, { fresh, fault, gap }] of rounds.entries()) {
            const began = yield* Clock.currentTimeMillis;
            for (let k = 0; k < fresh; k += 1) host.rows.push(failedAt(2000 + n * 10 + k, began));
            passes.push({ began, before: host.sent.length });
            let first: string | undefined;
            host.faults.ask = (id) => (id === (first ??= id) ? fault : "none");
            yield* Effect.exit(pass);
            yield* Effect.sleep(Duration.millis(gap));
          }
        });
        expect(yield* running(script)).toEqual(Exit.void);
        expect(host.sent.length, "it asked").toBeGreaterThan(0);
        for (const [n, { at }] of host.sent.entries()) {
          const { began } = passes.findLast(({ before }) => before <= n)!;
          const due = n === 0 ? began : Math.max(began, host.sent[n - 1]!.ended! + PAUSE);
          expect(at - NOW, `when request ${n} went out`).toBe(due - NOW);
        }
      }).pipe(Effect.provide(host.layer));
    }),
  check(200),
);

// RD6. Plant: let passes run beside each other, and two of them ask at the same moment, for the same delivery.
it.effect.prop(
  "RD6 property: passes that begin at the same moment, or are queued one behind the other as the listener queues them, send every request exactly a pause after the last one ended, and ask once for each delivery, one that failed meanwhile among them",
  {
    passes: between(2, 4),
    failures: between(2, 5),
    queued: flip,
    during: between(0, 3),
  },
  ({ passes, failures, queued, during }) =>
    Effect.gen(function* () {
      const host = scripted(
        Array.from({ length: failures }, (_, n) => failedAt(1000 + n, NOW - (n + 1) * SECOND)),
        100,
      );
      let late: Attempt | undefined;
      host.faults.ask = (_id, n) => {
        if (n === during % failures && late === undefined)
          host.rows.push((late = failedAt(3000, NOW)));
        return "none";
      };
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        const turn = Semaphore.makeUnsafe(1);
        const one = queued ? turn.withPermits(1)(pass) : pass;
        const exit = yield* running(
          Effect.all(
            Array.from({ length: passes }, () => one),
            { concurrency: "unbounded" },
          ),
        );
        expect(Exit.isSuccess(exit), "every pass ends well").toBe(true);
        for (const [n, { at }] of host.sent.entries())
          if (n > 0)
            expect(at - host.sent[n - 1]!.ended!, "a pause between two").toBeGreaterThanOrEqual(
              PAUSE,
            );
        expect(
          host.sent.map(({ at }) => at - NOW),
          "and no more than one",
        ).toEqual(Array.from({ length: failures + 1 }, (_, n) => n * PAUSE));
        expect(new Set(host.tried).size, "each once").toBe(failures + 1);
      }).pipe(Effect.provide(host.layer));
    }),
  check(60),
);

// RD7. Plants: note a request only once it is answered, and the pass after a canceled request asks at once; keep the turn after a cancel, and
// the next pass never runs.
it.effect.prop(
  "RD7 property: a pass canceled in its pause, during its request or while it waits its turn neither loses the pause nor holds it up: the next pass, one that already waits or one that begins later, sends its first request a pause after the last one ended, or at once when that has passed",
  {
    where: pick(["pause", "request", "turn"] as const),
    after: between(1, 999),
    waits: flip,
    gap: pick(GAPS),
  },
  ({ where, after, waits, gap }) =>
    Effect.gen(function* () {
      const host = scripted([failedAt(1000, NOW - 2 * SECOND), failedAt(1001, NOW - SECOND)], 100);
      if (where === "request") host.faults.ask = (_id, n) => (n === 0 ? "hangs" : "none");
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        const begin = Effect.forkChild(pass, { startImmediately: true });
        const script = Effect.gen(function* () {
          const first = yield* begin;
          const second = where === "turn" ? yield* begin : first;
          const waiting = waits ? yield* begin : undefined;
          yield* Effect.sleep(Duration.millis(after));
          expect(host.sent, "one request before the cancel").toHaveLength(1);
          yield* Fiber.interrupt(second);
          expect(host.sent[0]!.ended, "that ended by its answer or by the cancel").toBe(
            NOW + (where === "request" ? after : 0),
          );
          if (waiting === undefined) yield* Effect.sleep(Duration.millis(gap));
          const began = yield* Clock.currentTimeMillis;
          yield* Fiber.join(waiting ?? (yield* begin));
          yield* Fiber.await(first);
          return began;
        });
        const exit = yield* running(script);
        if (Exit.isFailure(exit)) return yield* exit;
        const ended = host.sent[0]!.ended!;
        // (a canceled turn leaves the first pass at work, which asks as soon as the pause is over)
        const next = where === "turn" ? ended + PAUSE : Math.max(exit.value, ended + PAUSE);
        expect(host.sent[1]!.at - NOW, "the next request").toBe(next - NOW);
        expect(host.asked.map(({ id }) => id).toSorted(), "each delivery, once").toEqual([
          "1000",
          "1001",
        ]);
      }).pipe(Effect.provide(host.layer));
    }),
  check(100),
);

// RD8. Plant: count the pause on the wall clock, and the retry waits an hour more.
it.effect(
  "RD8 scenario: when the machine's clock is set back an hour after a request that failed, the retry still waits one pause",
  () =>
    Effect.gen(function* () {
      const host = scripted([failedAt(1000, NOW - DAY)], 100);
      host.faults.ask = () => "outage";
      yield* Effect.gen(function* () {
        const { pass } = yield* passing();
        expect(Exit.isFailure(yield* Effect.exit(pass)), "the first pass fails").toBe(true);
        host.faults.ask = () => "none";
        yield* TestClock.setTime(NOW - HOUR);
        expect(yield* running(pass)).toEqual(Exit.succeed({ requested: 1 }));
        expect(host.sent[1]!.at - (NOW - HOUR), "after one pause").toBe(PAUSE);
      }).pipe(Effect.provide(host.layer));
    }),
);

const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const settings: GitHubSettings.Values = {
  apiUrl: Schema.decodeUnknownSync(GitHubSettings.ApiUrl)("https://api.github.com"),
  webUrl: Schema.decodeUnknownSync(GitHubSettings.WebUrl)("https://github.com"),
  pollInterval: Schema.decodeUnknownSync(GitHubSettings.PollInterval)("30 seconds"),
  redirects: Schema.decodeUnknownSync(GitHubSettings.Redirects)(0),
  longestWait: Schema.decodeUnknownSync(GitHubSettings.LongestWait)("0 seconds"),
  rememberedAnswers: GitHubSettings.RememberedAnswers.make(500),
};

// RD4. Plant: drop `auth: "app"` from a route, and an installation's token goes out.
it.effect(
  "RD4 scenario: under the App's own login and under an installation's, the list and the request both go out with the App's JWT, through the live client",
  () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const key = Redacted.make(keys.privateKey);
      const INSTALLATION = "ghs_made-up-installation-token";
      for (const login of [
        new GitHub.Login.App({ appId: 7, key }),
        new GitHub.Login.Installation({ appId: 7, key, installationId: 9 }),
      ]) {
        const row = {
          ...JSON.parse(
            '{"id":42,"guid":"g","redelivery":false,"status_code":503,"event":"status"}',
          ),
          delivered_at: new Date(now - SECOND).toISOString(),
        };
        const answers: ReadonlyArray<GitHubTest.Answer> = [
          { route: LIST, reply: () => ({ status: 200, headers: {}, body: JSON.stringify([row]) }) },
          { route: ATTEMPT, reply: () => ({ status: 202, headers: {}, body: "{}" }) },
          {
            route: "GET /app/installations/{installation_id}",
            reply: () => ({ status: 200, headers: {}, body: '{"id":9,"app_id":7}' }),
          },
          {
            route: "GET /app",
            reply: () => ({ status: 200, headers: {}, body: '{"id":7}' }),
          },
          {
            route: "POST /app/installations/{installation_id}/access_tokens",
            reply: () => ({
              status: 201,
              headers: {},
              body: JSON.stringify({
                token: INSTALLATION,
                expires_at: new Date(now + HOUR).toISOString(),
                permissions: {},
              }),
            }),
          },
        ];
        const client = GitHubTest.httpClient(answers, {
          app: { appId: 7, publicKey: keys.publicKey },
        });
        const exit = yield* Effect.gen(function* () {
          const { pass } = yield* redeliverer(options);
          return yield* Effect.exit(pass);
        }).pipe(
          Effect.provide(GitHubLive.layer({ login, settings }).pipe(Layer.provide(client.layer))),
        );
        expect(exit, login._tag).toEqual(Exit.succeed({ requested: 1 }));
        for (const route of [LIST, ATTEMPT]) {
          const sent = client.sent().filter((request) => request.route === route);
          expect(sent, `${login._tag}: ${route}`).toHaveLength(1);
          for (const { auth } of sent)
            expect(
              auth._tag === "Token" && Redacted.value(auth.token).split("."),
              `${login._tag}: ${route} goes with a JWT`,
            ).toHaveLength(3);
        }
      }
      // (a key signs in real time, which the test's clock does not wait for)
    }).pipe(TestClock.withLive),
);
