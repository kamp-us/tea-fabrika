// The values and generators the laws of `@kalfa/codehost/github` share: GitHub's own JSON for a change request, a fake GitHub
// that answers from a cell of held change requests (the subject the shared suite runs on), a recorder of the requests the layer
// sends, the generators (A) to (I) of the plan, and for comments a fake that holds change requests, issues and comments (the subject the comment
// suite runs on) and the client failures (e1) to (e9) and (g) at each step of a comment. Text, numbers, branches and commit ids come from the core's `scene`, so each
// run is new data.
//
// The fake routes below are declared here, with GitHub's own route text, and not imported from the entry point: a law reads
// what the layer sends, so a layer that sends another route text dies with "no fake answer covers".
//
// A generator's reach is part of its law, as in the core: each `reached...` names the classes the plan lists, read off the
// drawn value itself.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Arbitrary, Context, DateTime, Duration, Effect, Hash, Layer, Match, Option, Ref, Schema } from "effect";
import * as ChangeRequest from "../ChangeRequest.ts";
import { between, changeId, scene, withMost, type World, worldFrom } from "../CodeHost.test-support.ts";
import type * as CodeHostTest from "../CodeHostTest.ts";
import { onChangeRequest, onIssue } from "../Comment.test-support.ts";
import * as Comment from "../Comment.ts";
import type * as Errors from "../Errors.ts";
import * as HostAccount from "../HostAccount.ts";
import type * as Read from "../Read.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

// ---------------------------------------------------------------------------------------------------------
// The routes the fake answers, by GitHub's route text
// ---------------------------------------------------------------------------------------------------------

/** One pull request: the fake answers it by its route text, and reads nothing of the Schema. */
export const OnePull = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  success: Schema.Struct({ number: Schema.Int }),
});

/** A repository's pull requests, as pages. */
export const ManyPulls = GitHub.route("GET /repos/{owner}/{repo}/pulls", {
  success: Schema.Array(Schema.Struct({ number: Schema.Int })),
});

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

/**
 * A reply with any status, any body and any headers past the content type: for an answer GitHub's description cannot type, such
 * as a null fork, a 5xx or a rate limit.
 */
export const raw = (
  route: GitHub.RouteName,
  status: number,
  body: string,
  headers: Readonly<Record<string, string>> = {},
): GitHubTest.Answer => ({
  route,
  reply: () => ({ status, headers: { ...JSON_HEADERS, ...headers }, body }),
});

const POLL = Duration.seconds(30);

// The fake waits out a rate limit by default, as the live client does; these classes test a limit the client gave up on, so it
// fails at once.
const NEVER_WAIT = { longestWait: "0 seconds" } as const;

/** A `GitHub` service that fails every request with this error, as a live client or a rate limit does. */
const failing = (error: GitHub.GitHubError | GitHub.RateLimited): Layer.Layer<GitHub.GitHub> =>
  Layer.succeed(GitHub.GitHub, { send: () => Effect.fail(error), poll: POLL });

// ---------------------------------------------------------------------------------------------------------
// GitHub's JSON of a pull request
// ---------------------------------------------------------------------------------------------------------

interface RepositoryJson {
  readonly id: number;
  readonly full_name: string;
}

/** A pull request as GitHub sends it: the fields Code hosting reads, and a few it does not, which the layer must drop. */
interface PullJson {
  readonly number: number;
  readonly state: "open" | "closed";
  readonly draft?: boolean;
  readonly merged_at: string | null;
  readonly merge_commit_sha: string | null;
  readonly title: string;
  readonly body: string | null;
  readonly user: { readonly id: number; readonly login: string };
  readonly head: { readonly ref: string; readonly sha: string; readonly label: string; readonly repo: RepositoryJson };
  readonly base: { readonly ref: string; readonly sha: string; readonly repo: RepositoryJson };
  readonly locked: boolean;
  readonly node_id: string;
}

/** GitHub's own numeric id of a repository, the same for the same path text. */
const repositoryId = (path: string): number => (Hash.string(path) >>> 1) + 1;

/** The text with every letter in the other case: GitHub's spelling of a repository the caller wrote another way. */
const otherCase = (text: string): string =>
  [...text].map((each) => (each === each.toUpperCase() ? each.toLowerCase() : each.toUpperCase())).join("");

const MERGED_AT = "2026-11-29T10:00:00Z";

/** GitHub's JSON of a held change request: its own repository in another letter case, a fork's by its exact path. */
const toPull = (changeRequest: ChangeRequest.ChangeRequest): PullJson => {
  const own = { id: repositoryId(changeRequest.id.repository), full_name: otherCase(changeRequest.id.repository) };
  const fork = changeRequest.source.repository !== changeRequest.id.repository;
  const merged = changeRequest._tag === "Merged";

  return {
    number: changeRequest.id.number,
    state: changeRequest._tag === "Draft" || changeRequest._tag === "Open" ? "open" : "closed",
    draft: changeRequest._tag === "Draft",
    merged_at: merged ? MERGED_AT : null,
    // GitHub's test merge: a commit id on a pull that is not merged says nothing.
    merge_commit_sha: changeRequest._tag === "Merged" ? changeRequest.mergedAs : changeRequest.newest,
    title: changeRequest.title,
    body: changeRequest.description === "" ? null : changeRequest.description,
    user: { id: changeRequest.author.id, login: changeRequest.author.name },
    head: {
      ref: changeRequest.source.name,
      sha: changeRequest.newest,
      label: `x:${changeRequest.source.name}`,
      repo: fork
        ? { id: repositoryId(changeRequest.source.repository), full_name: changeRequest.source.repository }
        : own,
    },
    base: { ref: changeRequest.target, sha: changeRequest.newest, repo: own },
    locked: false,
    node_id: `PR_${changeRequest.id.number}`,
  };
};

// ---------------------------------------------------------------------------------------------------------
// The subject: a fake GitHub over a cell of held change requests
// ---------------------------------------------------------------------------------------------------------

