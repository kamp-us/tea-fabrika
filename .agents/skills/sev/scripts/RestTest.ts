// RestTest.layer: the Rest service in memory, on the issues, labels and comments GitHub's REST API
// would hold, for the routes the sev log and the alerts read. It asks GitHub nothing. Every call is
// kept in order in `calls`, and a law makes a method refuse with `failing`, as GitHub's 502 would.
// Today's lead tooling.
import { Array as Arr, Effect, Layer, Option } from "effect";
import { Rest, RestError, type Method } from "./Rest.ts";

export type Issue = {
  readonly number: number;
  readonly title: string;
  readonly labels: ReadonlyArray<string>;
  state: "open" | "closed";
  readonly created_at: string;
  readonly pull_request?: true;
};

export type Comment = {
  readonly id: number;
  readonly issue: number;
  body: string;
  readonly author_association: string;
  /** GitHub's times for it, ISO 8601; the layer stamps each write from the world's clock. */
  readonly created_at: string;
  updated_at: string;
};

/** GitHub as the layer sees it; a law may change any of it while a store runs. */
export type World = {
  readonly issues: Array<Issue>;
  readonly comments: Array<Comment>;
  readonly labels: Set<string>;
  /** The methods that answer 502 while they are in the set. */
  readonly failing: Set<Method>;
  /** Every call, as `METHOD endpoint`, answered or refused. */
  readonly calls: Array<string>;
  /** The pull requests a land reads, by number: their state, head and branch. A merge closes one. */
  readonly pulls: Map<
    number,
    {
      state: "open" | "closed";
      readonly sha: string;
      readonly ref: string;
      readonly files?: ReadonlyArray<string>;
      merge?: string;
    }
  >;
  /** While true, GitHub makes a merge and its answer is lost on the way back, as a timeout would lose it. */
  loseMergeAnswer: boolean;
  /** How many commits main has that each head lacks, by sha; 0 when not named. */
  readonly behind: Map<string, number>;
  /** The check runs at each head, by sha. */
  readonly checks: Map<
    string,
    Array<{ readonly id: number; readonly name: string; readonly conclusion: string | null }>
  >;
  /** Each merge GitHub made, in order. */
  readonly merges: Array<{ readonly pr: number; readonly sha: string }>;
  /** GitHub's clock in ms: each write is stamped with it, then it moves a second. A law may set it. */
  clock: number;
};

/** The world's clock at its start: 2026-11-29T02:00:00Z. */
export const START = 1_795_917_600_000;

/** A comment as a law writes one straight into the world, at `at` (ISO 8601). */
export const comment = (
  id: number,
  issue: number,
  body: string,
  author_association: string,
  at = "2026-11-29T01:00:00Z",
): Comment => ({ id, issue, body, author_association, created_at: at, updated_at: at });

export const world = (issues: ReadonlyArray<Issue> = [], comments: ReadonlyArray<Comment> = []): World => ({
  issues: [...issues],
  comments: [...comments],
  labels: new Set(),
  failing: new Set(),
  calls: [],
  pulls: new Map(),
  behind: new Map(),
  checks: new Map(),
  merges: [],
  loseMergeAnswer: false,
  clock: START,
});

/** The world's clock now, as GitHub writes a time (whole seconds), moving it a second. */
const stamp = (w: World): string => {
  const at = new Date(w.clock).toISOString().replace(/\.\d{3}Z$/, "Z");
  w.clock += 1000;

  return at;
};

const json = (value: unknown) => JSON.stringify(value);

const onePage = <A>(items: ReadonlyArray<A>, query: URLSearchParams): ReadonlyArray<A> => {
  const size = Number(query.get("per_page") ?? "30");
  const page = Number(query.get("page") ?? "1");

  return items.slice((page - 1) * size, page * size);
};

const refused = (status: number, endpoint: string) =>
  Effect.fail(RestError.make({ reason: `gh api ${endpoint}: HTTP ${status}`, status }));

