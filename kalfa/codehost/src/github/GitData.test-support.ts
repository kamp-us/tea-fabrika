import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type * as Tree from "@kalfa/git/Tree";
// A fake of GitHub's Git Data API for the host commit laws of `@kalfa/codehost/github`: blobs, folders, commits and refs held per
// repository in a cell, answered in GitHub's own JSON through `@kalfa/github/test`, so the client's real decoding runs. It is the
// subject the shared H1 to H11 laws run on (`commitSubject`), it keeps every request the layer sends, and it can be made to fail a
// ref write, to let a person move a branch right before one, to refuse one route, or to change one route's answer. Beside it:
// the recorder of docs/how-to/record-every-write.md over the commit writer, and the helpers that read a run back. The world the laws draw is
// GitDataWorld.test-support.ts.
//
// The fake answers by GitHub's route text, written here and not imported from `Routes.ts`, so a layer that sends another route dies
// with "no fake answer covers". Like GitHub, a blob or folder has one id per content, and a commit a new id each time it is posted.
// A minted id starts with `c`, `d` or `e`, so it is never a seeded one (`a…`, `b…`, `0…1`). Nothing is hashed.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import {
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Match,
  Option,
  Ref as Cell,
  Result,
  Schema,
} from "effect";
import { Base64 } from "effect/encoding";

import { withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import type * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { type File, filePath, type Held, type Seed } from "../HostCommit.test-support.ts";
import * as HostCommit from "../HostCommit.ts";
import type { Recorded } from "../Write.test-support.ts";
import * as Write from "../Write.ts";
import { raw } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

// ---------------------------------------------------------------------------------------------------------
// The routes, by GitHub's route text
// ---------------------------------------------------------------------------------------------------------

/** The nine routes of a host commit, by GitHub's route text. */
export const ROUTES = {
  commit: "GET /repos/{owner}/{repo}/git/commits/{commit_sha}",
  tree: "GET /repos/{owner}/{repo}/git/trees/{tree_sha}",
  blob: "POST /repos/{owner}/{repo}/git/blobs",
  postTree: "POST /repos/{owner}/{repo}/git/trees",
  postCommit: "POST /repos/{owner}/{repo}/git/commits",
  ref: "GET /repos/{owner}/{repo}/git/ref/{ref}",
  matching: "GET /repos/{owner}/{repo}/git/matching-refs/{ref}",
  patch: "PATCH /repos/{owner}/{repo}/git/refs/{ref}",
  postRef: "POST /repos/{owner}/{repo}/git/refs",
} as const satisfies Record<string, GitHub.RouteName>;

export type Step = keyof typeof ROUTES;

const STEPS: ReadonlyArray<Step> = [
  "commit",
  "tree",
  "blob",
  "postTree",
  "postCommit",
  "ref",
  "matching",
  "patch",
  "postRef",
];

/** Each route's place in the rule: a later step is never sent after an earlier one fails. */
export const ORDER: Readonly<Record<Step, number>> = {
  commit: 0,
  tree: 1,
  blob: 2,
  postTree: 3,
  postCommit: 4,
  ref: 5,
  matching: 5,
  patch: 6,
  postRef: 6,
};

/** The step a request is, by its route text. */
export const stepOf = (request: GitHub.Request | undefined): Step | undefined =>
  STEPS.find((step) => ROUTES[step] === request?.route);

/** The writes of a host commit: what no refused ask may send. */
export const WRITES: ReadonlyArray<Step> = ["blob", "postTree", "postCommit", "patch", "postRef"];

// ---------------------------------------------------------------------------------------------------------
// What the fake holds
// ---------------------------------------------------------------------------------------------------------

type Mode = "100644" | "100755" | "120000" | "040000" | "160000";

const TYPE: Readonly<Record<Mode, "blob" | "tree" | "commit">> = {
  "100644": "blob",
  "100755": "blob",
  "120000": "blob",
  "040000": "tree",
  "160000": "commit",
};

/** One entry of a folder, as GitHub writes it. */
interface Entry {
  readonly path: string;
  readonly mode: Mode;
  readonly type: "blob" | "tree" | "commit";
  readonly sha: string;
}

interface FakeCommit {
  readonly tree: string;
  readonly parents: ReadonlyArray<string>;
  readonly message: string;
}

interface FakeRepo {
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  readonly trees: ReadonlyMap<string, ReadonlyArray<Entry>>;
  readonly commits: ReadonlyMap<string, FakeCommit>;
  /** `refs/heads/<name>` to a commit id. */
  readonly refs: ReadonlyMap<string, string>;
}

/** How the next ref writes fail: the shared suite's trouble. */
type Trouble = CodeHostTest.Trouble;

export interface GitData {
  readonly repos: ReadonlyMap<string, FakeRepo>;
  /** The canonical text of a blob or a folder to its id: the same content has the same id, as on GitHub. */
  readonly ids: ReadonlyMap<string, string>;
  /** How many ids the fake minted. */
  readonly made: number;
  /**
   * On the two ref writes, and for `HostUnreadable` on the read right before each, so an ask that fails its own rule fails with its own
   * failure.
   */
  readonly trouble: Option.Option<Trouble>;
  /** A person's move, run once right before the next ref write. */
  readonly before: Option.Option<(data: GitData) => GitData>;
  /** An answer for one route in place of the fake's own, which then changes nothing. */
  readonly refusals: ReadonlyMap<string, GitHubTest.Answer>;
  /** A change to one route's 2xx answer body, after the fake did what it answers. */
  readonly edits: ReadonlyMap<string, (body: unknown) => unknown>;
  /** Every request sent, in order. */
  readonly sent: ReadonlyArray<GitHub.Request>;
}

const EMPTY_REPO: FakeRepo = {
  blobs: new Map(),
  trees: new Map(),
  commits: new Map(),
  refs: new Map(),
};

export const repoOf = (data: GitData, repository: string): FakeRepo =>
  data.repos.get(repository) ?? EMPTY_REPO;

export const withRepo = (data: GitData, repository: string, repo: FakeRepo): GitData => ({
  ...data,
  repos: new Map([...data.repos, [repository, repo]]),
});

export const mint = (prefix: string, n: number): string =>
  `${prefix}${n.toString(16).padStart(39, "0")}`;

/** The id of a content: the one it had, or a new one. */
const idFor = (data: GitData, prefix: string, text: string): readonly [GitData, string] => {
  const had = data.ids.get(text);

  if (had !== undefined) {
    return [data, had];
  }

  const id = mint(prefix, data.made + 1);

  return [{ ...data, made: data.made + 1, ids: new Map([...data.ids, [text, id]]) }, id];
};

const canonicalTree = (entries: ReadonlyArray<Entry>): string =>
  `tree ${entries
    .map((each) => `${each.mode} ${each.type} ${each.sha} ${each.path}`)
    .toSorted()
    .join("\n")}`;

const putBlob = (
  data: GitData,
  repository: string,
  bytes: Uint8Array,
): readonly [GitData, string] => {
  const [next, id] = idFor(data, "d", `blob ${[...bytes].join(",")}`);
  const repo = repoOf(next, repository);

  return [
    withRepo(next, repository, { ...repo, blobs: new Map([...repo.blobs, [id, bytes.slice()]]) }),
    id,
  ];
};

export const putTree = (
  data: GitData,
  repository: string,
  entries: ReadonlyArray<Entry>,
): readonly [GitData, string] => {
  const [next, id] = idFor(data, "e", canonicalTree(entries));
  const repo = repoOf(next, repository);
  const sorted = entries.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  return [
    withRepo(next, repository, { ...repo, trees: new Map([...repo.trees, [id, sorted]]) }),
    id,
  ];
};

export const putCommit = (
  data: GitData,
  repository: string,
  commit: FakeCommit,
  id?: string,
): readonly [GitData, string] => {
  const made = id ?? mint("c", data.made + 1);
  const next = id === undefined ? { ...data, made: data.made + 1 } : data;
  const repo = repoOf(next, repository);

  return [
    withRepo(next, repository, { ...repo, commits: new Map([...repo.commits, [made, commit]]) }),
    made,
  ];
};

export const setRef = (
  data: GitData,
  repository: string,
  name: string,
  to: Option.Option<string>,
): GitData => {
  const repo = repoOf(data, repository);
  const refs = new Map(repo.refs);

  Option.match(to, { onNone: () => refs.delete(name), onSome: (sha) => refs.set(name, sha) });

  return withRepo(data, repository, { ...repo, refs });
};

/** Files with their paths below a folder, as one folder of entries, each folder below it made first. */
const folderOf = (
  data: GitData,
  repository: string,
  files: ReadonlyArray<readonly [string, File]>,
): readonly [GitData, string] => {
  let next = data;
  const entries: Array<Entry> = [];
  const below = new Map<string, Array<readonly [string, File]>>();

  for (const [at, file] of files) {
    const slash = at.indexOf("/");

    if (slash === -1) {
      const [after, sha] = putBlob(next, repository, file.bytes);
      next = after;
      entries.push({ path: at, mode: file.mode, type: "blob", sha });
    } else {
      const name = at.slice(0, slash);
      below.set(name, [...(below.get(name) ?? []), [at.slice(slash + 1), file]]);
    }
  }

  for (const [name, inner] of below) {
    const [after, sha] = folderOf(next, repository, inner);
    next = after;
    entries.push({ path: name, mode: "040000", type: "tree", sha });
  }

  return putTree(next, repository, entries);
};

const NOTHING: GitData = {
  repos: new Map(),
  ids: new Map(),
  made: 0,
  trouble: Option.none(),
  before: Option.none(),
  refusals: new Map(),
  edits: new Map(),
  sent: [],
};

/** A fake that holds a seed: each commit's files as blobs and folders, the commit at its seeded id, and each branch as a ref. */
export const seededData = (seed: Seed): GitData =>
  seed.repositories.reduce((data, { repository, commits, branches }) => {
    const held = commits.reduce((each, commit) => {
      const [after, tree] = folderOf(each, repository, [...commit.files]);

      return putCommit(
        after,
        repository,
        { tree, parents: commit.parents, message: commit.message },
        commit.id,
      )[0];
    }, data);

    return branches.reduce(
      (each, [name, at]) => setRef(each, repository, `refs/heads/${name}`, Option.some(at)),
      held,
    );
  }, NOTHING);

/** Whether `ancestor` is `id` or one of its ancestors in the repository. */
const reaches = (repo: FakeRepo, id: string, ancestor: string): boolean => {
  const seen = new Set<string>();
  const queue = [id];

  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    if (at === ancestor) {
      return true;
    }

    if (!seen.has(at)) {
      seen.add(at);
      queue.push(...(repo.commits.get(at)?.parents ?? []));
    }
  }

  return false;
};