interface Held {
  readonly held: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly failing: ReadonlyMap<Read.Name, Errors.ReadError>;
}

/** The cell the subject's fake GitHub answers from, and its controls. */
class Hosted extends Context.Service<Hosted, Ref.Ref<Held>>()("@kalfa/codehost/github/test/Hosted") {}

const asked = (request: GitHub.Request): string => `${request.params["owner"]}/${request.params["repo"]}`;

const inState = (state: GitHub.QueryValue | undefined, changeRequest: ChangeRequest.ChangeRequest): boolean =>
  state === "open"
    ? changeRequest._tag === "Draft" || changeRequest._tag === "Open"
    : state === "closed"
      ? changeRequest._tag === "Merged" || changeRequest._tag === "Closed"
      : true;

/** In pages of `size`, at least one: GitHub answers an empty list with one page of `[]`. */
const chunked = <A>(items: ReadonlyArray<A>, size: number): readonly [ReadonlyArray<A>, ...Array<ReadonlyArray<A>>] => {
  const [first = [], ...rest] = Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

  return [first, ...rest];
};

/** The reply GitHub gives for a read the subject was made to fail with this error. */
const failure = (route: GitHub.RouteName, error: Errors.ReadError): GitHubTest.Answer =>
  Match.valueTags(error, {
    HostUnavailable: () => raw(route, 503, ""),
    HostRefused: () => raw(route, 403, JSON.stringify({ message: "Resource not accessible by integration" })),
    HostUnreadable: () => raw(route, 200, "{ not json"),
    TooMany: () => ({
      route,
      reply: () => {
        throw new Error("the core counts a list, so the shared suite never sets TooMany on a host");
      },
    }),
  });

/** The fake answers for one request, made from what the cell holds now. */
const answersFor = (now: Held, request: GitHub.Request): ReadonlyArray<GitHubTest.Answer> => {
  const one = now.failing.get("changeRequest");
  const many = now.failing.get("changeRequests");
  const found = now.held.find(
    (each) => each.id.repository === asked(request) && String(each.id.number) === request.params["pull_number"],
  );
  const listed = now.held
    .filter((each) => each.id.repository === asked(request) && inState(request.query["state"], each))
    .toSorted((a, b) => b.id.number - a.id.number);

  return [
    one !== undefined
      ? failure(OnePull.route, one)
      : found === undefined
        ? GitHubTest.refuse(OnePull, { status: 404, message: "Not Found" })
        : GitHubTest.answer(OnePull, () => toPull(found)),
    many !== undefined
      ? failure(ManyPulls.route, many)
      : GitHubTest.pages(ManyPulls, chunked(listed.map(toPull), Number(request.query["per_page"] ?? 30))),
  ];
};

/** A `GitHub` service that answers each request from the cell, through `GitHubTest.layer`. */
const fromCell: Layer.Layer<GitHub.GitHub, never, Hosted> = Layer.effect(
  GitHub.GitHub,
  Hosted.use((cell) =>
    Effect.succeed(
      GitHub.GitHub.of({
        send: (request) =>
          Effect.flatMap(Ref.get(cell), (now) =>
            GitHub.GitHub.use((fake) => fake.send(request)).pipe(
              Effect.provide(GitHubTest.layer(answersFor(now, request))),
            ),
          ),
        poll: POLL,
      }),
    ),
  ),
);

/** The shared suite's subject: the layer under test over a fake GitHub that holds these change requests. */
export const subject: CodeHostTest.Subject<Hosted> = {
  host: (held, settings) =>
    CodeHostGitHub.layer(settings).pipe(
      Layer.provide(fromCell),
      Layer.provideMerge(Layer.effect(Hosted, Ref.make<Held>({ held, failing: new Map() }))),
    ),
  change: (changeRequest) =>
    Hosted.use((cell) =>
      Ref.update(cell, (now) => ({
        ...now,
        held: now.held.map((each) =>
          each.id.repository === changeRequest.id.repository && each.id.number === changeRequest.id.number
            ? changeRequest
            : each,
        ),
      })),
    ),
  fail: (name, error) =>
    Hosted.use((cell) =>
      Ref.update(cell, (now) => {
        const next = new Map(now.failing);

        Option.match(error, { onNone: () => next.delete(name), onSome: (each) => next.set(name, each) });

        return { ...now, failing: next };
      }),
    ),
};

// ---------------------------------------------------------------------------------------------------------
// A recorder of the requests the layer sends
// ---------------------------------------------------------------------------------------------------------

/** The requests a recorded `GitHub` service was sent, in order. */
class Sent extends Context.Service<Sent, Ref.Ref<ReadonlyArray<GitHub.Request>>>()(
  "@kalfa/codehost/github/test/Sent",
) {}

/** The `GitHub` service of `inner`, with every request it is sent kept in `Sent`. Each build starts with none. */
export const recorded = (inner: Layer.Layer<GitHub.GitHub>): Layer.Layer<GitHub.GitHub | Sent> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const fake = yield* GitHub.GitHub;
      const sent = yield* Sent;

      return GitHub.GitHub.of({
        send: (request) => Ref.update(sent, (all) => [...all, request]).pipe(Effect.andThen(fake.send(request))),
        poll: fake.poll,
      });
    }),
  ).pipe(Layer.provide(inner), Layer.provideMerge(Layer.effect(Sent, Ref.make<ReadonlyArray<GitHub.Request>>([]))));

/** The requests sent so far. */
export const sent: Effect.Effect<ReadonlyArray<GitHub.Request>, never, Sent> = Sent.use(Ref.get);

// ---------------------------------------------------------------------------------------------------------
// Pieces drawn from a world
// ---------------------------------------------------------------------------------------------------------

const Commit = ChangeRequest.Draft.fields.newest;

const Branch = ChangeRequest.Draft.fields.target;

const commit = (text: string): typeof Commit.Type => Schema.decodeUnknownSync(Commit)(text);

const branch = (text: string): typeof Branch.Type => Schema.decodeUnknownSync(Branch)(text);