/** What GitHub answers `method` at `endpoint` with `fields`, by the world as it is now. */
const answer = (w: World, method: Method, endpoint: string, fields: Readonly<Record<string, string>>) => {
  const [path = "", search = ""] = endpoint.split("?");
  const query = new URLSearchParams(search);
  const parts = path.split("/");
  const tail = parts.slice(3).join("/");

  if (method === "GET" && tail === "issues") {
    const label = query.get("labels");
    const state = query.get("state") ?? "open";

    const rows = Arr.filter(
      w.issues,
      (i) => (label === null || i.labels.includes(label)) && (state === "all" || i.state === state),
    );

    return Effect.succeed(json(onePage(rows, query)));
  }

  if (method === "POST" && tail === "labels") {
    if (w.labels.has(fields["name"] ?? "")) {
      return refused(422, endpoint);
    }

    w.labels.add(fields["name"] ?? "");

    return Effect.succeed(json({ name: fields["name"] }));
  }

  if (method === "POST" && tail === "issues") {
    const number = Arr.reduce(w.issues, 0, (top, i) => Math.max(top, i.number)) + 1;
    const label = fields["labels[]"];
    w.issues.push({
      number,
      title: fields["title"] ?? "",
      labels: label === undefined ? [] : [label],
      state: "open",
      created_at: "2026-11-29T00:00:00Z",
    });

    return Effect.succeed(json({ number }));
  }

  const onIssue = /^issues\/([0-9]+)\/comments$/.exec(tail);

  if (onIssue !== null) {
    const issue = Number(onIssue[1]);

    if (method === "GET") {
      const since = query.get("since")?.replace(/\.\d{3}Z$/, "Z") ?? null;
      const rows = Arr.filter(w.comments, (c) => c.issue === issue && (since === null || c.updated_at >= since));

      return Effect.succeed(json(onePage(rows, query)));
    }

    const id = Arr.reduce(w.comments, 0, (top, c) => Math.max(top, c.id)) + 1;
    const at = stamp(w);

    const made = {
      id,
      issue,
      body: fields["body"] ?? "",
      author_association: "MEMBER",
      created_at: at,
      updated_at: at,
    };

    w.comments.push(made);

    return Effect.succeed(json(made));
  }

  const edited = /^issues\/comments\/([0-9]+)$/.exec(tail);

  if (method === "PATCH" && edited !== null) {
    const found = Arr.findFirst(w.comments, (c) => c.id === Number(edited[1]));

    if (Option.isNone(found)) {
      return refused(404, endpoint);
    }

    found.value.body = fields["body"] ?? "";
    found.value.updated_at = stamp(w);

    return Effect.succeed(json(found.value));
  }

  const pull = /^pulls\/([0-9]+)$/.exec(tail);

  if (method === "GET" && pull !== null) {
    const found = w.pulls.get(Number(pull[1]));

    return found === undefined
      ? refused(404, endpoint)
      : Effect.succeed(
          json({
            number: Number(pull[1]),
            state: found.state,
            merged: found.merge !== undefined,
            merge_commit_sha: found.merge ?? null,
            head: { sha: found.sha, ref: found.ref },
          }),
        );
  }

  const files = /^pulls\/([0-9]+)\/files$/.exec(tail);

  if (method === "GET" && files !== null) {
    const found = w.pulls.get(Number(files[1]));

    return Effect.succeed(
      json(
        onePage(
          Arr.map(found?.files ?? ["src/fix.ts"], (filename) => ({ filename })),
          query,
        ),
      ),
    );
  }

  const merge = /^pulls\/([0-9]+)\/merge$/.exec(tail);

  if (method === "PUT" && merge !== null) {
    const number = Number(merge[1]);
    const found = w.pulls.get(number);

    if (found === undefined || found.state !== "open") {
      return refused(405, endpoint);
    }

    if (fields["sha"] !== found.sha) {
      return refused(409, endpoint);
    }

    found.state = "closed";
    w.merges.push({ pr: number, sha: found.sha });
    found.merge = `${"m".repeat(39)}${w.merges.length}`;

    return w.loseMergeAnswer
      ? Effect.fail(RestError.make({ reason: `gh api ${endpoint}: timed out`, status: null }))
      : Effect.succeed(json({ sha: found.merge, merged: true }));
  }

  const compare = /^compare\/main\.\.\.([0-9a-f]+)$/.exec(tail);

  if (method === "GET" && compare !== null) {
    return Effect.succeed(json({ behind_by: w.behind.get(compare[1] ?? "") ?? 0 }));
  }

  const runs = /^commits\/([0-9a-f]+)\/check-runs$/.exec(tail);

  if (method === "GET" && runs !== null) {
    return Effect.succeed(json({ check_runs: w.checks.get(runs[1] ?? "") ?? [] }));
  }

  return refused(404, endpoint);
};

export const layer = (w: World): Layer.Layer<Rest> =>
  Layer.succeed(
    Rest,
    Rest.of({
      call: (method, endpoint, fields = {}) =>
        Effect.suspend(() => {
          w.calls.push(`${method} ${endpoint}`);

          return w.failing.has(method) ? refused(502, endpoint) : answer(w, method, endpoint, fields);
        }),
    }),
  );