/** A commit's files, with modes, read back by walking its folders; a submodule holds no file. */
const filesOf = (repo: FakeRepo, tree: string, prefix = ""): ReadonlyMap<Tree.Path, File> =>
  new Map(
    (repo.trees.get(tree) ?? []).flatMap((entry): ReadonlyArray<readonly [Tree.Path, File]> => {
      const at = `${prefix}${entry.path}`;

      return Match.value(entry.mode).pipe(
        Match.when("040000", () => [...filesOf(repo, entry.sha, `${at}/`)]),
        Match.when("160000", () => []),
        Match.orElse((mode) => [
          [filePath(at), { mode, bytes: repo.blobs.get(entry.sha) ?? new Uint8Array() }] as const,
        ]),
      );
    }),
  );

// ---------------------------------------------------------------------------------------------------------
// GitHub's answers
// ---------------------------------------------------------------------------------------------------------

const API = "https://api.github.com";

export const json = (
  route: GitHub.RouteName,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
) => raw(route, status, JSON.stringify(body), headers);

const notFound = (route: GitHub.RouteName) =>
  json(route, 404, { message: "Not Found", documentation_url: "https://docs.github.com/rest/git" });

export const unprocessable = (route: GitHub.RouteName, message: string) =>
  json(route, 422, { message, documentation_url: "https://docs.github.com/rest/git/refs" });