type Tag = ChangeRequest.ChangeRequest["_tag"];

/** A change request written by hand: the class and every field, as the plan's table says GitHub's JSON reads. */
interface Written {
  readonly tag: Tag;
  readonly id: ChangeRequest.ChangeRequestId;
  readonly source: ChangeRequest.SourceBranch;
  readonly target: string;
  readonly newest: string;
  readonly mergedAs: string;
  readonly title: string;
  readonly description: string;
  readonly author: HostAccount.HostAccount;
}

const written = (spec: Written): ChangeRequest.ChangeRequest => {
  const fields = {
    id: spec.id,
    source: spec.source,
    target: branch(spec.target),
    newest: commit(spec.newest),
    title: spec.title,
    description: spec.description,
    author: spec.author,
  };

  return Match.value(spec.tag).pipe(
    Match.when("Draft", () => new ChangeRequest.Draft(fields)),
    Match.when("Open", () => new ChangeRequest.Open(fields)),
    Match.when("Closed", () => new ChangeRequest.Closed(fields)),
    Match.when("Merged", () => new ChangeRequest.Merged({ ...fields, mergedAs: commit(spec.mergedAs) })),
    Match.exhaustive,
  );
};

/** What one pull is: GitHub's JSON, and the change request the plan's table says it reads as. */
interface Case {
  readonly label: string;
  readonly pull: PullJson;
  /** The change request, as its parts. */
  readonly spec: Written;
  readonly expected: ChangeRequest.ChangeRequest;
}

/** The seven classes of (A): how GitHub writes the state of a pull request, and the class it reads as. */
const CLASSES: ReadonlyArray<{
  readonly label: string;
  readonly state: "open" | "closed";
  readonly draft: boolean | undefined;
  readonly merged: boolean;
  readonly sha: boolean;
  readonly tag: Tag;
}> = [
  { label: "an open draft", state: "open", draft: true, merged: false, sha: false, tag: "Draft" },
  { label: "an open pull", state: "open", draft: false, merged: false, sha: false, tag: "Open" },
  { label: "an open pull with no draft key", state: "open", draft: undefined, merged: false, sha: false, tag: "Open" },
  { label: "a closed draft", state: "closed", draft: true, merged: false, sha: false, tag: "Closed" },
  { label: "a closed pull with a test merge", state: "closed", draft: false, merged: false, sha: true, tag: "Closed" },
  { label: "an open pull with a test merge", state: "open", draft: false, merged: false, sha: true, tag: "Open" },
  { label: "a merged pull", state: "closed", draft: false, merged: true, sha: true, tag: "Merged" },
];

/** The bodies of (C): GitHub's `null`, its empty text, and a text. */
const BODIES = ["null", "empty", "text"] as const;

/** The sources of (B): the repository itself, which GitHub spells in another case, and a fork's, by id. */
const SOURCES = ["own", "fork"] as const;

/** Every pull of (A) by (B) by (C), each with the change request written by hand for it, numbered from `from` in `repository`. */
export const casesOf = (world: World, from: number): ReadonlyArray<Case> => {
  const { repository, other } = world;
  const [one, two] = world.scene.branches;
  const newest = `a${world.scene.hexes[0]}`;
  const mergedAs = `b${world.scene.hexes[1]}`;
  const own = { id: repositoryId(repository), full_name: otherCase(repository) };
  const fork = { id: repositoryId(other), full_name: other };
  const author = new HostAccount.HostAccount({
    id: Schema.decodeUnknownSync(HostAccount.AccountId)(world.scene.account),
    name: `${world.marker} ${world.scene.words[0]}`,
  });

  return CLASSES.flatMap((each, c) =>
    SOURCES.flatMap((source, s) =>
      BODIES.map((body, b): Case => {
        const number = from + c * SOURCES.length * BODIES.length + s * BODIES.length + b;
        const name = `${source === "own" ? one : two}-${number}`;
        const text = `${world.marker} ${world.scene.words[(c + b) % 3]}\n\n${world.scene.words[(s + 1) % 3]}`;
        const title = `${world.marker} ${world.scene.words[c % 3]} 设`;

        const spec: Written = {
          tag: each.tag,
          id: changeId(repository, number),
          source: new ChangeRequest.SourceBranch({
            repository: source === "own" ? repository : other,
            name: branch(name),
          }),
          target: "main",
          newest,
          mergedAs,
          title,
          description: body === "text" ? text : "",
          author,
        };

        return {
          spec,
          label: `${each.label}, from ${source === "own" ? "the repository itself" : "a fork"}, body ${body}`,
          pull: {
            number,
            state: each.state,
            ...(each.draft === undefined ? {} : { draft: each.draft }),
            merged_at: each.merged ? MERGED_AT : null,
            merge_commit_sha: each.sha ? mergedAs : null,
            title,
            body: body === "null" ? null : body === "empty" ? "" : text,
            user: { id: author.id, login: author.name },
            head: { ref: name, sha: newest, label: `x:${name}`, repo: source === "own" ? own : fork },
            base: { ref: "main", sha: newest, repo: own },
            locked: false,
            node_id: `PR_${number}`,
          },
          expected: written(spec),
        };
      }),
    ),
  );
};

/** The classes (A), (B) and (C) a list of cases reaches, each read off GitHub's JSON, in the plan's order. */
export const reachedCases = (cases: ReadonlyArray<Case>, world: World): string => {
  const pulls = cases.map((each) => each.pull);
  const ownRepo = (pull: PullJson) => pull.head.repo.id === pull.base.repo.id;

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    ["A1", pulls.some((p) => p.state === "open" && p.draft === true)],
    ["A2", pulls.some((p) => p.state === "open" && p.draft === false && p.merge_commit_sha === null)],
    ["A3", pulls.some((p) => p.state === "open" && p.draft === undefined)],
    ["A4", pulls.some((p) => p.state === "closed" && p.draft === true && p.merged_at === null)],
    ["A5", pulls.some((p) => p.state === "closed" && p.merged_at === null && p.merge_commit_sha !== null)],
    ["A6", pulls.some((p) => p.state === "open" && p.merge_commit_sha !== null)],
    ["A7", pulls.some((p) => p.state === "closed" && p.merged_at !== null && p.merge_commit_sha !== null)],
    ["B1", pulls.some((p) => ownRepo(p) && p.base.repo.full_name !== world.repository)],
    ["B2", pulls.some((p) => !ownRepo(p))],
    ["C1", pulls.some((p) => p.body === null)],
    ["C2", pulls.some((p) => p.body === "")],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join(" ");
};

