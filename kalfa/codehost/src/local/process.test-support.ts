// The processes of L9, Q7 and R5: a local host over a bare Git repository and an SQLite file, opened by each process on its own. Node runs this
// file directly, outside Vitest, as a writer that makes one host commit when told to, as a reader that writes what a reopened host reads,
// as a host that merges its next queue entry and is killed the moment the target branch has moved, or the moment before, or as one that adds
// reviews when told to and may be killed around the first.
import { existsSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { CommitId } from "@kalfa/git/CommitId";
import * as ProcessRepository from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { Context, Effect, Layer, Option, Result, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as HostCommit from "../HostCommit.ts";
import { Read } from "../Read.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import * as Review from "../Review.ts";
import { Write } from "../Write.ts";
import * as Local from "./index.ts";
import { bot, gitSettings, type Host, localSettings, sqlite } from "./LocalHost.test-support.ts";

/** The one repository of L9, by the path the host knows it as. */
export const REPOSITORY = Schema.decodeUnknownSync(RepositoryPath)("local/try");

/** The source branch of L9's change. */
export const SOURCE = Schema.decodeUnknownSync(Ref.BranchName)("fabrikalfa/7-help");

type Git = Repository["Service"];

/** Kills this process, with no time to do anything after, just before a branch moves or once it has. */
const killedAt =
  (when: "before" | "after") =>
  (git: Git): Git => ({
    ...git,
    moveRef: (move) => {
      const kill = Effect.sync(() => {
        if (move.ref.startsWith("refs/heads/")) {
          process.kill(process.pid, "SIGKILL");
        }
      });
      const moved = git.moveRef(move);

      return when === "before" ? Effect.andThen(kill, moved) : Effect.tap(moved, () => kill);
    },
  });

/** Where a process that adds a review is killed: as its write begins, all but saved, saved, or once it has its answer. `no` never is. */
export const Kill = Schema.Literals(["no", "before", "within", "after", "reply"]);

const killNow = () => {
  process.kill(process.pid, "SIGKILL");
};

/** Kills this process around the next transaction once `armed` says so: opening the store takes one too. */
const killedAround =
  (when: typeof Kill.Type, armed: () => boolean) =>
  (db: Local.Database): Local.Database => {
    const at = (point: typeof Kill.Type) => {
      if (armed() && point === when) {
        killNow();
      }
    };

    return {
      ...db,
      transaction: (body) => {
        at("before");
        const answer = db.transaction(() => {
          const made = body();
          at("within");

          return made;
        });
        at("after");

        return answer;
      },
    };
  };

/** A local host over `root`'s bare repository and SQLite file, opened by this process alone. */
export const hostAt = (
  root: string,
  over: (git: Git) => Git = (git) => git,
  around: (db: Local.Database) => Local.Database = (db) => db,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(`${root}/host.sqlite`, { timeout: 5000 })),
        (open) => Effect.sync(() => open.close()),
      );
      const built = yield* Layer.build(
        ProcessRepository.layer({ path: `${root}/repo.git`, settings: gitSettings }),
      ).pipe(Effect.orDie);

      return Local.layer({
        database: around(sqlite(db)),
        repositories: new Map([[REPOSITORY, over(Context.get(built, Repository))]]),
        writer: bot,
        settings: localSettings(withMost(1000)),
      });
    }),
  ).pipe(Layer.orDie);

