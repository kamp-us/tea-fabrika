// What the author laws share: a change of drawn commits over memory Git, beside the rows that a builder's edit and a push leave, written here
// by hand in the shapes `Edits` and `Publications` save.
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import { Repository } from "@kalfa/git/Repository";
import { Path, type TreeId } from "@kalfa/git/Tree";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Context, Effect, Layer, Result, type Schema } from "effect";

import { gitSettings } from "./Changes.test-support.ts";
import { seeder } from "./Delivery.test-support.ts";
import { project } from "./Tracker.test-support.ts";

const uuid = (kind: string, n: number) =>
  `00000000-0000-4000-${kind}-${String(n).padStart(12, "0")}`;
type Append = (
  stream: string,
  id: string,
  type: string,
  body: Schema.Json,
) => Effect.Effect<unknown, unknown>;
export interface Agent {
  readonly id: string;
  readonly name: string;
}

/** One builder's edit, as `edits/<project>` keeps it. */
export const editRows = (append: Append, of = project) => {
  let serial = 0;
  return Effect.fnUntraced(function* (
    agent: Agent,
    ticket: number,
    parent: string,
    /** The trees of an accepted edit. A stuck one has an end without any, an open one has no end, and a refused one has only its end: nobody was asked. */
    holds: readonly TreeId[] | "stuck" | "open" | "refused",
    job: string = uuid("8000", 700 + ++serial),
    /** The edit that a law saves by itself, whose rows before its end are written here. */
    named?: { readonly edit: string; readonly turn: string },
  ) {
    const n = ++serial;
    const request = named?.edit ?? "edit" + n;
    const turn = named?.turn ?? "turn-of-edit-" + n;
    const row = (tag: string, more: Schema.JsonObject) =>
      append("edits/" + of, tag + n, tag, { _tag: tag, request, ...more });
    if (holds === "refused") {
      yield* row("stuck", { why: "refused" });
      return { job, turn };
    }
    yield* row("asked", {
      job,
      step: uuid("8000", 800 + n),
      agent: { _tag: "agent", ...agent, actsFor: "owner" },
      ticket,
      revision: 1,
      version: 1,
      reference: turn,
      parent,
      roleBrief: "d".repeat(64),
    });
    yield* row("taken", {});
    if (holds === "stuck") yield* row("stuck", { why: "stopped" });
    else if (holds !== "open")
      // A builder makes its own commits, so no pushed commit ever has their ids.
      yield* row("accepted", {
        edit: {
          job,
          turn,
          request,
          parent,
          commits: holds.map((tree, at) => ({ commit: String(at + 1).padStart(40, "e"), tree })),
          tree: holds.at(-1)!,
        },
      });
    return { job, turn };
  });
};

interface Push {
  readonly branch: string;
  readonly repository: string;
  /** What its request named. Only the sender says so. */
  readonly job: string;
  readonly turn: string;
  readonly answered?: boolean;
}
/** One push, as `os/branch-outcomes` keeps it. A commit without an id was sent, and no row says that it landed. */
const pushRows = (append: Append) => {
  let serial = 0;
  return Effect.fnUntraced(function* (
    { branch, repository, job, turn, answered = true }: Push,
    commits: readonly { readonly tree: TreeId; readonly commit?: CommitId | undefined }[],
  ) {
    const n = ++serial;
    const row = (tag: string, more: Schema.JsonObject) =>
      append("os/branch-outcomes", "push" + tag + ++serial, tag, {
        _tag: tag,
        project,
        repository,
        branch,
        name: "pusher" + n,
        id: uuid("b000", n),
        request: "push" + n,
        ...more,
      });
    yield* row("asked", {
      content: "content",
      program: "/packs/fabrika/changerequest",
      version: "installed",
      job,
      turn,
      senders: [{ _tag: "human", id: "member" }],
      target: "main",
      title: null,
      branchIs: "held",
      parent: "0".repeat(40),
      edit: commits.length ? "edit" : null,
      commits: commits.map(({ tree }) => ({ accepted: "e".repeat(40), tree, message: "work" })),
    });
    for (const [at, { commit }] of commits.entries())
      if (commit) yield* row("settled", { step: at + 1, commit, recovered: false });
    if (answered)
      yield* row("answered", {
        content: "content",
        answer: { _tag: "refused", why: "host", head: null },
        cause: null,
      });
  });
};

/** Memory Git with one commit on `main`, and an empty Ledger. */
export const world = Effect.gen(function* () {
  const seeded = yield* Git.tree(Git.empty, new Map([[Path.make("README"), file("seed")]]));
  const root = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  const store = Result.getOrThrow(Git.add(seeded.store, root));
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const append: Append = (stream, id, type, body) =>
    ledger.append(stream, EntryId.make(id), { type, body });
  let serial = 0;
  /** One more commit. Two with the same text hold the same tree, whatever they stand on. */
  const commit = Effect.fnUntraced(function* (parent: CommitId, text: string) {
    const tree = yield* git.editTree(parent, new Map([[Path.make("tea"), file(text).content]]));
    const message = "commit " + ++serial;
    const { id } = yield* git.writeCommit({ tree, parents: [parent], author: seeder, message });
    return { commit: id, tree };
  });
  return {
    git,
    ledger,
    append,
    root: root.id,
    commit,
    edit: editRows(append),
    push: pushRows(append),
  };
});
const file = (text: string) => ({
  mode: "100644" as const,
  content: new TextEncoder().encode(text),
});