export const REACHED_CASES = "A1 A2 A3 A4 A5 A6 A7 B1 B2 C1 C2";

/** One drawn world, from the core's scene. */
export const worlds: Arbitrary.Arbitrary<World> = scene.pipe(Arbitrary.map(worldFrom));

// ---------------------------------------------------------------------------------------------------------
// (D): answers the layer cannot read, each broken one way from a readable pull
// ---------------------------------------------------------------------------------------------------------

/** A readable pull's JSON as a plain object, so one field can be broken past what GitHub's description types. */
type Loose = Record<string, Schema.Json>;

const loose = (value: object): Loose => Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(value);

const REQUIRED = ["number", "state", "title", "body", "user", "head", "base", "merged_at", "merge_commit_sha"] as const;

/** One unreadable answer: its class and its JSON. */
interface Unreadable {
  readonly label: string;
  readonly json: Loose;
}

/** Every class of (D), from a readable open pull of `world` numbered `number`, with `required` naming the field to leave out. */
export const unreadable = (
  world: World,
  number: number,
  required: (typeof REQUIRED)[number],
): ReadonlyArray<Unreadable> => {
  const [base] = casesOf(world, number).filter((each) => each.expected._tag === "Open");

  if (base === undefined) {
    throw new Error("the cases hold an open pull");
  }

  const pull = { ...base.pull, number };
  const json = loose(pull);
  const headWith = (key: string, value: Schema.Json): Loose => ({
    ...json,
    head: { ...loose(pull.head), [key]: value },
  });
  const { [required]: _left, ...missing } = json;

  return [
    { label: "a fork that is gone (head.repo null)", json: headWith("repo", null) },
    { label: "an account that is gone (user null)", json: { ...json, user: null } },
    {
      label: "merged with no merge commit",
      json: { ...json, state: "closed", merged_at: MERGED_AT, merge_commit_sha: null },
    },
    // It has its merge commit, so only the open state is wrong.
    {
      label: "merged and still open",
      json: { ...json, state: "open", merged_at: MERGED_AT, merge_commit_sha: `b${world.scene.hexes[1]}` },
    },
    { label: "a state GitHub never sends", json: { ...json, state: "merged" } },
    { label: "a source branch git refuses", json: headWith("ref", `${world.scene.branches[0]}..x`) },
    { label: "a newest commit that is not a commit id", json: headWith("sha", `z${world.scene.hexes[0].slice(0, 6)}`) },
    {
      label: "a fork whose name is not a repository path",
      json: headWith("repo", { id: repositoryId(world.other), full_name: `x${world.scene.parts[0]}` }),
    },
    { label: `a required field left out (${required})`, json: missing },
  ];
};

export const UNREADABLE_CLASSES = 9;

/** A drawn world, a number and the required field (D) leaves out. */
export const unreadables = Arbitrary.all({
  world: worlds,
  required: Arbitrary.schema(Schema.Literals(REQUIRED)),
  place: between(0, 40),
});

// ---------------------------------------------------------------------------------------------------------
// (E): each failure of the client
// ---------------------------------------------------------------------------------------------------------

type Expected = "HostUnavailable" | "HostRefused" | "HostUnreadable";

/** One failure of the client, how a fake makes it on each route, and what each kind of read gives: an error's tag, or none. */
interface ClientFailure {
  readonly label: string;
  readonly answers: (route: GitHub.RouteName) => Layer.Layer<GitHub.GitHub>;
  readonly one: Expected | "none";
  readonly list: Expected;
}

const replying =
  (status: number, body: Record<string, string>, headers: Readonly<Record<string, string>> = {}) =>
  (route: GitHub.RouteName) =>
    GitHubTest.layer([raw(route, status, JSON.stringify(body), headers)], NEVER_WAIT);

const failingWith =
  (reason: (route: GitHub.RouteName) => GitHub.GitHubError | GitHub.RateLimited) => (route: GitHub.RouteName) =>
    failing(reason(route));

