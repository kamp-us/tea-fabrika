// What the listener provider's laws share: the generators the plan names ((s) subjects, (e) read errors, (b) subjects codehost refuses,
// (d) defects), a local code host on memory repositories and `node:sqlite` with ways to change what it holds, and a host whose reads a
// law counts, delays and fails.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
  ChangeRequest,
  ChangeRequests,
  Check,
  CodeHost,
  Errors,
  HostAccount,
  RepositoryPath,
  Review,
  Settings,
  Subject,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import type { Subject as Watched } from "@kalfa/fabrika/listener";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as MemoryRepository from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import { Path } from "@kalfa/git/Tree";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Arbitrary, Cause, Context, Effect, Layer, Option, Redacted, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import { answerBytes } from "./Listener.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 4019;

/** The largest answer a watch gets, in bytes of its JSON, as the setting says it. */
export const LARGEST = Option.getOrThrow(answerBytes.default);

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))).pipe(
    Arbitrary.map((n) => choices[n % choices.length]!),
  );

/** A JSON text of a value in which every object's keys come in one order, written out by hand: no function of the app's is asked. */
export const canonical = (value: Schema.Json): string => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join() + "]";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const fields = Object.entries<Schema.Json>(value)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, one]) => JSON.stringify(key) + ":" + canonical(one));
  return "{" + fields.join() + "}";
};

/** The hash of a text, in hex. */
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// ---- (e) read errors, (d) defects, (b) refused subjects

const below = Redacted.make(new Error("the failure under it"));

/** Every read error of codehost, each reason of a refusal among them, with the reason the listener is told. */
export const readErrors: ReadonlyArray<
  readonly [Errors.ReadError, "unavailable" | "refused" | "unreadable" | "tooMany"]
> = [
  [new Errors.HostUnavailable({}), "unavailable"],
  [new Errors.HostUnavailable({ cause: below }), "unavailable"],
  ...Errors.HostRefused.fields.reason.literals.map(
    (reason) => [new Errors.HostRefused({ reason }), "refused"] as const,
  ),
  [new Errors.HostUnreadable({ cause: below }), "unreadable"],
  [new Errors.TooMany({ most: 500 }), "tooMany"],
];

/** The ways a read can die: a defect, a thrown error, and a failure and a defect in one cause. */
export const defects: Readonly<Record<string, Effect.Effect<never, Errors.ReadError>>> = {
  die: Effect.die(new Error("the host broke")),
  thrown: Effect.sync(() => {
    throw new Error("the host threw");
  }),
  both: Effect.failCause(
    Cause.combine(Cause.fail(new Errors.HostUnavailable({})), Cause.die(new Error("and broke"))),
  ),
};

export const REPO = "kamp-us/sample";
const repository = Schema.decodeUnknownSync(RepositoryPath.RepositoryPath)(REPO);

const hex = (minLength: number, maxLength: number) =>
  Arbitrary.array(pick([..."0123456789abcdef"]), { minLength, maxLength }).pipe(
    Arbitrary.map((each) => each.join("")),
  );

/** Subjects the listener takes and codehost refuses: a commit too short or in upper case, and a repository with no `/`. */
export const refusedSubject: Arbitrary.Arbitrary<Watched> = Arbitrary.all({
  fault: pick(["short", "upper", "repository"] as const),
  kind: pick(["changeRequest", "reviews", "checks"] as const),
  short: hex(1, 39),
  full: hex(39, 39),
}).pipe(
  Arbitrary.map(({ fault, kind, short, full }): Watched => {
    if (fault === "short") return { _tag: "checks", repository: REPO, commit: short };
    if (fault === "upper")
      return { _tag: "checks", repository: REPO, commit: "A" + full.toUpperCase() };
    return kind === "checks"
      ? { _tag: kind, repository: "sample", commit: "a" + full }
      : { _tag: kind, repository: "sample", number: short.length };
  }),
);

// ---- the local host

const signature = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});

const gitSettings = Schema.decodeUnknownSync(GitSettings.Settings)({
  limits: {
    commits: 1000,
    refs: 1000,
    bytes: 1_000_000,
    files: 1000,
    diff: 1_000_000,
    blob: 1_000_000,
    time: "1 minute",
    remote: "1 minute",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "local host", email: "host@local.invalid" },
});

const branch = Schema.decodeUnknownSync(Ref.BranchName);
const topic = branch("topic");

