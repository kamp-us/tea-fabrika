// What the laws of `GitHub.watch` share (Watch.test.ts, GitHubLive.watch.test.ts): the routes they watch, the answers made from
// a drawn number, a service made by hand, the generators, and the check of a watch's spans.
import { expect } from "@effect/vitest";
import {
  Arbitrary,
  Clock,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  type Tracer,
} from "effect";

import {
  between,
  checkCallCompletion,
  json,
  rendered,
  spanText,
  untyped,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import * as GitHubTest from "./TestGitHub.ts";

/** A list route with a query, whose answer holds a nested field the Schema reads and one it drops (`name`). */
export const CheckRuns = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
  query: { check_name: Schema.String },
  success: Schema.Struct({
    check_runs: Schema.Array(Schema.Struct({ id: Schema.Int, status: Schema.Literal("queued") })),
  }),
});

/** A route GitHub answers with a body or with a bodiless 204: its answer is an `Option`. */
export const Contributors = GitHub.route("GET /repos/{owner}/{repo}/contributors", {
  success: Schema.Array(Schema.Struct({ login: Schema.String })),
  bodiless: [204],
});

/** What `CheckRuns` gives for the run with id `n`. */
export const snapshot = (n: number) => ({ check_runs: [{ id: n, status: "queued" }] });

/**
 * A watch of `CheckRuns` drawn from `n`: its input, the markers it puts in the path, the query and the reply, and four replies.
 * The second equals the first once decoded (only the dropped `name` changed); the third changes the nested `id`; the fourth equals
 * the third with its keys in another order.
 */
export const watchFixture = (n: number) => {
  const markers = [`filled-repo-${n}`, `query-check-${n}`, `wire-name-${n}`] as const;
  const [repo, check_name, name] = markers;
  const input = { params: { owner: "o", repo, ref: "main" }, query: { check_name } };
  const wires = [
    { check_runs: [{ id: n, status: "queued" as const, name }] },
    { check_runs: [{ id: n, status: "queued" as const, name: `${name}-new` }] },
    { check_runs: [{ id: n + 1, status: "queued" as const, name }] },
    { check_runs: [{ status: "queued" as const, name, id: n + 1 }] },
  ] as const;

  return { input, markers, wires };
};

/** A 2xx whose nested `id` is not a whole number: an `Undecodable` answer. */
export const badAnswer = (n: number) =>
  json({ check_runs: [{ id: false, status: "queued", name: `wire-name-${n}` }] });

/**
 * (d) The four ways a read of `CheckRuns` fails after good ones, each body holding `marker`: a 4xx refusal (`ClientError`), a
 * 2xx that does not decode (`Undecodable`), a 502 (`ServerError`) and a 429 (`RateLimited`, with a longest wait of zero), and
 * the status its `github.call` span keeps.
 */
export const failedReads = (n: number, refused: GitHubTest.Status4xx, marker: string) =>
  [
    {
      name: "client",
      failed: GitHubTest.refuse(CheckRuns, { status: refused, message: marker }).reply(untyped({})),
      status: refused,
    },
    { name: "undecodable", failed: badAnswer(n), status: 200 },
    { name: "server", failed: json({ message: marker }, 502), status: 502 },
    { name: "limited", failed: json({ message: marker }, 429), status: 429 },
  ] as const;

/**
 * A fake answer for `route` that gives `replies[i]` to its i-th request; past the list, the last one again. `asked` runs on each
 * request, so a law can note when it came.
 */
export const inTurn = (
  route: GitHub.RouteName,
  replies: ReadonlyArray<GitHub.Reply>,
  asked: () => void = () => undefined,
): GitHubTest.Answer => {
  let index = 0;

  return {
    route,
    reply: () => {
      asked();
      const reply = replies[Math.min(index, replies.length - 1)];
      index += 1;

      if (reply === undefined) {
        throw new Error("inTurn needs at least one reply");
      }

      return reply;
    },
  };
};

/** A `GitHub` service made by hand: `send` is handed each request and how many came before, and `poll` is as given. */
export const handBuilt = (
  poll: Duration.Duration,
  send: (
    request: GitHub.Request,
    index: number,
  ) => Effect.Effect<GitHub.Reply, GitHub.GitHubError | GitHub.RateLimited>,
): Layer.Layer<GitHub.GitHub> => {
  let index = 0;

  return Layer.succeed(GitHub.GitHub, {
    send: (request) => Effect.suspend(() => send(request, index++)),
    poll,
  });
};

/** The time on the Clock, in ms: when a request reached the service. */
export const now = Clock.currentTimeMillis;

// ---- generators

/** The number a fixture is drawn from. */
export const ids = between(1, 10_000);

/** (c) Two intervals in whole seconds, each not 30 and not equal, and how far a held read runs past its interval. */
export const cadence = Arbitrary.all({
  first: between(1, 9),
  second: between(10, 19),
  extraMillis: between(1, 999),
});

/** (d) How many good reads come before the failed one, and the 4xx a refusal gives. */
export const endings = Arbitrary.all({
  n: ids,
  before: between(1, 3),
  refused: Arbitrary.schema(Schema.Literals([404, 422])),
});

// ---- spans

/** The value a span attribute holds, or `undefined`. */
const attribute = (span: Tracer.Span | undefined, key: string) => span?.attributes.get(key);

/**
 * W6: one `github.watch` root with the method, the route and the interval in ms, and one direct `github.call` child for each read,
 * numbered from 1 in order, each failed only where `reads` says. Every span ends with its status only (`checkCallCompletion`), and
 * no span's text holds a marker.
 */
export const checkWatchSpans = (
  spans: ReadonlyArray<Tracer.NativeSpan>,
  watch: {
    readonly operation: GitHub.AnyRoute;
    readonly every: number;
    readonly exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>;
    readonly reads: ReadonlyArray<{
      readonly status?: number | undefined;
      readonly failed?: boolean;
    }>;
    readonly markers: ReadonlyArray<string>;
  },
) => {
  const watches = spans.filter((span) => span.name === "github.watch");
  const children = spans.filter((span) => span.name === "github.call");

  expect(spans.map((span) => span.name)).toEqual([
    "github.watch",
    ...watch.reads.map(() => "github.call"),
  ]);
  expect(watches).toHaveLength(1);

  const [root] = watches;

  checkCallCompletion(root, watch.exit, "", "", "github.watch");
  expect(attribute(root, "kalfa.github.every")).toBe(watch.every);
  expect(Option.isNone(root?.parent ?? Option.none())).toBe(true);

  for (const [index, child] of children.entries()) {
    const read = watch.reads[index];
    const label = `read ${index + 1}`;

    expect(Option.getOrUndefined(child.parent)?.spanId, label).toBe(root?.spanId);
    checkCallCompletion(child, read?.failed === true ? watch.exit : Exit.void, "", "", label);
    expect(attribute(child, "kalfa.github.read"), label).toBe(index + 1);
    expect(attribute(child, "http.response.status_code"), label).toBe(read?.status);
  }

  for (const span of spans) {
    expect(attribute(span, "http.request.method"), span.name).toBe("GET");
    expect(attribute(span, "kalfa.github.operation"), span.name).toBe(watch.operation.route);

    const text = `${spanText(span)}\n${span.status._tag === "Ended" ? rendered(span.status.exit) : ""}`;

    for (const marker of watch.markers) {
      expect(text, span.name).not.toContain(marker);
    }
  }
};

/** An interval in ms, as the root span holds it. */
export const millis = (input: Duration.Input) => Duration.toMillis(Duration.fromInputUnsafe(input));
