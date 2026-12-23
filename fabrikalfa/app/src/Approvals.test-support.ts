// What the laws of `approve` share: a real local code host over memory Git and memory SQLite, and what a project gives the installer, where a
// law says who typed each line.
import {
  ChangeRequest,
  Check,
  CodeHost,
  HostAccount,
  Read,
  RepositoryPath,
  type Review,
  Settings,
  Write,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { HumanId } from "@kalfa/identity";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Context, Effect, Layer, Option, Result } from "effect";

import { gitSettings } from "./Changes.test-support.ts";
import { database } from "./CI.test-support.ts";

export const repository = RepositoryPath.RepositoryPath.make("local/try");
export const main = Ref.BranchName.make("main");
const seeder = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
export const account = (id: number, name: string, kind: "person" | "bot" = "person") =>
  new HostAccount.HostAccount({ id: HostAccount.AccountId.make(id), name, kind });
/** Two listed members whose accounts have one name. Anybody else has no account here. */
export const accounts = { ada: account(1, "ada"), ben: account(2, "ada") } as const;
export const people = new Map([
  [HumanId.make("ada"), accounts.ada],
  [HumanId.make("ben"), accounts.ben],
]);
export const files = (paths: readonly string[]) =>
  new Map(paths.map((path) => [Path.make(path), new TextEncoder().encode(path + "\n")]));

/** One local host with a `main` of one commit. Nothing in it is a stand-in but the disk. */
export const hostScene = Effect.gen(function* () {
  const seeded = yield* Git.tree(
    Git.empty,
    new Map([
      [Path.make("README"), { mode: "100644", content: new TextEncoder().encode("read me\n") }],
    ]),
  );
  const first = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  const store = Result.getOrThrow(
    Git.point(Result.getOrThrow(Git.add(seeded.store, first)), Ref.toRef(main), first.id),
  );
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);
  const db = fromNodeSqlite(yield* database(":memory:"));
  const local = yield* Layer.build(
    Local.layer({
      database: db,
      repositories: new Map([[repository, git]]),
      writer: account(7, "bot", "bot"),
      settings: { most: Settings.Most.make(100), pollInterval: "1 second" },
    }),
  );
  const host = Context.get(local, CodeHost.CodeHost);
  const headOf = (name: Ref.BranchName) =>
    Effect.map(git.readRefs(Ref.toRef(name)), (refs) => refs[0]?.commit);
  const point = Effect.fnUntraced(function* (name: string, to: CommitId) {
    const branch = Ref.BranchName.make(name);
    const from = Option.fromUndefinedOr(yield* headOf(branch));
    yield* git.moveRef({ ref: Ref.toRef(branch), from, to });
  });
  /** One commit with these files on top of `parent`, and nowhere yet. */
  const commit = Effect.fnUntraced(function* (parent: CommitId, paths: readonly string[]) {
    const tree = yield* git.editTree(parent, files(paths));
    const message = paths.join(" ");
    return (yield* git.writeCommit({ tree, parents: [parent], author: seeder, message })).id;
  });
  const open = Effect.fnUntraced(function* (branch: string) {
    const ask = new ChangeRequest.OpenAsk({
      source: { repository, name: Ref.BranchName.make(branch) },
      target: main,
      title: "a title that no room may show",
      description: "",
      draft: false,
    });
    return (yield* Context.get(local, CodeHost.OpenWriter).write(Write.Write.open(repository, ask)))
      .id;
  });
  const checked = (at: CommitId, name: string, state: Check.CheckState) =>
    Check.postCheck(repository, at, { name: Check.CheckName.make(name), state }).pipe(
      Effect.provideContext(local),
    );
  /** The host's own merge of this change, under a rule that asks for nothing. */
  const merge = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId, at: CommitId) {
    const rule = { checks: [], needs: [] };
    yield* Context.get(local, Local.RefRules).set(repository, main, rule);
    yield* Context.get(local, CodeHost.QueueWriter).write(
      Write.Write.queue({
        request: `merge-${id.number}-${at}`,
        change: id,
        expected: at,
        terms: { rule, ci: ["none/of/these"] },
      }),
    );
    return Option.getOrThrow(yield* Context.get(local, Local.Queue).merge(repository));
  });
  const reviewsOf = (id: ChangeRequest.ChangeRequestId) =>
    Effect.map(host.get(Read.Read.reviews(id)), ({ reviews }) =>
      reviews.map((each: Review.Review) => ({
        says: each._tag,
        by: each.reviewer.id,
        commit: each.commit,
      })),
    );
  /** All that the host keeps: each row of its file, and each ref. */
  const kept = Effect.gen(function* () {
    const tables = db.run("SELECT name FROM sqlite_master WHERE type = 'table'", []);
    const rows = tables.map(({ name }) => [name, db.run(`SELECT * FROM "${String(name)}"`, [])]);
    return JSON.stringify([
      rows,
      yield* git.readRefs(Ref.RefName.make("refs/heads")),
      yield* git.readRefs(Ref.RefName.make("refs/changes")),
    ]);
  });
  return {
    root: first.id,
    git,
    host,
    patchSets: Context.get(local, Local.PatchSets),
    reviews: Context.get(local, Local.Reviews),
    headOf,
    point,
    commit,
    open,
    checked,
    merge,
    reviewsOf,
    kept,
  };
});
