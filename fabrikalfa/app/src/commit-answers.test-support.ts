import type * as GitHub from "@kalfa/github";
import type * as GitHubTest from "@kalfa/github/test";
import { Option, Schema } from "effect";

export const routes = {
  commit: "GET /repos/{owner}/{repo}/git/commits/{commit_sha}",
  tree: "GET /repos/{owner}/{repo}/git/trees/{tree_sha}",
  blob: "POST /repos/{owner}/{repo}/git/blobs",
  writeTree: "POST /repos/{owner}/{repo}/git/trees",
  writeCommit: "POST /repos/{owner}/{repo}/git/commits",
  ref: "GET /repos/{owner}/{repo}/git/ref/{ref}",
  matchingRefs: "GET /repos/{owner}/{repo}/git/matching-refs/{ref}",
  move: "PATCH /repos/{owner}/{repo}/git/refs/{ref}",
  create: "POST /repos/{owner}/{repo}/git/refs",
} as const satisfies Record<string, GitHub.RouteName>;

const parentTree = "1".repeat(40);
const blob = "2".repeat(40);
const newTree = "3".repeat(40);
const json = (body: unknown, status = 200): GitHub.Reply => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const missing = json({ message: "Not found" }, 404);
const refused = json({ message: "Refused" }, 422);
const move = Schema.decodeUnknownOption(
  Schema.Struct({ sha: Schema.String, force: Schema.Literal(false) }),
);
const create = Schema.decodeUnknownOption(
  Schema.Struct({ ref: Schema.String, sha: Schema.String }),
);

interface Seed {
  readonly commits: ReadonlyArray<string>;
  readonly branches: ReadonlyArray<readonly [branch: string, commit: string]>;
  readonly made: string;
  readonly files?: ReadonlyArray<string>;
  readonly onReadCommit?: () => void;
}

export const workerdCommit = {
  branch: "fabrikalfa/try/t2670-proof",
  parent: "a".repeat(40),
  next: "b".repeat(40),
  message: "  Workerd proof 試し\n",
  changes: [["proof.txt", "aGVsbG8="]],
} as const;

// The stand-in keeps branch state so an observed stale tip can prove the branch stayed put.
export const gitData = ({ commits, branches, made, files = [], onReadCommit }: Seed) => {
  const refs = new Map<string, string>(
    branches.map(([branch, sha]) => [`refs/heads/${branch}`, sha]),
  );
  const tree = files.map((path) => ({ path, mode: "100644", type: "blob", sha: "4".repeat(40) }));
  const answers: ReadonlyArray<GitHubTest.Answer> = [
    {
      route: routes.commit,
      reply: ({ params }) => {
        onReadCommit?.();
        const sha = params["commit_sha"];
        return sha !== undefined && commits.includes(sha)
          ? json({ sha, tree: { sha: parentTree } })
          : missing;
      },
    },
    {
      route: routes.tree,
      reply: ({ params }) =>
        params["tree_sha"] === parentTree
          ? json({ sha: parentTree, truncated: false, tree })
          : missing,
    },
    { route: routes.blob, reply: () => json({ sha: blob }, 201) },
    { route: routes.writeTree, reply: () => json({ sha: newTree }, 201) },
    { route: routes.writeCommit, reply: () => json({ sha: made }, 201) },
    {
      route: routes.ref,
      reply: ({ params }) => {
        const ref = `refs/${params["ref"]}`;
        const sha = refs.get(ref);
        return sha === undefined ? missing : json({ ref, object: { sha } });
      },
    },
    {
      route: routes.matchingRefs,
      reply: ({ params }) =>
        json(
          [...refs.keys()]
            .filter((ref) => ref.startsWith(`refs/${params["ref"]}`))
            .map((ref) => ({ ref })),
        ),
    },
    {
      route: routes.move,
      reply: ({ params, body }) => {
        const ref = `refs/${params["ref"]}`;
        const ask = move(body);
        if (Option.isNone(ask) || !refs.has(ref) || ask.value.sha !== made) return refused;
        refs.set(ref, made);
        return json({ object: { sha: made } });
      },
    },
    {
      route: routes.create,
      reply: ({ body }) => {
        const ask = create(body);
        if (Option.isNone(ask) || refs.has(ask.value.ref) || ask.value.sha !== made) return refused;
        refs.set(ask.value.ref, made);
        return json({ object: { sha: made } }, 201);
      },
    },
  ];

  return { answers, at: (branch: string) => refs.get(`refs/heads/${branch}`) };
};