/** Every class of (E), with GitHub's text drawn around its words. */
export const clientFailures = (word: string, until: DateTime.Utc): ReadonlyArray<ClientFailure> => {
  const refused = (status: number, message: string | undefined): ClientFailure => ({
    label: `ClientError ${status}${message === undefined ? " with no message" : `: ${message}`}`,
    answers: replying(status, message === undefined ? {} : { message, documentation_url: "https://docs.github.com" }),
    one: "HostRefused",
    list: "HostRefused",
  });
  const unavailable = (label: string, answers: ClientFailure["answers"]): ClientFailure => ({
    label,
    answers,
    one: "HostUnavailable",
    list: "HostUnavailable",
  });
  const github = (route: GitHub.RouteName, reason: GitHub.GitHubError["reason"]) =>
    new GitHub.GitHubError({ operation: route, reason });

  return [
    refused(401, `Bad credentials ${word}`),
    refused(403, `Resource not accessible by integration ${word}`),
    refused(403, undefined),
    unavailable(
      "403, a primary rate limit",
      replying(
        403,
        { message: `API rate limit exceeded for installation ID ${word}.` },
        { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(DateTime.toEpochMillis(until) / 1000) },
      ),
    ),
    refused(403, `API rate limit exceeded for installation ID ${word}.`),
    unavailable(
      "403, a secondary rate limit",
      replying(403, { message: `You have exceeded a secondary rate limit. ${word}` }),
    ),
    { label: "ClientError 404", answers: replying(404, { message: "Not Found" }), one: "none", list: "HostRefused" },
    refused(410, `Gone ${word}`),
    refused(422, `Validation Failed ${word}`),
    unavailable("429", replying(429, { message: `Too many requests ${word}` })),
    unavailable("ServerError 500", replying(500, {})),
    unavailable("ServerError 502", replying(502, {})),
    unavailable("ServerError 503", replying(503, {})),
    unavailable(
      "Unavailable",
      failingWith((route) => github(route, new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error(word) }))),
    ),
    {
      label: "Undecodable, side answer",
      answers: (route) => GitHubTest.layer([raw(route, 200, `{ ${word}`)]),
      one: "HostUnreadable",
      list: "HostUnreadable",
    },
    {
      label: "Undecodable, side answer, from the service",
      answers: failingWith((route) => github(route, new GitHub.Undecodable({ side: "answer", message: word }))),
      one: "HostUnreadable",
      list: "HostUnreadable",
    },
    {
      label: "Undecodable, side input",
      answers: failingWith((route) => github(route, new GitHub.Undecodable({ side: "input", message: word }))),
      one: "HostRefused",
      list: "HostRefused",
    },
    // A login that failed when its token was asked again: an outage under it is the host unavailable, any other cause is
    // access that is missing.
    ...(
      [
        ["KeyRefused", new GitHub.KeyRefused({ message: word }), "HostRefused"],
        ["ClientError 401", new GitHub.ClientError({ status: 401, message: `Bad credentials ${word}` }), "HostRefused"],
        ["Undecodable", new GitHub.Undecodable({ side: "answer", message: word }), "HostRefused"],
        ["ServerError 502", new GitHub.ServerError({ status: 502, mayHaveApplied: true }), "HostUnavailable"],
        ["Unavailable", new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(word) }), "HostUnavailable"],
      ] as const
    ).map(([name, cause, expected]): ClientFailure => ({
      label: `LoginFailed, ${name}`,
      answers: failingWith((route) => github(route, new GitHub.LoginFailed({ login: "installation", cause }))),
      one: expected,
      list: expected,
    })),
    ...(["primary", "secondary"] as const).map((limit) =>
      unavailable(
        `RateLimited ${limit}`,
        failingWith(
          (route) =>
            new GitHub.RateLimited({
              operation: route,
              until,
              limit,
            }),
        ),
      ),
    ),
  ];
};

export const CLIENT_FAILURE_CLASSES = 24;

/** A drawn world, whose words GitHub's texts are written around, and a time a rate limit lasts until. */
export const failures = Arbitrary.all({ world: worlds, seconds: between(1, 4_000_000) });

// ---------------------------------------------------------------------------------------------------------
// (F): a list over several pages
// ---------------------------------------------------------------------------------------------------------

/** A drawn list: the page size GitHub uses, the limit, how many pulls the filter drops before each one it passes, and the pages past. */
interface Paging {
  readonly world: World;
  readonly size: number;
  readonly most: number;
  readonly gaps: ReadonlyArray<number>;
  readonly past: number;
}

export const pagings: Arbitrary.Arbitrary<Paging> = Arbitrary.all({
  world: worlds,
  size: between(1, 3),
  most: between(1, 5),
  gaps: Arbitrary.array(between(0, 2), { minLength: 6, maxLength: 6 }),
  past: between(1, 2),
});

/** Pulls of the world's repository from `from`: `passing` open ones (the filter's), each after its gap of drafts it drops. */
export const pagedPulls = (
  paging: Paging,
  passing: number,
): { readonly pulls: ReadonlyArray<PullJson>; readonly passed: ReadonlyArray<ChangeRequest.ChangeRequest> } => {
  const open = casesOf(paging.world, 1).find((each) => each.expected._tag === "Open" && each.pull.body !== null);
  const draft = casesOf(paging.world, 1).find((each) => each.expected._tag === "Draft" && each.pull.body !== null);

  if (open === undefined || draft === undefined) {
    throw new Error("the cases hold an open pull and a draft");
  }

  const pulls: Array<PullJson> = [];
  const passed: Array<ChangeRequest.ChangeRequest> = [];
  const at = (pull: PullJson, number: number): PullJson => ({ ...pull, number });

  for (let index = 0; index < passing; index++) {
    for (let gap = 0; gap < (paging.gaps[index] ?? 0); gap++) {
      pulls.push(at(draft.pull, 1000 + pulls.length));
    }

    const number = 1000 + pulls.length;
    pulls.push(at(open.pull, number));
    passed.push(written({ ...open.spec, id: changeId(paging.world.repository, number) }));
  }

  return { pulls, passed };
};

// ---------------------------------------------------------------------------------------------------------
// (G): filters by their states
// ---------------------------------------------------------------------------------------------------------

/** What GitHub's `state` query must be for a filter's states, by the plan's rule: written here, not by the layer's. */
export const stateFor = (states: ReadonlyArray<Tag> | undefined): "open" | "closed" | "all" =>
  states === undefined
    ? "all"
    : states.every((each) => each === "Draft" || each === "Open")
      ? "open"
      : states.every((each) => each === "Merged" || each === "Closed")
        ? "closed"
        : "all";

const stateLists = Arbitrary.array(Arbitrary.schema(ChangeRequest.State), { minLength: 1, maxLength: 5 });

/** Drawn filters, with and without a source, and one of each kind the plan names so every run reaches them. */
export const filterSets = Arbitrary.all({
  world: worlds,
  drawn: Arbitrary.array(stateLists, { minLength: 4, maxLength: 12 }),
  withSource: Arbitrary.schema(Schema.Boolean),
});