/** A host commit's answer as plain data: the new commit, or the failure's tag and where a refused lease found the branch. */
export const Answer = Schema.Struct({
  tag: Schema.String,
  commit: Schema.optionalKey(Schema.String),
  at: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** What a reopened host reads of the change: its patch sets, newest commit, reviews, and the checks on each patch set's commit. */
export const Seen = Schema.Struct({
  sets: Schema.Array(Schema.Struct({ number: Schema.Int, commit: Schema.String })),
  newest: Schema.String,
  reviews: Schema.Array(Schema.Struct({ tag: Schema.String, commit: Schema.String })),
  checks: Schema.Array(
    Schema.Struct({ commit: Schema.String, names: Schema.Array(Schema.String) }),
  ),
});

/** What a process that adds reviews is told: a change request's number, who answers what under which request, in turn, and where it dies. */
export const Adding = Schema.Struct({
  name: Schema.String,
  number: Schema.Int,
  asks: Schema.Array(Schema.Struct({ request: Schema.String, review: Review.Review })),
  kill: Kill,
});

const wait = async (file: string) => {
  while (!existsSync(file)) await setTimeout(10);
};

const write = (root: string, parent: string, n: string) =>
  Effect.gen(function* () {
    const ask = new HostCommit.HostCommit({
      repository: REPOSITORY,
      on: new HostCommit.OnBranch({ branch: SOURCE, parent: CommitId.make(parent) }),
      changes: new Map([
        [Schema.decodeUnknownSync(Path)(`writer-${n}.md`), new TextEncoder().encode(`${n}\n`)],
      ]),
      message: `writer ${n}\n`,
    });
    writeFileSync(`${root}/ready-${n}`, "");
    yield* Effect.promise(() => wait(`${root}/go`));
    const answer = yield* Effect.result(
      CodeHost.CommitWriter.use((writer) => writer.write(Write.commit(ask))),
    );
    const plain = Result.isSuccess(answer)
      ? { tag: "commit", commit: answer.success }
      : {
          tag: answer.failure._tag,
          ...(answer.failure._tag === "RefMoved"
            ? { at: Option.getOrNull(answer.failure.at) }
            : {}),
        };
    writeFileSync(`${root}/answer-${n}`, JSON.stringify(plain));
  });

const read = (root: string, number: string) =>
  Effect.gen(function* () {
    const id = new ChangeRequest.ChangeRequestId({
      repository: REPOSITORY,
      number: ChangeRequest.ChangeNumber.make(Number(number)),
    });
    const sets = Option.getOrThrow(yield* Local.PatchSets.use((each) => each.read(id)));
    const change = Option.getOrThrow(
      yield* CodeHost.CodeHost.use((host) => host.get(Read.changeRequest(id))),
    );
    const reviews = yield* CodeHost.CodeHost.use((host) => host.get(Read.reviews(id)));
    const checks = yield* Effect.forEach(sets, (set) =>
      Effect.map(
        CodeHost.CodeHost.use((host) => host.get(Read.checks(REPOSITORY, set.commit))),
        (found) => ({
          commit: set.commit,
          names: found.checks.map((each) => `${each.name} ${each.state}`),
        }),
      ),
    );
    const seen: typeof Seen.Type = {
      sets: sets.map((set) => ({ number: set.number, commit: set.commit })),
      newest: change.newest,
      reviews: reviews.reviews.map((each: Review.Review) => ({
        tag: each._tag,
        commit: each.commit,
      })),
      checks,
    };
    writeFileSync(`${root}/seen.json`, JSON.stringify(seen));
  });

const addReviews = (
  root: string,
  { name, number, asks, kill }: typeof Adding.Type,
  arm: () => void,
) =>
  Effect.gen(function* () {
    const id = new ChangeRequest.ChangeRequestId({
      repository: REPOSITORY,
      number: ChangeRequest.ChangeNumber.make(number),
    });
    writeFileSync(`${root}/ready-${name}`, "");
    yield* Effect.promise(() => wait(`${root}/go-${name}`));
    arm();
    const said = yield* Effect.forEach(asks, ({ request, review }) =>
      Local.Reviews.use((reviews) => reviews.add(id, review, request)).pipe(
        Effect.result,
        Effect.map(
          Result.match({ onSuccess: () => "answered", onFailure: (failure) => failure._tag }),
        ),
      ),
    );

    if (kill === "reply") {
      killNow();
    }

    writeFileSync(`${root}/said-${name}`, JSON.stringify(said));
  });

const merge = Effect.asVoid(Local.Queue.use((queue) => queue.merge(REPOSITORY)));

if (import.meta.main) {
  const [role = "", root = "", first = "", second = ""] = process.argv.slice(2);
  const adding =
    role === "add"
      ? Schema.decodeUnknownSync(Schema.fromJsonString(Schema.toCodecJson(Adding)))(first)
      : undefined;
  let isArmed = false;
  const work: Effect.Effect<void, unknown, Host> =
    adding !== undefined
      ? addReviews(root, adding, () => {
          isArmed = true;
        })
      : role === "write"
        ? write(root, first, second)
        : role === "merge"
          ? merge
          : read(root, first);
  const over = role === "merge" ? killedAt(first === "before" ? "before" : "after") : undefined;
  await Effect.runPromise(
    work.pipe(
      Effect.provide(
        hostAt(
          root,
          over,
          killedAround(adding?.kill ?? "no", () => isArmed),
        ),
      ),
      Effect.scoped,
      Effect.provide(NodeServices.layer),
    ),
  );
}