const commitJson = (repository: string, sha: string, commit: FakeCommit) => ({
  sha,
  node_id: `C_${sha.slice(0, 8)}`,
  url: `${API}/repos/${repository}/git/commits/${sha}`,
  author: {
    name: "a-test-app[bot]",
    email: "bot@users.noreply.github.com",
    date: "2026-11-30T10:00:00Z",
  },
  committer: { name: "GitHub", email: "noreply@github.com", date: "2026-11-30T10:00:00Z" },
  message: commit.message,
  tree: { sha: commit.tree, url: `${API}/repos/${repository}/git/trees/${commit.tree}` },
  parents: commit.parents.map((each) => ({
    sha: each,
    url: `${API}/repos/${repository}/git/commits/${each}`,
  })),
  verification: { verified: false, reason: "unsigned", signature: null, payload: null },
});

const refJson = (repository: string, name: string, sha: string) => ({
  ref: name,
  node_id: `REF_${sha.slice(0, 8)}`,
  url: `${API}/repos/${repository}/git/${name}`,
  object: { sha, type: "commit", url: `${API}/repos/${repository}/git/commits/${sha}` },
});

const PAGE = 2;

/** One page of a list, with GitHub's `link` header to the next and the last while there are more. */
const paged = (
  route: GitHub.RouteName,
  request: GitHub.Request,
  items: ReadonlyArray<unknown>,
): GitHubTest.Answer => {
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const number = Number(request.query["page"] ?? 1);
  const link = (target: number, rel: string) =>
    `<${API}${request.path}?page=${target}>; rel="${rel}"`;

  return json(
    route,
    200,
    items.slice((number - 1) * PAGE, number * PAGE),
    number < pages ? { link: `${link(number + 1, "next")}, ${link(pages, "last")}` } : {},
  );
};

export const Body = Schema.Record(Schema.String, Schema.Unknown);

const bodyOf = (request: GitHub.Request): Readonly<Record<string, unknown>> =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Body)(request.body),
    (): Readonly<Record<string, unknown>> => ({}),
  );

const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(TYPE, value);

/** What the fake answers one request, and what it holds after. */
type Response = readonly [GitHubTest.Answer, GitData];

/** The lease read's answer under a `HostUnreadable` trouble: a 200 whose body is no JSON. Under any other, none. */
const unreadable = (now: GitData, route: GitHub.RouteName): GitHubTest.Answer | undefined =>
  Option.isSome(now.trouble) && now.trouble.value._tag === "HostUnreadable"
    ? raw(route, 200, "{ not json")
    : undefined;

/** The names the fake holds, read as ref names; one git refuses is skipped, since git could not hold it. */
const refNames = (repo: FakeRepo): ReadonlyArray<Ref.RefName> =>
  [...repo.refs.keys()].flatMap((each) =>
    Option.toArray(Schema.decodeUnknownOption(Ref.RefName)(each)),
  );

/** A ref write, done or refused, before trouble is read. */
const refWrite = (
  now: GitData,
  repository: string,
  request: GitHub.Request,
  route: GitHub.RouteName,
): Response => {
  const repo = repoOf(now, repository);
  const body = bodyOf(request);
  const sha = typeof body["sha"] === "string" ? body["sha"] : "";

  if (!repo.commits.has(sha)) {
    return [unprocessable(route, "Object does not exist"), now];
  }

  if (route === ROUTES.patch) {
    const name = `refs/${request.params["ref"] ?? ""}`;
    const at = repo.refs.get(name);

    if (at === undefined) {
      return [unprocessable(route, "Reference does not exist"), now];
    }

    if (body["force"] !== true && !reaches(repo, sha, at)) {
      return [unprocessable(route, "Update is not a fast forward"), now];
    }

    return [
      json(route, 200, refJson(repository, name, sha)),
      setRef(now, repository, name, Option.some(sha)),
    ];
  }

  const text = typeof body["ref"] === "string" ? body["ref"] : "";
  const name = Option.getOrUndefined(Schema.decodeUnknownOption(Ref.RefName)(text));

  if (name !== undefined && repo.refs.has(name)) {
    return [unprocessable(route, "Reference already exists"), now];
  }

  if (
    name === undefined ||
    !name.startsWith("refs/heads/") ||
    Option.isSome(Ref.inTheWay(name, refNames(repo)))
  ) {
    return [unprocessable(route, `Reference cannot be created: ${text}`), now];
  }

  return [
    json(route, 201, refJson(repository, name, sha)),
    setRef(now, repository, name, Option.some(sha)),
  ];
};

