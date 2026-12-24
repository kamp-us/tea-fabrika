// What the laws of a session's files share: one repository in memory with four commits, and the project's branches as the host reads them.
import type { Origin } from "@kalfa/agents/program";
import { RepositoryPath } from "@kalfa/codehost";
import * as Commit from "@kalfa/git/Commit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, HumanId, ProjectId } from "@kalfa/identity";
import { Ledger, Revision } from "@kalfa/ledger";
import { BranchHosts } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Layer, Option, Stream } from "effect";
import { Digest } from "effect/crypto";

import { gitSettings } from "./Changes.test-support.ts";
import type { Version } from "./RoleBriefs.ts";
import { memory, project } from "./Tracker.test-support.ts";
import type { tracker } from "./Tracker.ts";

export const target = {
  repository: RepositoryPath.RepositoryPath.make("local/try"),
  branch: Ref.BranchName.make("main"),
};
/** A well-formed id of no commit. */
export const nowhere = CommitId.make("1".repeat(40));

export const sourcesIn = Effect.fnUntraced(function* (git: Repository["Service"]) {
  const [tree] = Git.empty.trees.keys();
  const write = (seconds: number) =>
    git
      .writeCommit({
        tree: tree!,
        parents: [],
        message: "commit " + seconds,
        author: new Commit.Signature({
          name: "seed",
          email: "seed@local.invalid",
          at: { seconds, offset: "+0000" },
        }),
      })
      .pipe(Effect.map(({ id }) => id));
  const commits = [yield* write(1), yield* write(2), yield* write(3), yield* write(4)] as const;
  let now = Option.none<CommitId>();
  /** What anyone else may do to the target branch at any time. */
  const move = (to: CommitId, branch = target.branch) =>
    git
      .moveRef({ ref: Ref.toRef(branch), from: branch === target.branch ? now : Option.none(), to })
      .pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (branch === target.branch) now = Option.some(to);
          }),
        ),
      );
  const branches = BranchHosts.local(target.repository, git, Effect.never);
  return { git, commits, tree: CommitId.make(tree!), move, branches };
});
export const sources = Effect.flatMap(Layer.build(Git.layer(Git.empty, gitSettings)), (memory) =>
  sourcesIn(Context.get(memory, Repository)),
);

export const id = (n: number) =>
  Process.Id.make("00000000-0000-4000-8000-" + String(n).padStart(12, "0"));
export const other = ProjectId.make("other");
type Step = Parameters<Parameters<ReturnType<typeof tracker>["files"]>[0]["jobOf"]>[0];
/** One saved request of a step. The project alone knows which job it is for. */
export const step = (n: number): Step => [
  Program.make("plan", {
    args: {},
    inputs: {},
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  }).name,
  "a".repeat(64),
  Program.DeliveryId.make("ask-" + n),
  {},
];
export const prompt = { _tag: "prompt", text: "work" } as const;

export const world = Effect.gen(function* () {
  const store = yield* memory;
  const source = yield* sources;
  const provide = <A, E>(
    run: Effect.Effect<A, E, Ledger | Repository | BranchHosts | Digest.Digest>,
    branches: BranchHosts["Service"] = source.branches,
    ledger = store.ledger,
    git = source.git,
  ) =>
    run.pipe(
      Effect.provideService(Ledger, ledger),
      Effect.provideService(Repository, git),
      Effect.provideService(BranchHosts, branches),
      Effect.provide(Digest.layerWebCrypto),
    );
  /** The job behind each request, as the project's saved starts say. */
  const jobs = new Map<string, typeof Process.Id.Type>();
  const at = (where = project, host = store.host) =>
    host.files({
      project: where,
      jobOf: ([, , request]) =>
        Effect.suspend(() => {
          const job = jobs.get(request);
          return job ? Effect.succeed(job) : Effect.die("no such request");
        }),
    });
  const rowsOf = (where = project) =>
    Stream.runCollect(store.ledger.read("session-files/" + where, Revision.make(0)));
  /** Every private prompt that came to exist, with what was saved for its session by then. */
  const issued: { origin: Origin; saved: unknown }[] = [];
  const issue = (origin: Origin) =>
    Effect.gen(function* () {
      const saved = yield* at().of(origin);
      issued.push({ origin, saved: Option.getOrUndefined(saved) });
      return { reference: "turn-" + issued.length };
    });
  const ask = (
    origin: Origin,
    commit: CommitId,
    {
      n = 1,
      edits = true,
      job = id(1),
      roleBrief = null,
    }: {
      readonly n?: number;
      readonly edits?: boolean;
      readonly job?: typeof Process.Id.Type;
      readonly roleBrief?: Version | null;
    } = {},
    ...given: Parameters<typeof provide> extends [unknown, ...infer Rest] ? Rest : never
  ) => {
    jobs.set("ask-" + n, job);
    return provide(
      at().ask(step(n), origin, prompt, { commit, edits, roleBrief }, issue),
      ...given,
    );
  };
  return { ...source, store, provide, at, rowsOf, issued, ask, jobs };
}).pipe(Effect.provide(Digest.layerWebCrypto));

export const origin: Origin = {
  start: id(50),
  work: {
    starter: HumanId.make("ada"),
    room: "team",
    agent: AgentId.make("scout"),
    role: "reviewer",
    job: "t7",
  },
  caller: "signed",
};
