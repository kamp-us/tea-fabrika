// The hosts of `/github` the forge laws run on, `layer` and `granted`, and what the laws build over one: the app (the host with the
// README's recorder over its writer, over the context's GitHub for comments and over a fake Git Data API for commits), and the fresh
// hosts a forger builds by itself, with public imports only.
import type * as GitHub from "@kalfa/github";
import { Context, DateTime, Effect, type Exit, Layer, Option } from "effect";
import type * as AccessGrant from "../AccessGrant.ts";
import { withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import type { Seed } from "../HostCommit.test-support.ts";
import * as MemoryHost from "../MemoryHost.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { type Recorded, recordingComments } from "../Write.test-support.ts";
import type * as Write from "../Write.ts";
import { PostAComment, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { anyTarget } from "./CommentSteps.test-support.ts";
import { gitData, recordingCommits, seededData, type GitData } from "./GitData.test-support.ts";
import { grantOf } from "./Grants.test-support.ts";

/** A host of `/github`, not yet over a `GitHub` service. */
type HostLayer = Layer.Layer<CodeHost.CodeHost | CodeHost.CommitWriter | CodeHost.CommentWriter, never, GitHub.GitHub>;

/** What `granted` checks for every write, the test's own copy: `read` and `comment` for a comment, `push` for a commit. */
const WRITE_ACTIONS: ReadonlyArray<AccessGrant.Action> = ["read", "comment", "push"];

/** The grants below end one hour after the test clock's start; the laws run at its start. */
const EXPIRES = DateTime.makeUnsafe(3_600_000);

/** One host of `/github` the forge laws run on, made for the repository a world writes to. */
interface Host {
  readonly label: "layer" | "granted";
  readonly on: (repository: RepositoryPath) => Effect.Effect<{
    readonly layer: HostLayer;
    readonly grant: Option.Option<AccessGrant.AccessGrant>;
  }>;
}

/** `layer`, the service's own login; and `granted`, over a grant of exactly `WRITE_ACTIONS` on the repository, made at the clock's start. */
export const HOSTS: ReadonlyArray<Host> = [
  {
    label: "layer",
    on: () => Effect.succeed({ layer: CodeHostGitHub.layer(withMost(1000)), grant: Option.none() }),
  },
  {
    label: "granted",
    on: (repository) =>
      Effect.map(grantOf(repository, WRITE_ACTIONS, EXPIRES), (grant) => ({
        layer: CodeHostGitHub.granted(grant, withMost(1000)),
        grant: Option.some(grant),
      })),
  },
];

/** The app over GitHub: the host over the context's GitHub, with the README's recorder over its comment writer. */
export const gitHubApp = (seen: Array<Recorded>, host: HostLayer = CodeHostGitHub.layer(withMost(1000))) =>
  Layer.merge(host, recordingComments(seen).pipe(Layer.provide(host)));

/** The app over a fake Git Data API: the host over a fake that holds `data`, with the README's recorder over its commit writer. */
export const gitHubCommitApp = (
  data: GitData,
  seen: Array<Recorded>,
  host: HostLayer = CodeHostGitHub.layer(withMost(1000)),
) => {
  const app = host.pipe(Layer.provideMerge(gitData(data)));

  return Layer.merge(app, recordingCommits(seen).pipe(Layer.provide(app)));
};

/** A fresh host a forger builds by itself, and its write of one kind through that host's own writer, in the caller's context. */
export interface Fresh<K extends Write.Name> {
  readonly label: string;
  /** Whether its own write must succeed: a GitHub host over its own fake does; a memory host built empty may refuse it. */
  readonly own: boolean;
  readonly write: (write: Write.Write<K>) => Effect.Effect<Exit.Exit<unknown, unknown>>;
}

/** A forger's write: build `fresh` by itself, take its writer of the write's kind, and write with it in the caller's own context. */
const throughFresh = <ROut, K extends Write.Name>(
  fresh: Layer.Layer<ROut>,
  pick: (built: Context.Context<ROut>) => Write.Writer<K>,
  write: Write.Write<K>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const built = yield* Layer.build(fresh);

      return yield* Effect.exit(pick(built).write(write));
    }),
  );

const memory = () => MemoryHost.layer(MemoryHost.empty, withMost(1000));

/** The fresh commit hosts: an empty memory host, and `github` over its own fake Git Data API that holds the same commits. */
export const freshCommits = (seed: Seed, github: HostLayer): ReadonlyArray<Fresh<"commit">> => [
  {
    label: "a fresh memory host's commit writer",
    own: false,
    write: (write) => throughFresh(memory(), (built) => Context.get(built, CodeHost.CommitWriter), write),
  },
  {
    label: "a fresh GitHub host's commit writer, over its own GitHub that holds the same commits",
    own: true,
    write: (write) =>
      throughFresh(
        github.pipe(Layer.provide(gitData(seededData(seed)))),
        (built) => Context.get(built, CodeHost.CommitWriter),
        write,
      ),
  },
];

/** The fresh comment hosts: an empty memory host, and `github` over its own fake that answers every target. */
export const freshComments = (github: HostLayer): ReadonlyArray<Fresh<"comment">> => [
  {
    label: "a fresh memory host's comment writer",
    own: false,
    write: (write) => throughFresh(memory(), (built) => Context.get(built, CodeHost.CommentWriter), write),
  },
  {
    label: "a fresh GitHub host's comment writer",
    own: true,
    write: (write) =>
      throughFresh(
        github.pipe(Layer.provide(anyTarget(2))),
        (built) => Context.get(built, CodeHost.CommentWriter),
        write,
      ),
  },
];

/** The posts GitHub was sent. */
export const posts = Effect.map(sent, (all) => all.filter((request) => request.route === PostAComment.route).length);