/** A posted folder: refused when it names a base, holds a `null` or an unknown id, a name with `/`, or a name twice. */
const postTree = (now: GitData, repository: string, request: GitHub.Request): Response => {
  const route = ROUTES.postTree;
  const repo = repoOf(now, repository);
  const body = bodyOf(request);
  const given: ReadonlyArray<unknown> = Array.isArray(body["tree"]) ? body["tree"] : [];
  const entries = given.flatMap((each): ReadonlyArray<Entry> => {
    const entry: Readonly<Record<string, unknown>> = Option.getOrElse(
      Schema.decodeUnknownOption(Body)(each),
      () => ({}),
    );
    const { path, mode, type, sha } = entry;

    return typeof path === "string" &&
      isMode(mode) &&
      type === TYPE[mode] &&
      typeof sha === "string"
      ? [{ path, mode, type: TYPE[mode], sha }]
      : [];
  });
  const known = (entry: Entry) =>
    entry.type === "blob"
      ? repo.blobs.has(entry.sha)
      : entry.type === "tree"
        ? repo.trees.has(entry.sha)
        : /^[0-9a-f]{40}$/u.test(entry.sha);

  if (
    "base_tree" in body ||
    entries.length !== given.length ||
    entries.some((each) => each.path === "" || each.path.includes("/") || !known(each)) ||
    new Set(entries.map((each) => each.path)).size !== entries.length
  ) {
    return [unprocessable(route, "tree.sha is invalid, or tree.path is not one name"), now];
  }

  const [after, sha] = putTree(now, repository, entries);

  return [
    json(route, 201, { sha, url: `${API}/repos/${repository}/git/trees/${sha}`, truncated: false }),
    after,
  ];
};