/** A store of three commits in a row: `main` at the first, `topic` at the second, and the third held by no branch. */
const seeded = Effect.gen(function* () {
  let store = MemoryRepository.empty;
  const commits: CommitId[] = [];
  for (const word of ["one", "two", "three"]) {
    const made = yield* MemoryRepository.tree(
      store,
      new Map([
        [
          Schema.decodeUnknownSync(Path)("file"),
          { mode: "100644" as const, content: new TextEncoder().encode(word) },
        ],
      ]),
    );
    const commit = yield* MemoryRepository.commit({
      tree: made.id,
      parents: commits.slice(-1),
      author: signature,
      committer: signature,
      message: word + "\n",
    });
    store = Result.getOrThrow(MemoryRepository.add(made.store, commit));
    commits.push(commit.id);
  }
  const [base, first, second] = commits as [CommitId, CommitId, CommitId];
  store = Result.getOrThrow(MemoryRepository.point(store, Ref.toRef(branch("main")), base));
  store = Result.getOrThrow(MemoryRepository.point(store, Ref.toRef(topic), first));
  return { store, first, second };
});

/** The kinds of subject the host holds. */
export const KINDS = ["changeRequest", "reviews", "checks"] as const;
export type Kind = (typeof KINDS)[number];

const account = (id: number) =>
  new HostAccount.HostAccount({
    id: Schema.decodeUnknownSync(HostAccount.AccountId)(id),
    name: "account" + id,
  });

/**
 * A local host that holds one change request, with a subject of each kind and `change`, which changes the answer of one kind's subject as a
 * person would: the branch moves, a review is added, or a check is posted. What it holds lasts as long as the scope, past any project host.
 */
export const localHost = Effect.gen(function* () {
  const { store, first, second } = yield* Effect.orDie(seeded);
  const git = yield* Layer.build(MemoryRepository.layer(store, gitSettings));
  const held = Context.get(git, MemoryRepository.MemoryStore);
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (open) => Effect.sync(() => open.close()),
  );
  const context = yield* Layer.build(
    Local.layer({
      database: fromNodeSqlite(db),
      repositories: new Map([[repository, Context.get(git, Repository)]]),
      writer: account(7),
      settings: { most: Settings.Most.make(500), pollInterval: "1 second" },
    }),
  ).pipe(Effect.orDie);
  const { id } = yield* ChangeRequests.open(
    repository,
    new ChangeRequests.OpenAsk({
      source: { repository, name: topic },
      target: branch("main"),
      title: "Try it",
      description: "",
      draft: false,
    }),
  ).pipe(Effect.provideContext(context), Effect.orDie);
  const subjects: Readonly<Record<Kind, Watched>> = {
    changeRequest: { _tag: "changeRequest", repository: REPO, number: id.number },
    reviews: { _tag: "reviews", repository: REPO, number: id.number },
    checks: { _tag: "checks", repository: REPO, commit: first },
  };
  let changes = 0;
  let head = first;
  const change = (kind: Kind) =>
    Effect.suspend((): Effect.Effect<unknown, unknown> => {
      changes += 1;
      switch (kind) {
        case "changeRequest":
          head = head === first ? second : first;
          return Effect.flatMap(held.get, (now) =>
            held.set({ ...now, refs: new Map(now.refs).set(Ref.toRef(topic), head) }),
          );
        case "reviews":
          return Context.get(context, Local.Reviews).add(
            new ChangeRequest.ChangeRequestId(id),
            new Review.Approve({ reviewer: account(100 + changes), commit: first }),
            `review-${changes}`,
          );
        case "checks":
          return Check.postCheck(repository, first, {
            name: Check.CheckName.make("check" + changes),
            state: "Passed",
          }).pipe(Effect.provideContext(context));
      }
    }).pipe(Effect.orDie);
  const host = Context.get(context, CodeHost.CodeHost);
  /** What the host answers now to one kind's subject, asked without the provider. */
  const answer = (kind: Kind) =>
    Subject.read(Schema.decodeUnknownSync(Subject.Subject)(subjects[kind])).pipe(
      Effect.provideService(CodeHost.CodeHost, host),
      Effect.orDie,
    );
  return { host, subjects, change, answer };
}).pipe(Effect.provide(Digest.layerWebCrypto));

/** A host whose reads are counted, each let through only by `before`, which may delay it, fail it or break it. */
export const gated = (host: CodeHost.CodeHost["Service"]) => {
  const gate: { before: Effect.Effect<void, Errors.ReadError> } = { before: Effect.void };
  const reads: string[] = [];
  const service: CodeHost.CodeHost["Service"] = {
    ...host,
    get: (read) =>
      Effect.suspend(() => {
        reads.push(read.name);
        return Effect.andThen(gate.before, host.get(read));
      }),
  };
  return { service, reads, gate };
};