export const filtersOf = (
  world: World,
  drawn: ReadonlyArray<ReadonlyArray<Tag>>,
  withSource: boolean,
): ReadonlyArray<ChangeRequest.Filter> => {
  const source = withSource
    ? { source: new ChangeRequest.SourceBranch({ repository: world.repository, name: world.shared }) }
    : {};
  const kinds: ReadonlyArray<ReadonlyArray<Tag> | undefined> = [
    undefined,
    ["Open"],
    ["Draft", "Open"],
    ["Closed", "Merged"],
    ["Draft", "Merged"],
    ...drawn,
  ];

  return kinds.map((states) => {
    const [first, ...rest] = states ?? [];

    return new ChangeRequest.Filter({ ...(first === undefined ? {} : { states: [first, ...rest] }), ...source });
  });
};

/** The kinds of (G) a list of filters reaches. */
export const reachedFilters = (filters: ReadonlyArray<ChangeRequest.Filter>): string =>
  [
    ["none", filters.some((each) => each.states === undefined)],
    ["open", filters.some((each) => each.states !== undefined && stateFor(each.states) === "open")],
    ["closed", filters.some((each) => each.states !== undefined && stateFor(each.states) === "closed")],
    ["mixed", filters.some((each) => each.states !== undefined && stateFor(each.states) === "all")],
  ]
    .flatMap(([name, yes]) => (yes === true ? [name] : []))
    .join(" ");

// ---------------------------------------------------------------------------------------------------------
// Comments: the routes the fake answers, by GitHub's route text
// ---------------------------------------------------------------------------------------------------------

/** One issue: GitHub answers a pull request here too, with `pull_request`. */
export const OneIssue = GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}", {
  success: Schema.Struct({ number: Schema.Int }),
});

/** The comment, on an issue or a pull request alike. */
export const PostAComment = GitHub.route("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", {
  payload: Schema.Struct({ body: Schema.String }),
  success: Schema.Struct({ id: Schema.Int }),
});

const Posted = Schema.Struct({ body: Schema.String });

/** GitHub's own ids of comments start far past 2^32, as they do today. */
const FIRST_COMMENT = 7_300_000_000;

/** GitHub's JSON of a pull request read as an issue: its number, and the `pull_request` key that says it is one. */
const pullAsIssue = (repository: string, number: number) => ({
  number,
  title: "a pull request",
  pull_request: {
    url: `https://api.github.com/repos/${repository}/pulls/${number}`,
    html_url: `https://github.com/${repository}/pull/${number}`,
    diff_url: `https://github.com/${repository}/pull/${number}.diff`,
    patch_url: `https://github.com/${repository}/pull/${number}.patch`,
  },
});

// ---------------------------------------------------------------------------------------------------------
// The comment subject: a fake GitHub over a cell of change requests, issues and comments
// ---------------------------------------------------------------------------------------------------------

interface Commented {
  readonly seed: CodeHostTest.CommentSeed;
  readonly comments: ReadonlyArray<CodeHostTest.HeldComment>;
  readonly trouble: Option.Option<CodeHostTest.Trouble>;
}

/** The cell the comment subject's fake GitHub answers from and posts into. */
class Commenting extends Context.Service<Commenting, Ref.Ref<Commented>>()("@kalfa/codehost/github/test/Commenting") {}

/** The answer GitHub gives one request, from what the cell holds now, and the cell after it: only a post that lands changes it. */
type Response = readonly [ReadonlyArray<GitHubTest.Answer>, Commented];

const respond = (now: Commented, request: GitHub.Request): Response => {
  const repository = asked(request);
  const number = Number(request.params["pull_number"] ?? request.params["issue_number"]);
  const pull = now.seed.changeRequests.find((each) => each.id.repository === repository && each.id.number === number);
  const issue = now.seed.issues.find((each) => each.repository === repository && each.number === number);
  const notFound = (op: GitHub.AnyRoute) => [GitHubTest.refuse(op, { status: 404, message: "Not Found" })];

  switch (request.route) {
    case OnePull.route:
      return [pull === undefined ? notFound(OnePull) : [GitHubTest.answer(OnePull, () => toPull(pull))], now];
    case OneIssue.route:
      return [
        pull !== undefined
          ? [GitHubTest.answer(OneIssue, () => pullAsIssue(repository, number))]
          : issue !== undefined
            ? [GitHubTest.answer(OneIssue, () => ({ number, title: "an issue" }))]
            : notFound(OneIssue),
        now,
      ];
    case PostAComment.route: {
      // GitHub's one number list: the number is a pull request's or an issue's, and the comment lands on that one.
      const on: Option.Option<Comment.Target> =
        pull !== undefined
          ? Option.some(onChangeRequest(pull.id.repository, number))
          : issue !== undefined
            ? Option.some(onIssue(issue.repository, number))
            : Option.none();

      if (Option.isNone(on)) {
        return [notFound(PostAComment), now];
      }

      const serial = FIRST_COMMENT + now.comments.length + 1;
      const id = Schema.decodeUnknownSync(Comment.CommentId)(serial);
      const text = Schema.decodeUnknownSync(Posted)(request.body).body;
      const held: Commented = { ...now, comments: [...now.comments, { id, on: on.value, text }] };
      const kind = pull === undefined ? "issues" : "pull";
      const posted = () => ({
        id: serial,
        html_url: `https://github.com/${repository}/${kind}/${number}#issuecomment-${id}`,
        body: text,
      });

      return Option.match(now.trouble, {
        onNone: (): Response => [[GitHubTest.answer(PostAComment, posted, { status: 201 })], held],
        onSome: (trouble) =>
          Match.valueTags(trouble, {
            HostUnavailable: (): Response => [
              [raw(PostAComment.route, 429, JSON.stringify({ message: "Too many requests" }))],
              now,
            ],
            HostRefused: (): Response => [
              [GitHubTest.refuse(PostAComment, { status: 403, message: "Resource not accessible by integration" })],
              now,
            ],
            // GitHub answers 502 though the comment may be up: it is, exactly when the trouble says it applies.
            Unclear: ({ applies }): Response => [[raw(PostAComment.route, 502, "")], applies ? held : now],
          }),
      });
    }
    default:
      return [[], now];
  }
};