/** The fake's own answer to one request. */
const own = (now: GitData, request: GitHub.Request): Response => {
  const repository = `${request.params["owner"]}/${request.params["repo"]}`;
  const repo = repoOf(now, repository);
  const body = bodyOf(request);

  switch (request.route) {
    case ROUTES.commit: {
      const sha = request.params["commit_sha"] ?? "";
      const found = repo.commits.get(sha);

      return [
        found === undefined
          ? notFound(request.route)
          : json(request.route, 200, commitJson(repository, sha, found)),
        now,
      ];
    }
    case ROUTES.tree: {
      const sha = request.params["tree_sha"] ?? "";
      const found = repo.trees.get(sha);

      return [
        found === undefined
          ? notFound(request.route)
          : json(request.route, 200, {
              sha,
              url: `${API}/repos/${repository}/git/trees/${sha}`,
              tree: found.map((each) => ({
                ...each,
                url: `${API}/repos/${repository}/git/${each.type}s/${each.sha}`,
              })),
              truncated: false,
            }),
        now,
      ];
    }
    case ROUTES.blob: {
      const content = typeof body["content"] === "string" ? body["content"] : "";
      // GitHub reads the content by its encoding: a utf-8 post of bytes that are not UTF-8 stores other bytes.
      const bytes =
        body["encoding"] === "base64"
          ? Result.getOrElse(Base64.decode(content), () => new Uint8Array())
          : new TextEncoder().encode(content);
      const [after, sha] = putBlob(now, repository, bytes);

      return [
        json(request.route, 201, { sha, url: `${API}/repos/${repository}/git/blobs/${sha}` }),
        after,
      ];
    }
    case ROUTES.postTree:
      return postTree(now, repository, request);
    case ROUTES.postCommit: {
      const parents: ReadonlyArray<unknown> = Array.isArray(body["parents"]) ? body["parents"] : [];
      const tree = typeof body["tree"] === "string" ? body["tree"] : "";
      const message = typeof body["message"] === "string" ? body["message"] : "";

      if (
        !repo.trees.has(tree) ||
        !parents.every((each) => typeof each === "string" && repo.commits.has(each))
      ) {
        return [
          unprocessable(request.route, "Tree SHA does not exist or a parent is not a commit"),
          now,
        ];
      }

      const commit = { tree, parents: parents.map(String), message };
      const [after, sha] = putCommit(now, repository, commit);

      return [json(request.route, 201, commitJson(repository, sha, commit)), after];
    }
    case ROUTES.ref: {
      const name = `refs/${request.params["ref"] ?? ""}`;
      const at = repo.refs.get(name);

      return [
        unreadable(now, request.route) ??
          (at === undefined
            ? notFound(request.route)
            : json(request.route, 200, refJson(repository, name, at))),
        now,
      ];
    }
    case ROUTES.matching: {
      const asked = `refs/${request.params["ref"] ?? ""}`;
      const found = [...repo.refs]
        .filter(([name]) => name.startsWith(asked))
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, sha]) => refJson(repository, name, sha));

      return [unreadable(now, request.route) ?? paged(request.route, request, found), now];
    }
    case ROUTES.patch:
    case ROUTES.postRef: {
      const moved = Option.match(now.before, {
        onNone: () => now,
        onSome: (move) => move({ ...now, before: Option.none() }),
      });
      const [answer, done] = refWrite(moved, repository, request, request.route);

      return Option.match(moved.trouble, {
        onNone: (): Response => [answer, done],
        onSome: (trouble) =>
          Match.valueTags(trouble, {
            HostUnavailable: (): Response => [
              json(request.route, 429, { message: "Too many requests" }),
              moved,
            ],
            HostRefused: (): Response => [
              json(request.route, 403, { message: "Resource not accessible by integration" }),
              moved,
            ],
            // The lease read answered what cannot be read, so the write is never sent; an arm only so every trouble has one.
            HostUnreadable: (): Response => [answer, done],
            // GitHub answers 502 though the ref may have moved: it did, exactly when the trouble says it applies.
            Unclear: ({ applies }): Response => [
              json(request.route, 502, {}),
              applies ? done : moved,
            ],
          }),
      });
    }
    default:
      return [
        json(request.route, 501, { message: `the fake does not answer ${request.route}` }),
        now,
      ];
  }
};

/** An answer whose 2xx body goes through `edit`. */
const edited = (
  answer: GitHubTest.Answer,
  edit: (body: unknown) => unknown,
): GitHubTest.Answer => ({
  route: answer.route,
  reply: (request) => {
    const reply = answer.reply(request);

    return reply.status >= 200 && reply.status < 300
      ? { ...reply, body: JSON.stringify(edit(JSON.parse(reply.body))) }
      : reply;
  },
});

/** The answer to one request and the fake after: a refusal first, then the fake's own answer, edited. Every request is kept. */
const respond = (data: GitData, request: GitHub.Request): Response => {
  const now = { ...data, sent: [...data.sent, request] };
  const refusal = now.refusals.get(request.route);

  if (refusal !== undefined) {
    return [refusal, now];
  }

  const [answer, after] = own(now, request);
  const edit = now.edits.get(request.route);

  return [edit === undefined ? answer : edited(answer, edit), after];
};

// ---------------------------------------------------------------------------------------------------------
// The cell, the fake GitHub over it, and the subject
// ---------------------------------------------------------------------------------------------------------

/** The cell the fake answers from. */
class GitDataCell extends Context.Service<GitDataCell, Cell.Ref<GitData>>()(
  "@kalfa/codehost/github/test/GitDataCell",
) {}

/**
 * A `GitHub` service that answers each request from the cell, through `GitHubTest.layer`, so GitHub's rate limit rule runs. A new
 * layer each call: Effect shares one layer value's build within a run, and two fakes must never share a cell.
 */
const fromGitData = (): Layer.Layer<GitHub.GitHub, never, GitDataCell> =>
  Layer.effect(
    GitHub.GitHub,
    GitDataCell.use((cell) =>
      Effect.succeed(
        GitHub.GitHub.of({
          send: (request) =>
            Effect.flatMap(
              Cell.modify(cell, (now) => respond(now, request)),
              (answer) =>
                // The trouble's 429 is a rate limit the client gave up on, so it fails at once, as the comment fake's does.
                GitHub.GitHub.use((fake) => fake.send(request)).pipe(
                  Effect.provide(GitHubTest.layer([answer], { longestWait: "0 seconds" })),
                ),
            ),
          poll: Duration.seconds(30),
        }),
      ),
    ),
  );

/** A cell holding `data`, and the `GitHub` service over it. */
export const gitData = (data: GitData): Layer.Layer<GitHub.GitHub | GitDataCell> =>
  fromGitData().pipe(Layer.provideMerge(Layer.effect(GitDataCell, Cell.make(data))));

/**
 * A cell holding `data`, and a `GitHub` service whose answers to one route come from `failing` and to every other from the fake.
 * Every request is kept in the cell, the failing ones too.
 */
export const gitDataFailingAt = (
  data: GitData,
  route: string,
  failing: Layer.Layer<GitHub.GitHub>,
): Layer.Layer<GitHub.GitHub | GitDataCell> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const bad = yield* GitHub.GitHub.use(Effect.succeed).pipe(Effect.provide(failing));
      const good = yield* GitHub.GitHub;
      const cell = yield* GitDataCell;

      return GitHub.GitHub.of({
        send: (request) =>
          request.route === route
            ? Cell.update(cell, (now) => ({ ...now, sent: [...now.sent, request] })).pipe(
                Effect.andThen(bad.send(request)),
              )
            : good.send(request),
        poll: good.poll,
      });
    }),
  ).pipe(Layer.provideMerge(gitData(data)));

/** What the fake holds now. */
export const held: Effect.Effect<GitData, never, GitDataCell> = GitDataCell.use(Cell.get);

/** Changes what the fake holds. */
const change = (f: (data: GitData) => GitData): Effect.Effect<void, never, GitDataCell> =>
  GitDataCell.use((cell) => Cell.update(cell, f));

/** A host of `/github` over a fake that holds `data`, with the cell beside it: the layer under test unless another host is given. */
export const gitDataHost = (data: GitData, host = CodeHostGitHub.layer(withMost(1000))) =>
  host.pipe(Layer.provideMerge(gitData(data)));

/** The shared commit suite's subject: the layer under test over a fake Git Data API that holds the seed. */
export const commitSubject: CodeHostTest.CommitSubject<GitDataCell> = {
  host: (seed) => gitDataHost(seededData(seed)),
  branch: (repository, name) =>
    Effect.map(held, (now) =>
      Schema.decodeUnknownOption(CommitId)(repoOf(now, repository).refs.get(`refs/heads/${name}`)),
    ),
  commit: (repository, id) =>
    Effect.map(held, (now) => {
      const repo = repoOf(now, repository);

      return Option.map(Option.fromNullishOr(repo.commits.get(id)), (found): Held => ({
        parents: Schema.decodeUnknownSync(Schema.Array(CommitId))(found.parents),
        message: found.message,
        files: filesOf(repo, found.tree),
      }));
    }),
  point: (repository, name, to) =>
    change((now) => setRef(now, repository, `refs/heads/${name}`, to)),
  trouble: (trouble) => change((now) => ({ ...now, trouble })),
};