/** A `GitHub` service that answers each request from the comment cell, through `GitHubTest.layer`. */
const fromComments: Layer.Layer<GitHub.GitHub, never, Commenting> = Layer.effect(
  GitHub.GitHub,
  Commenting.use((cell) =>
    Effect.succeed(
      GitHub.GitHub.of({
        send: (request) =>
          Effect.flatMap(
            Ref.modify(cell, (now) => respond(now, request)),
            (answers) =>
              GitHub.GitHub.use((fake) => fake.send(request)).pipe(
                Effect.provide(GitHubTest.layer(answers, NEVER_WAIT)),
              ),
          ),
        poll: POLL,
      }),
    ),
  ),
);

/** The comment suite's subject: the layer under test over a fake GitHub that holds these change requests and issues. */
export const commentSubject: CodeHostTest.CommentSubject<Commenting> = {
  host: (seed) =>
    CodeHostGitHub.layer(withMost(1000)).pipe(
      Layer.provide(fromComments),
      Layer.provideMerge(Layer.effect(Commenting, Ref.make<Commented>({ seed, comments: [], trouble: Option.none() }))),
    ),
  comments: Commenting.use((cell) => Effect.map(Ref.get(cell), (now) => now.comments)),
  trouble: (trouble) => Commenting.use((cell) => Ref.update(cell, (now) => ({ ...now, trouble }))),
};

// ---------------------------------------------------------------------------------------------------------
// Comments over a plain fake, and the failures at each step
// ---------------------------------------------------------------------------------------------------------

/** A fake that holds every number asked, as the kind asked, and answers the post with this id and a link of the asked path. */
export const anyTarget = (id: number): Layer.Layer<GitHub.GitHub> =>
  GitHubTest.layer([
    GitHubTest.answer(OnePull, ({ params }) => ({ number: Number(params["pull_number"]) })),
    GitHubTest.answer(OneIssue, ({ params }) => ({ number: Number(params["issue_number"]) })),
    GitHubTest.answer(PostAComment, ({ params }) => ({ id, html_url: linkOf(params, id) }), { status: 201 }),
  ]);

/** The link GitHub writes for a comment: the asked owner, repository and number. */
export const linkOf = (params: Readonly<Record<string, string>>, id: number): string =>
  `https://github.com/${params["owner"]}/${params["repo"]}/issues/${params["issue_number"]}#issuecomment-${id}`;

/** A `GitHub` service whose answers to one route come from `failing`, and to every other from `happy`. */
export const steppedOver = (
  route: GitHub.RouteName,
  failingLayer: Layer.Layer<GitHub.GitHub>,
  happy: Layer.Layer<GitHub.GitHub>,
): Layer.Layer<GitHub.GitHub> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const bad = yield* GitHub.GitHub.use(Effect.succeed).pipe(Effect.provide(failingLayer));
      const good = yield* GitHub.GitHub.use(Effect.succeed).pipe(Effect.provide(happy));

      return GitHub.GitHub.of({
        send: (request) => (request.route === route ? bad.send(request) : good.send(request)),
        poll: good.poll,
      });
    }),
  );

/** What a comment gives on GitHub: a comment, or the tag of a core error. */
type CommentOutcome = "a comment" | "HostUnavailable" | "HostRefused" | "HostUnreadable" | "WriteMayHaveApplied";

/** One failure of the client, how a fake makes it on a route answered with a 2xx of `ok`, and what a comment gives when it is at the check and at the post. */
interface StepFailure {
  readonly label: string;
  readonly answers: (route: GitHub.RouteName, ok: number) => Layer.Layer<GitHub.GitHub>;
  readonly check: CommentOutcome;
  readonly post: CommentOutcome;
}

/** (e1) to (e7) and (e9), with GitHub's text drawn around its words. */
export const stepFailures = (word: string, until: DateTime.Utc): ReadonlyArray<StepFailure> => {
  const always =
    (
      label: string,
      answers: (route: GitHub.RouteName, ok: number) => Layer.Layer<GitHub.GitHub>,
      check: CommentOutcome,
      post: CommentOutcome,
    ) =>
    (): StepFailure => ({ label, answers, check, post });
  const replying =
    (status: number, body: Record<string, string>, headers: Readonly<Record<string, string>> = {}) =>
    (route: GitHub.RouteName) =>
      GitHubTest.layer([raw(route, status, JSON.stringify(body), headers)], NEVER_WAIT);
  const throwing = (reason: GitHub.GitHubError["reason"]) => (route: GitHub.RouteName) =>
    failing(new GitHub.GitHubError({ operation: route, reason }));

  return [
    ...(["primary", "secondary"] as const).map((limit) =>
      always(
        `(e1) RateLimited ${limit}`,
        (route) => failing(new GitHub.RateLimited({ operation: route, until, limit })),
        "HostUnavailable",
        "HostUnavailable",
      )(),
    ),
    always("(e2) 429", replying(429, { message: `Too many ${word}` }), "HostUnavailable", "HostUnavailable")(),
    always(
      "(e2) 403, a primary rate limit",
      replying(
        403,
        { message: `API rate limit exceeded for installation ID ${word}.` },
        { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(DateTime.toEpochMillis(until) / 1000) },
      ),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    // The client reads a limit from GitHub's headers, never its text: the primary limit's words alone are a 403 like any other.
    always(
      "(e3) ClientError 403, the primary limit's text and no header",
      replying(403, { message: `API rate limit exceeded for installation ID ${word}.` }),
      "HostRefused",
      "HostRefused",
    )(),
    always(
      "(e2) 403, a secondary rate limit",
      replying(403, { message: `You have exceeded a secondary rate limit. ${word}` }),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    ...[
      [403, `Resource not accessible by integration ${word}`],
      [404, "Not Found"],
      [410, `Gone ${word}`],
      [422, `Validation Failed ${word}`],
    ].map(([status, message]) =>
      always(
        `(e3) ClientError ${status}`,
        replying(Number(status), { message: String(message) }),
        "HostRefused",
        "HostRefused",
      )(),
    ),
    ...[500, 502, 503].map((status) =>
      always(`(e4) ServerError ${status}`, replying(status, {}), "HostUnavailable", "WriteMayHaveApplied")(),
    ),
    always(
      "(e5) Unavailable, may have applied",
      throwing(new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(word) })),
      "HostUnavailable",
      "WriteMayHaveApplied",
    )(),
    always(
      "(e5) Unavailable, never left",
      throwing(new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error(word) })),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    always(
      "(e6) Undecodable input",
      throwing(new GitHub.Undecodable({ side: "input", message: word })),
      "HostRefused",
      "HostRefused",
    )(),
    // (e9) A login that failed when its token was asked again, before the request went out: nothing was posted, so the
    // check and the post give the read's error, an outage under it unavailable and any other cause refused.
    ...(
      [
        ["KeyRefused", new GitHub.KeyRefused({ message: word }), "HostRefused"],
        ["ClientError 401", new GitHub.ClientError({ status: 401, message: `Bad credentials ${word}` }), "HostRefused"],
        ["Undecodable", new GitHub.Undecodable({ side: "answer", message: word }), "HostRefused"],
        ["ServerError 502", new GitHub.ServerError({ status: 502, mayHaveApplied: true }), "HostUnavailable"],
        ["Unavailable", new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(word) }), "HostUnavailable"],
      ] as const
    ).map(([name, cause, expected]) =>
      always(
        `(e9) LoginFailed, ${name}`,
        throwing(new GitHub.LoginFailed({ login: "installation", cause })),
        expected,
        expected,
      )(),
    ),
    always(
      "(e7) Undecodable answer, a body that is no JSON",
      (route, ok) => GitHubTest.layer([raw(route, ok, `{ ${word}`)]),
      "HostUnreadable",
      "WriteMayHaveApplied",
    )(),
    always(
      "(e7) Undecodable answer, a status the client does not read",
      (route) => GitHubTest.layer([raw(route, 302, "")]),
      "HostUnreadable",
      "WriteMayHaveApplied",
    )(),
    always(
      "(e7) Undecodable answer, from the service",
      throwing(new GitHub.Undecodable({ side: "answer", message: word })),
      "HostUnreadable",
      "WriteMayHaveApplied",
    )(),
  ];
};