// ---------------------------------------------------------------------------------------------------------
// The recorder of docs/how-to/record-every-write.md over the commit writer, for the forge laws
// ---------------------------------------------------------------------------------------------------------

/** The recorder of docs/how-to/record-every-write.md over the commit writer: one built over the context's, keeping each write it is handed. */
export const recordingCommits = (
  seen: Array<Recorded>,
): Layer.Layer<CodeHost.CommitWriter, never, CodeHost.CommitWriter> =>
  Layer.effect(
    CodeHost.CommitWriter,
    Effect.gen(function* () {
      const inner = yield* CodeHost.CommitWriter;

      return CodeHost.CommitWriter.of({
        write: (write) =>
          inner.write(write).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() =>
                seen.push({
                  name: write.name,
                  attributes: write.attributes,
                  ...(Exit.isSuccess(exit) ? { answered: write.answered(exit.value) } : {}),
                }),
              ),
            ),
          ),
      });
    }),
  );

// ---------------------------------------------------------------------------------------------------------
// Reading a run back
// ---------------------------------------------------------------------------------------------------------

/** The id the fake gave a folder of these entries, if it holds one. */
export const treeId = (data: GitData, entries: ReadonlyArray<Entry>): string | undefined =>
  data.ids.get(canonicalTree(entries));

/** The root folder of a commit, and each folder the parent holds along each path: what a commit must read, each once. */
export const foldersAlong = (
  data: GitData,
  repository: string,
  parent: string,
  paths: ReadonlyArray<string>,
): ReadonlySet<string> => {
  const repo = repoOf(data, repository);
  const root = repo.commits.get(parent)?.tree;
  const found = new Set<string>(root === undefined ? [] : [root]);

  for (const path of paths) {
    let at = root;

    for (const name of path.split("/").slice(0, -1)) {
      const entry = (repo.trees.get(at ?? "") ?? []).find((each) => each.path === name);

      if (entry?.mode !== "040000") {
        break;
      }

      found.add(entry.sha);
      at = entry.sha;
    }
  }

  return found;
};

/** The files of a commit the fake holds, with modes. */
export const filesAt = (
  data: GitData,
  repository: string,
  id: string,
): ReadonlyMap<Tree.Path, File> => {
  const repo = repoOf(data, repository);

  return filesOf(repo, repo.commits.get(id)?.tree ?? "");
};

/** The root folder of a commit the fake holds. */
export const rootOf = (data: GitData, repository: string, id: string): ReadonlyArray<Entry> => {
  const repo = repoOf(data, repository);

  return repo.trees.get(repo.commits.get(id)?.tree ?? "") ?? [];
};

const Loose = Schema.Record(Schema.String, Schema.Unknown);

/** A request's body as a plain record, or an empty one. */
export const looseBody = (request: GitHub.Request | undefined): Readonly<Record<string, unknown>> =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Loose)(request?.body),
    (): Readonly<Record<string, unknown>> => ({}),
  );

/** Every folder id a repository holds. */
export const heldTrees = (data: GitData, repository: string): ReadonlySet<string> =>
  new Set(repoOf(data, repository).trees.keys());

/** Where every ref of a repository is. */
export const refsOf = (data: GitData, repository: string): ReadonlyMap<string, string> =>
  repoOf(data, repository).refs;

/** A commit the fake holds: its parents and message. */
export const commitOf = (data: GitData, repository: string, id: string): FakeCommit | undefined =>
  repoOf(data, repository).commits.get(id);

/** One host commit over the layer under test on a fake that holds `data`: its answer, and what the fake holds after. */
export const runCommit = (
  data: GitData,
  ask: HostCommit.HostCommit,
  github: Layer.Layer<GitHub.GitHub | GitDataCell> = gitData(data),
) =>
  Effect.gen(function* () {
    const answer = yield* Effect.result(
      CodeHost.CommitWriter.use((writer) => writer.write(Write.Write.commit(ask))),
    );

    return { answer, after: yield* held };
  }).pipe(Effect.provide(CodeHostGitHub.layer(withMost(1000)).pipe(Layer.provideMerge(github))));