export const STEP_FAILURE_CLASSES = 24;

/** (e8): a 201 the post cannot make a `Comment` of. Each may have posted. */
export const badPosts = (id: number): ReadonlyArray<readonly [label: string, body: Record<string, Schema.Json>]> => [
  ["(e8) a 201 with no id", { html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` }],
  ["(e8) a 201 with the id 0", { id: 0, html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` }],
  ["(e8) a 201 with an http link", { id, html_url: `http://github.com/o/r/issues/1#issuecomment-${id}` }],
];

/** (g) and its kin: a 2xx at the check that is not about the target asked. Each is refused, and nothing is posted. */
export const wrongChecks = (
  number: number,
): ReadonlyArray<{
  readonly label: string;
  readonly kind: "issue" | "change request";
  readonly answer: GitHubTest.Answer;
}> => [
  {
    label: "(g) an issue answer of another number, a transfer",
    kind: "issue",
    answer: GitHubTest.answer(OneIssue, () => ({ number: number + 1 })),
  },
  {
    label: "(g) a pull answer of another number",
    kind: "change request",
    answer: GitHubTest.answer(OnePull, () => ({ number: number + 1 })),
  },
  {
    label: "(w) an issue answer that is a pull request",
    kind: "issue",
    answer: GitHubTest.answer(OneIssue, () => pullAsIssue("o/r", number)),
  },
];

/** Every failure the client gives a call, built for this route, each holding the word in GitHub's own text or its cause. */
export const clientErrors = (
  mark: string,
  until: DateTime.Utc,
): ReadonlyArray<{
  readonly label: string;
  readonly error: (route: GitHub.RouteName) => GitHub.GitHubError | GitHub.RateLimited;
  /** Whether a one read of a pull request gives none for it, and so no error. */
  readonly none: boolean;
}> => {
  const github = (reason: GitHub.GitHubError["reason"]) => (route: GitHub.RouteName) =>
    new GitHub.GitHubError({ operation: route, reason });
  const client = (status: number, message: string, none = false) => ({
    label: `ClientError ${status}: ${message}`,
    error: github(new GitHub.ClientError({ status, message: `${mark} ${message}` })),
    none,
  });

  return [
    client(401, "Bad credentials"),
    client(403, "Resource not accessible by integration"),
    client(403, "API rate limit exceeded for installation"),
    client(404, "Not Found", true),
    client(410, "Gone"),
    client(422, "Validation Failed"),
    client(429, "Too many requests"),
    {
      label: "ServerError 502",
      error: github(new GitHub.ServerError({ status: 502, mayHaveApplied: true })),
      none: false,
    },
    {
      label: "Unavailable",
      error: github(new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(mark) })),
      none: false,
    },
    {
      label: "Undecodable input",
      error: github(new GitHub.Undecodable({ side: "input", message: mark })),
      none: false,
    },
    {
      label: "Undecodable answer",
      error: github(new GitHub.Undecodable({ side: "answer", message: mark })),
      none: false,
    },
    {
      label: "RateLimited",
      error: (route) => new GitHub.RateLimited({ operation: route, until, limit: "secondary", resource: mark }),
      none: false,
    },
    // A login that failed when its token was asked again: a key that cannot sign, and a GitHub outage on the token route.
    {
      label: "LoginFailed, KeyRefused",
      error: github(new GitHub.LoginFailed({ login: "installation", cause: new GitHub.KeyRefused({ message: mark }) })),
      none: false,
    },
    {
      label: "LoginFailed, ServerError",
      error: github(
        new GitHub.LoginFailed({
          login: "app",
          cause: new GitHub.ServerError({ status: 502, mayHaveApplied: false }),
        }),
      ),
      none: false,
    },
  ];
};

export const CLIENT_ERROR_CLASSES = 14;

/** A `GitHub` service that fails every request with this very error. */
export const failingWithError = failing;
