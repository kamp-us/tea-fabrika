import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ChangeRequest, Errors, Write } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { EntryId } from "@kalfa/ledger";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { AcceptedEdits, BranchHosts, ChangeHosts } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { branch, kills, Seen } from "./Changes.process.test-support.ts";
import {
  account,
  asker,
  changeHost,
  commits,
  commitsOf,
  gitSettings,
  type Handed,
  pack,
  packWith,
  prepare,
  repository,
  swapped,
  write,
} from "./Changes.test-support.ts";
import { database, read } from "./CI.test-support.ts";
import { probe } from "./Runner.test-support.ts";

const seeder = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
const unavailable = new Errors.HostUnavailable({ cause: Redacted.make("private") });
const poll = Duration.millis(20);
const denied = new Errors.HostRefused({ reason: "denied", cause: Redacted.make("private") });
/** Which host call goes wrong. An `opened` one opens the change, and its answer is lost. A `silent` one opens it and never answers. */
type Down = "none" | "read" | "commit" | "open" | "opened" | "silent" | "denied";

/** One project file and one local host over memory Git. The host stays while runners come and go. */
const sceneOf = Effect.fnUntraced(function* (from: typeof pack) {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const seeded = yield* Git.tree(
    Git.empty,
    new Map([[Path.make("seed"), { mode: "100644", content: new Uint8Array([1]) }]]),
  );
  const root = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  const store = Result.getOrThrow(
    Git.point(
      Result.getOrThrow(Git.add(seeded.store, root)),
      Ref.toRef(Ref.BranchName.make("main")),
      root.id,
    ),
  );
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);
  let down: Down = "none";
  let refusals = 0;
  let writes = 0;
  let held = 0;
  let gate:
    | {
        readonly what: "read" | "commit";
        readonly from: number;
        readonly open: Deferred.Deferred<void>;
      }
    | undefined;
  const wait = (what: Down) =>
    Effect.suspend(() => {
      if (gate?.what !== what || writes < gate.from - 1) return Effect.void;
      held++;
      return Deferred.await(gate.open);
    });
  const meet = (what: Down) =>
    Effect.suspend(() => {
      if (down !== what) return Effect.void;
      refusals++;
      return Effect.fail(unavailable);
    });
  const host = yield* changeHost(git, fromNodeSqlite(yield* database(":memory:")), {
    read: Effect.andThen(wait("read"), meet("read")),
    write: Effect.fnUntraced(function* (what, effect) {
      yield* wait(what);
      yield* meet(what);
      if (what === "open" && down === "denied") return yield* denied;
      writes++;
      const answer = yield* effect;
      if (what === "open") yield* meet("opened");
      if (what === "open" && down === "silent") {
        refusals++;
        return yield* Effect.never;
      }
      return answer;
    }),
  });
  const installation = yield* prepare(dir + "/project.db", yield* from, true, poll, host.context);
  return {
    ...installation,
    ...host,
    root: root.id,
    writes: () => writes,
    /** The host answers no call of this kind until told otherwise. */
    fail: (what: Down) => {
      down = what;
      refusals = 0;
    },
    /** Every host call of this kind waits from now on, once `from - 1` writes were made, and `held` counts them, until `release`. */
    hold: Effect.fnUntraced(function* (what: "read" | "commit", from = 1) {
      gate = { what, from, open: yield* Deferred.make<void>() };
    }),
    held: () => held,
    release: Effect.suspend(() => {
      const open = gate?.open ?? Deferred.makeUnsafe<void>();
      gate = undefined;
      return Deferred.succeed(open, undefined);
    }),
    /** Waits until a publish met the failing host. */
    met: Effect.repeat(Effect.sleep("5 millis"), { until: () => refusals > 0 }),
    text: (at: CommitId, path: string) =>
      Effect.map(git.readText(at, Path.make(path)), Option.getOrUndefined),
    /** Moves a branch with plain Git, as another person would. A `new` one is pushed for the first time. */
    foreign: Effect.fnUntraced(function* (
      branch: string,
      from: CommitId,
      text: string,
      is: "new" | "there" = "there",
    ) {
      const tree = yield* git.editTree(
        from,
        new Map([[Path.make("foreign"), new TextEncoder().encode(text)]]),
      );
      const { id } = yield* git.writeCommit({
        tree,
        parents: [from],
        author: seeder,
        message: text,
      });
      yield* git.moveRef({
        ref: Ref.toRef(Ref.BranchName.make(branch)),
        from: is === "new" ? Option.none() : Option.some(from),
        to: id,
      });
      return id;
    }),
    /** Opens a change by hand, with no process that asks for it. */
    openBy: (branch: string) =>
      Context.get(host.context, ChangeHosts)
        .opener(repository)
        .pipe(
          Effect.flatMap((writer) =>
            writer.write(
              Write.Write.open(
                repository,
                new ChangeRequest.OpenAsk({
                  source: { repository, name: Ref.BranchName.make(branch) },
                  target: Ref.BranchName.make("main"),
                  title: "theirs",
                  description: "",
                  draft: false,
                }),
              ),
            ),
          ),
        ),
  };
});
const scene = sceneOf(pack);

const word = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{0,8}$/u));
const chain = Arbitrary.array(
  Arbitrary.array(Arbitrary.schema(word), { minLength: 1, maxLength: 3 }),
  { minLength: 1, maxLength: 3 },
);
const depth = { arbitrary: { seed: 3828, runs: runsFor({ fast: 3, full: 6 }) } };

/** Starts one process and sends it one propose. */
const proposeOne = Effect.fnUntraced(function* (
  f: Effect.Success<typeof scene>,
  app: Effect.Success<ReturnType<Effect.Success<typeof scene>["open"]>>,
  job: string,
  first: readonly (readonly string[])[],
) {
  const { to, target } = yield* app.start("one", "fabrikalfa/" + job);
  const asker = { job, turn: "turn" };
  const commits = commitsOf("first", first);
  const ids = yield* f.edits.accept(asker, f.root, commits);
  const data = { ...asker, base: f.root, title: "title", description: "", commits: ids };
  expect((yield* app.submit(to, "d1", { _tag: "propose", data }))._tag).toBe("accepted");
  const pushed = Effect.gen(function* () {
    const [only] = yield* app.events(target, 1);
    expect(only!.event).toMatchObject({
      name: "pushed",
      data: { asker: { ...asker, request: "d1" } },
    });
    const made = yield* f.historyOf("fabrikalfa/" + job, f.root);
    expect(made.map(({ message }) => message)).toEqual(messages(commits));
  });
  return { target, pushed };
});

const messages = (commits: ReturnType<typeof commitsOf>) => commits.map(({ message }) => message);

it.effect.prop(
  "A1 one change takes a propose and a later push, and each ending leaves once, with its body, under its own asker",
  {
    first: chain,
    second: chain,
    job: Arbitrary.schema(word),
    cut: Arbitrary.schema(Schema.Literals(["read", "commit", "open"])),
    wrong: Arbitrary.schema(Schema.Literals(["empty", "edit"])),
    swap: Arbitrary.schema(Schema.Boolean),
  },
  ({ first, second, job, cut, wrong, swap }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const branch = "fabrikalfa/" + job;
      const [a, b] = swap ? (["alternate", "caller"] as const) : (["caller", "alternate"] as const);
      const askerOf = (n: number) => ({ job: job + n, turn: "turn" + n });
      const proposed = commitsOf("first", first);
      const pushed = commitsOf("second", second);
      f.fail(cut);
      const { to, target } = yield* Effect.scoped(
        Effect.gen(function* () {
          const app = yield* f.open(a);
          const process = yield* app.start("one", branch);
          const answer = yield* app.submit(process.to, "d1", {
            _tag: "propose",
            data: {
              ...askerOf(1),
              base: f.root,
              title: "title",
              description: "why",
              commits: yield* f.edits.accept(askerOf(1), f.root, proposed),
            },
          });
          expect(answer._tag).toBe("accepted");
          yield* f.met;
          expect(yield* app.events(process.target, 0)).toEqual([]);
          return process;
        }),
      );
      // The first asker's runner is gone. Another one's now carries the request it left.
      f.fail("none");
      const wanted: unknown[] = [];
      const stamped = (who: typeof a | typeof b, name: string, data: unknown) => ({
        event: { _tag: "event", name, data },
        identity: { _tag: "stamped", senders: [f[who]] },
      });
      const next = yield* Effect.scoped(
        Effect.gen(function* () {
          const app = yield* f.open(b);
          const send = Effect.fnUntraced(function* (id: string, message: Schema.Json) {
            expect((yield* app.submit(to, id, message))._tag).toBe("accepted");
            yield* app.events(target, wanted.length + 1);
          });
          yield* app.events(target, 1);
          const made = yield* f.historyOf(branch, f.root);
          expect(made.map(({ message }) => message)).toEqual(messages(proposed));
          const head = made.at(-1)!.id;
          const [change] = yield* f.changesOf(branch);
          expect(change).toMatchObject({ title: "title", description: "why" });
          const receipt = { repository, change: change!.number, account };
          wanted.push(
            stamped(a, "pushed", {
              ...receipt,
              patchSet: 1,
              commit: head,
              asker: { ...askerOf(1), request: "d1" },
            }),
          );
          expect(yield* app.events(target, 1)).toEqual(wanted);

          const [path] = Object.keys(proposed.at(-1)!.edit);
          const same = [{ message: "bad", edit: write(path!, `first ${first.length - 1}`) }];
          // A commit that changes nothing, or one that nobody accepted.
          const bad = yield* wrong === "empty"
            ? f.edits.accept(askerOf(2), head, same)
            : f.edits.unaccepted(head, pushed);
          yield* send("d2", {
            _tag: "push",
            data: { ...askerOf(2), parent: head, commits: bad },
          });
          wanted.push(stamped(b, "refused", { ...askerOf(2), request: "d2", why: wrong, head }));
          expect(yield* app.events(target, 2)).toEqual(wanted);

          yield* send("d3", {
            _tag: "push",
            data: {
              ...askerOf(3),
              parent: head,
              commits: yield* f.edits.accept(askerOf(3), head, pushed),
            },
          });
          const all = yield* f.historyOf(branch, f.root);
          expect(all.map(({ message }) => message)).toEqual([
            ...messages(proposed),
            ...messages(pushed),
          ]);
          const last = all.at(-1)!.id;
          const changes = yield* f.changesOf(branch);
          expect(changes).toHaveLength(1);
          const set = changes[0]!.sets.at(-1)!;
          expect(set.commit).toBe(last);
          wanted.push(
            stamped(b, "pushed", {
              ...receipt,
              patchSet: set.number,
              commit: last,
              asker: { ...askerOf(3), request: "d3" },
            }),
          );
          expect(yield* app.events(target, 3)).toEqual(wanted);

          const found = yield* f.foreign(branch, last, "someone else");
          // Nobody asked for this one, so the job that pushed last hears of it, and the next request still ends as moved.
          const outside = { ...receipt, account: null, asker: null };
          wanted.push(
            stamped(b, "pushed", { ...outside, patchSet: set.number + 1, commit: found }),
          );
          expect(yield* app.events(target, 4)).toEqual(wanted);
          yield* send("d4", {
            _tag: "push",
            data: {
              ...askerOf(4),
              parent: last,
              commits: yield* f.edits.accept(askerOf(4), last, [
                { message: "late", edit: write("late", "late") },
              ]),
            },
          });
          wanted.push(stamped(b, "moved", { ...askerOf(4), request: "d4", expected: last, found }));
          expect(yield* app.events(target, 5)).toEqual(wanted);
          return { last, found };
        }),
      );
      // A last runner wakes the program once more. What is over stays over, so only the new request adds an event.
      const app = yield* f.open(a);
      const answer = yield* app.submit(to, "d5", {
        _tag: "push",
        data: {
          ...askerOf(5),
          parent: next.last,
          commits: yield* f.edits.accept(askerOf(5), next.last, [
            { message: "later", edit: write("later", "later") },
          ]),
        },
      });
      expect(answer._tag).toBe("accepted");
      wanted.push(
        stamped(a, "refused", { ...askerOf(5), request: "d5", why: "moved", head: next.last }),
      );
      expect(yield* app.events(target, 6)).toEqual(wanted);
      expect((yield* f.historyOf(branch, f.root)).at(-1)?.id).toBe(next.found);
      expect(yield* f.changesOf(branch)).toHaveLength(1);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

/** A commit message whose first line with words is `title`: blank lines before it, spaces around it and a body after it change nothing. */
const titled = Arbitrary.all({
  blank: Arbitrary.array(Arbitrary.schema(Schema.Literals(["", " ", "\t", "\r"])), {
    maxLength: 3,
  }),
  around: Arbitrary.schema(Schema.Literals(["", " ", "  "])),
  words: Arbitrary.array(Arbitrary.schema(word), { minLength: 1, maxLength: 3 }),
  end: Arbitrary.schema(Schema.Literals(["", "\n", "\r\n\r\nWhy it changed.\n"])),
}).pipe(
  Arbitrary.map(({ blank, around, words, end }) => {
    const title = words.join(" ");
    return { title, message: [...blank, around + title + around].join("\n") + end };
  }),
);

// https://github.com/kamp-us/tea-fabrika/issues/3828#issuecomment-7936475577: what a `propose` leaves out is filled from what was saved of it.
for (const [what, cuts] of [
  ["commits", ["read", "commit", "open", "opened"]],
  ["no commits", ["read", "open", "opened"]],
  ["no commits, on a branch a person pushed", ["read", "open", "opened"]],
] as const)
  it.effect.prop(
    `A1 a propose with no title and no description, cut and resumed, makes one change with the title its request gives and an empty description (${what})`,
    {
      first: chain,
      top: titled,
      job: Arbitrary.schema(word),
      cut: Arbitrary.schema(Schema.Literals(cuts)),
    },
    ({ first, top, job, cut }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const branch = "fabrikalfa/" + job;
        const asker = { job, turn: "turn" };
        const proposed = commitsOf("first", first).map((commit, k) =>
          k ? commit : { ...commit, message: top.message },
        );
        const ids = yield* f.edits.accept(asker, f.root, proposed);
        const whole = { ...asker, base: f.root, commits: ids };
        const before = what === "no commits" ? 1 : 0;
        const theirs = what === "no commits, on a branch a person pushed";
        const pushed = theirs ? yield* f.foreign(branch, f.root, top.message, "new") : undefined;
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            const { to, target } = yield* app.start("one", branch);
            const send = Effect.fnUntraced(function* (id: string, data: Schema.Json) {
              const answer = yield* app.submit(to, id, { _tag: "propose", data });
              expect(answer._tag).toBe("accepted");
            });
            let data: Schema.Json = whole;
            // The commits are on the branch already: from a publish that stopped halfway, or from a person. A typed line has no `commits` key.
            if (pushed) data = { ...asker, base: pushed };
            if (what === "no commits") {
              f.fail("denied");
              yield* send("halfway", whole);
              const [{ event } = { event: undefined }] = yield* app.events(target, 1);
              const head = (yield* f.historyOf(branch, f.root)).at(-1)!.id;
              expect(event).toMatchObject({ name: "refused", data: { why: "host", head } });
              expect(yield* f.changesOf(branch)).toEqual([]);
              data = { ...asker, base: head, commits: [] };
            }
            f.fail(cut);
            yield* send("d1", data);
            yield* f.met;
            expect(yield* app.events(target, before)).toHaveLength(before);
            return target;
          }),
        );
        f.fail("none");
        const app = yield* f.open("caller");
        const event = (yield* app.events(target, before + 1))[before]?.event;
        const made = yield* f.historyOf(branch, f.root);
        expect(made.map(({ message }) => message)).toEqual(
          theirs ? [top.message] : messages(proposed),
        );
        const changes = yield* f.changesOf(branch);
        expect(changes.map(({ title, description }) => ({ title, description }))).toEqual([
          { title: what === "commits" ? top.title : branch, description: "" },
        ]);
        expect(event).toMatchObject({
          name: "pushed",
          data: {
            asker: { ...asker, request: "d1" },
            change: changes[0]!.number,
            commit: made.at(-1)!.id,
          },
        });
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

/** What the room reads of an event. */
const said = ({ event }: { readonly event: { readonly _tag: string } }) => {
  const { name, data } = Schema.decodeUnknownSync(
    Schema.Struct({ name: Schema.String, data: Schema.Json }),
  )(event);
  return Program.wordsFrom(changerequest.declaration, { name, data });
};
const failed = (why: string) => ({
  _tag: "step",
  result: "failed",
  text: "failed to publish: " + why,
});
const short = (commit: string) => commit.slice(0, 7);

// https://github.com/kamp-us/tea-fabrika/issues/4307. Plants: make `commits` required again; save each move, as before; say "someone else moved
// the branch" of a base typed wrong.
it.effect.prop(
  "P5 and P6 a person pushes a branch, starts its writer and types the propose: each wrong base is told where the branch is, the right one after it opens the one change, and the saved request names no commits",
  {
    job: Arbitrary.schema(word),
    wrong: Arbitrary.array(
      Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u))),
      { maxLength: 3 },
    ),
  },
  ({ job, wrong }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const branch = "fabrikalfa/" + job;
      const COMMIT = yield* f.foreign(branch, f.root, "Say hello", "new");
      const app = yield* f.open("caller");
      const { target } = yield* app.start("change", branch);
      const lineOf = (base: string) =>
        `@change propose --job hand --turn 1 --base ${base} --title "My first change"`;
      for (const [n, base] of wrong.entries()) {
        expect(yield* app.type(lineOf(base))).toMatchObject({ _tag: "accepted" });
        const events = yield* app.events(target, n + 1);
        expect(events.at(-1)!.event).toMatchObject({
          name: "moved",
          data: { job: "hand", turn: "1", expected: base, found: COMMIT },
        });
        expect(said(events.at(-1)!)).toEqual(
          failed(`the branch is at ${short(COMMIT)}, not at ${short(base)}`),
        );
        expect(yield* f.changesOf(branch)).toEqual([]);
      }
      expect(yield* app.type(lineOf(COMMIT))).toMatchObject({ _tag: "accepted" });
      const events = yield* app.events(target, wrong.length + 1);
      const changes = yield* f.changesOf(branch);
      expect(changes).toMatchObject([
        { title: "My first change", description: "", sets: [{ number: 1, commit: COMMIT }] },
      ]);
      const { number } = changes[0]!;
      expect(events.at(-1)!.event).toMatchObject({
        name: "pushed",
        data: {
          asker: { job: "hand", turn: "1" },
          change: number,
          patchSet: 1,
          commit: COMMIT,
          account,
        },
      });
      expect(said(events.at(-1)!)).toEqual({
        _tag: "notice",
        text: `pushed ${short(COMMIT)}, patch set 1 of change ${number}`,
      });
      const asked = (yield* read(app.ledger, InboxLedger.streamOf(target.name))).flatMap(
        ({ body }) => {
          const mail = Schema.decodeUnknownOption(ProcessLedger.Addressed)(body);
          return Option.toArray(Option.map(mail, ({ message }) => message));
        },
      );
      expect(asked).toContainEqual({
        _tag: "propose",
        data: { job: "hand", turn: "1", base: COMMIT, title: "My first change" },
      });
      expect((yield* f.historyOf(branch, f.root)).map(({ id }) => id)).toEqual([COMMIT]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

// Plants: hand a change from a branch to itself to the host, and it is told as a missing right; say "already open" of any change.
it.effect.prop(
  "P1 what a person reads after a propose on a pushed branch is true of where the branch was, whose it was and what was on it",
  { job: Arbitrary.schema(word), other: Arbitrary.schema(word) },
  ({ job, other }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const app = yield* f.open("caller");
      const rows = {
        base: "",
        gone: "there is nothing to publish",
        moved: "",
        claimed: "this program may not write that branch",
        change: "the branch already has a change request",
        outside: "this program may not write that branch",
        itself: "a change cannot go from a branch to itself",
      } as const;
      for (const [row, why] of Object.entries(rows)) {
        const branch = (row === "outside" ? "other/" : "fabrikalfa/") + job + "-" + row;
        const at = row === "gone" ? branch + "-elsewhere" : branch;
        const base = yield* f.foreign(at, f.root, other, "new");
        const propose = { _tag: "propose", data: { job, turn: "turn", base } } as const;
        const found = row === "moved" ? yield* f.foreign(branch, base, job + " more") : base;
        if (row === "claimed" || row === "change") {
          const first = yield* app.start("first-" + row, branch);
          // One claims the branch and opens nothing. The other's change is there before anybody asks.
          if (row === "claimed") f.fail("denied");
          else yield* f.openBy(branch);
          yield* app.submit(first.to, "d-first-" + row, propose);
          yield* app.events(first.target, 1);
          f.fail("none");
        }
        const { to, target } = yield* app.start(
          "writer-" + row,
          branch,
          row === "itself" ? { target: branch } : {},
        );
        yield* app.submit(to, "d-" + row, propose);
        const [event] = yield* app.events(target, 1);
        const changes = yield* f.changesOf(branch);
        expect(said(event!), row).toEqual(
          row === "base"
            ? {
                _tag: "notice",
                text: `pushed ${short(base)}, patch set 1 of change ${changes[0]!.number}`,
              }
            : failed(
                row === "moved" ? `the branch is at ${short(found)}, not at ${short(base)}` : why,
              ),
        );
        expect(changes, row).toHaveLength(row === "base" || row === "change" ? 1 : 0);
        // The program answers this one by itself. No host is asked, so none can answer.
        if (row === "itself") expect(yield* app.answersTo(target)).toEqual([]);
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

for (const at of ["first commit", "later commit", "open"] as const)
  it.effect.prop(
    `A1 a publish that meets a pause sends nothing more until resume, then ends once (${at})`,
    {
      first: chain,
      job: Arbitrary.schema(word),
      reopens: Arbitrary.schema(Schema.Boolean),
    },
    ({ first, job, reopens }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const branch = "fabrikalfa/" + job;
        const asker = { job, turn: "turn" };
        const proposed = commitsOf("first", [["a"], ...first]);
        // The pause comes during the call before, so it is this one that meets it.
        const sent = { "first commit": 0, "later commit": 1, open: proposed.length }[at];
        const still = Effect.gen(function* () {
          yield* Effect.sleep(Duration.times(poll, 8));
          expect(f.writes()).toBe(sent);
          expect(yield* f.changesOf(branch)).toEqual([]);
        });
        const { to, target } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            const process = yield* app.start("one", branch);
            yield* sent ? f.hold("commit", sent) : f.hold("read");
            const data = {
              ...asker,
              base: f.root,
              title: "title",
              description: "",
              commits: yield* f.edits.accept(asker, f.root, proposed),
            };
            const answer = yield* app.submit(process.to, "d1", { _tag: "propose", data });
            expect(answer._tag).toBe("accepted");
            yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => f.held() > 0 });
            expect((yield* app.control("pause", "one", process.to))._tag).toBe("accepted");
            yield* f.release;
            yield* still;
            if (!reopens) {
              expect((yield* app.control("resume", "one", process.to))._tag).toBe("accepted");
              yield* app.events(process.target, 1);
            }
            return process;
          }),
        );
        const app = yield* f.open("caller");
        if (reopens) {
          yield* still;
          expect((yield* app.control("resume", "one", to))._tag).toBe("accepted");
        }
        const events = yield* app.events(target, 1);
        const made = yield* f.historyOf(branch, f.root);
        expect(made.map(({ message }) => message)).toEqual(messages(proposed));
        expect(f.writes()).toBe(proposed.length + 1);
        const changes = yield* f.changesOf(branch);
        expect(changes).toHaveLength(1);
        expect(events.map(({ event }) => event)).toEqual([
          {
            _tag: "event",
            name: "pushed",
            data: {
              repository,
              change: changes[0]!.number,
              patchSet: 1,
              commit: made.at(-1)!.id,
              asker: { ...asker, request: "d1" },
              account,
            },
          },
        ]);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

it.effect.prop(
  "A1 a plain append by the installer to a stream of the runner is refused, so none is written by accident",
  {
    stream: Arbitrary.schema(
      Schema.Literals(["os/branch-writes", "os/branch-dispatches", "os/branch-outcomes"]),
    ),
    type: Arbitrary.schema(word),
    body: Arbitrary.schema(Schema.Json),
  },
  ({ stream, type, body }) =>
    Effect.gen(function* () {
      const { ledger } = yield* (yield* scene).open("caller");
      const id = EntryId.make(crypto.randomUUID());
      const answer = yield* Effect.flip(ledger.append(stream, id, { type, body }));
      expect(answer._tag).toBe("AdmissionRefused");
      expect(yield* read(ledger, stream)).toEqual([]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

it.effect.prop(
  "A2 only the answer to a process's own request settles it: a copy for another request or process changes nothing",
  { first: chain, second: chain, job: Arbitrary.schema(word), patchSet: Schema.Natural },
  ({ first, second, job, patchSet }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const handed = new Map<string, Handed>();
      const app = yield* f.open("caller", {
        handed: (use, call) => {
          handed.set(use.recipient, use);
          // A program that wakes hands its unanswered use over again, with the same token.
          return Effect.andThen(call(use.input), call(use.input));
        },
      });
      const sites = yield* Effect.forEach([first, second], (drawn, n) =>
        Effect.gen(function* () {
          const branch = `fabrikalfa/${job}/${n}`;
          const process = yield* app.start("p" + n, branch);
          return {
            ...process,
            branch,
            commits: commitsOf("of " + n, drawn),
            asker: { job: job + n, turn: "turn" + n },
          };
        }),
      );
      yield* f.hold("read");
      for (const [n, { to, asker, commits }] of sites.entries()) {
        const ids = yield* f.edits.accept(asker, f.root, commits);
        const data = { ...asker, base: f.root, title: "title", description: "", commits: ids };
        expect((yield* app.submit(to, "ask" + n, { _tag: "propose", data }))._tag).toBe("accepted");
      }
      yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => f.held() >= sites.length });
      const inputs = sites.map(({ to }) => handed.get(to.id)!);
      const copies = [...inputs.map(({ input }) => input.token.id), crypto.randomUUID()].flatMap(
        (id) =>
          ["ask0", "ask1"].map((request) => ({
            id,
            message: {
              _tag: "@published",
              data: {
                _tag: "tool_answer",
                token: { tool: "changerequest.publish", id },
                result: {
                  _tag: "success",
                  value: {
                    request,
                    answer: {
                      _tag: "pushed",
                      change: 9,
                      patchSet: patchSet + 1,
                      commit: f.root,
                      account,
                    },
                  },
                },
              },
            },
          })),
      );
      let serial = 0;
      const spread = Effect.gen(function* () {
        // A project member sends each copy to each process.
        for (const { to } of sites)
          for (const { message } of copies)
            expect((yield* app.submit(to, "copy" + ++serial, message))._tag).toBe("refused");
        // The host's own binding for one process carries an answer meant for the other.
        for (const [n, { bound }] of inputs.entries())
          for (const { id, message } of copies)
            if (id !== inputs[n]!.input.token.id) yield* Effect.exit(bound.answer(id, message));
      });
      yield* spread;
      for (const { target } of sites) expect(yield* app.events(target, 0)).toEqual([]);
      // Each use was handed over twice, and one publish runs for it.
      expect(f.held()).toBe(sites.length);
      yield* f.release;
      const settled = Effect.forEach(sites, ({ target, branch, commits, asker }, n) =>
        Effect.gen(function* () {
          const events = yield* app.events(target, 1);
          const made = yield* f.historyOf(branch, f.root);
          expect(made.map(({ message }) => message)).toEqual(messages(commits));
          const [change] = yield* f.changesOf(branch);
          const commit = made.at(-1)!.id;
          expect(events.map(({ event }) => event)).toEqual([
            {
              _tag: "event",
              name: "pushed",
              data: {
                repository,
                change: change!.number,
                patchSet: 1,
                commit,
                asker: { ...asker, request: "ask" + n },
                account,
              },
            },
          ]);
          return commit;
        }),
      );
      const heads = yield* settled;
      yield* spread;
      // One more request of each process closes the round: only its own refusal joins the first ending.
      for (const [n, { to, target, asker, commits }] of sites.entries()) {
        const ids = yield* f.edits.accept(asker, f.root, commits);
        const data = { ...asker, parent: f.root, commits: ids };
        expect((yield* app.submit(to, "last" + n, { _tag: "push", data }))._tag).toBe("accepted");
        const events = yield* app.events(target, 2);
        expect(events.map(({ event }) => event).slice(1)).toEqual([
          {
            _tag: "event",
            name: "refused",
            data: { ...asker, request: "last" + n, why: "stale", head: heads[n] },
          },
        ]);
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

it.effect.prop(
  "A4 every path of an edit reaches Git as a path, a special object key too, and `absent` removes its file",
  { job: Arbitrary.schema(word) },
  ({ job }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const app = yield* f.open("caller");
      for (const [n, path] of ["__proto__", "constructor", "toString", "absent"].entries()) {
        const branch = `fabrikalfa/${job}-${n}`;
        const { to, target } = yield* app.start("one" + n, branch);
        const commits = [
          { message: "both", edit: { ...write(path, "absent"), seed: "absent" } },
          { message: "gone", edit: { [path]: "absent" } },
          { message: "back", edit: write(path, "last") },
        ];
        const asker = { job, turn: "turn" };
        const ids = yield* f.edits.accept(asker, f.root, commits);
        const data = { ...asker, base: f.root, title: "title", description: "", commits: ids };
        const answer = yield* app.submit(to, "d" + n, { _tag: "propose", data });
        expect(answer._tag).toBe("accepted");
        const [only] = yield* app.events(target, 1);
        expect(only!.event, path).toMatchObject({ name: "pushed" });
        const made = yield* f.historyOf(branch, f.root);
        const held = yield* Effect.forEach(made, ({ id }) => f.text(id, path));
        expect(held).toEqual(["absent", undefined, "last"]);
        for (const { id } of made) expect(yield* f.text(id, "seed")).toBeUndefined();
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

// A commit is an id alone, so it has no place for an unknown key.
for (const at of ["message", "data"] as const)
  it.effect.prop(
    `A4 a request with a key the program does not know is published once under its asker, and the next job after it (${at})`,
    {
      first: chain,
      second: chain,
      job: Arbitrary.schema(word),
      key: Arbitrary.schema(word),
      value: Arbitrary.schema(Schema.Json),
    },
    ({ first, second, job, key, value }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const branch = "fabrikalfa/" + job;
        const app = yield* f.open("caller");
        const { to, target } = yield* app.start("one", branch);
        // No field of a request starts this way, so the program drops it when it reads the message.
        const more = { ["unknown-" + key]: value };
        const extra = (place: typeof at) => (at === place ? more : {});
        const send = Effect.fnUntraced(function* (
          n: number,
          tag: string,
          data: object,
          drawn: typeof first,
          on = f.root,
        ) {
          const asker = { job: job + n, turn: "turn" + n };
          const commits = yield* f.edits.accept(asker, on, commitsOf("of " + n, drawn));
          const message = {
            _tag: tag,
            data: { ...asker, ...data, commits, ...extra("data") },
            ...extra("message"),
          };
          const sent = yield* Schema.decodeUnknownEffect(Schema.Json)(message);
          expect((yield* app.submit(to, "d" + n, sent))._tag).toBe("accepted");
          const { event, identity } = (yield* app.events(target, n))[n - 1]!;
          expect(identity).toEqual({ _tag: "stamped", senders: [f.caller] });
          const head = (yield* f.historyOf(branch, f.root)).at(-1)?.id;
          expect(event).toMatchObject({
            name: "pushed",
            data: { asker: { ...asker, request: "d" + n }, commit: head },
          });
          return head;
        });
        const head = yield* send(
          1,
          "propose",
          { base: f.root, title: "title", description: "" },
          first,
        );
        yield* send(2, "push", { parent: head }, second, head);
        const made = yield* f.historyOf(branch, f.root);
        expect(made.map(({ message }) => message)).toEqual([
          ...messages(commitsOf("of 1", first)),
          ...messages(commitsOf("of 2", second)),
        ]);
        expect(yield* f.changesOf(branch)).toHaveLength(1);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

for (const other of ["job", "message", "id", "process"] as const)
  it.effect.prop(
    `A5 a use that is not a saved request of its process publishes nothing and stops, and the real one still goes (${other})`,
    { first: chain, job: Arbitrary.schema(word) },
    ({ first, job }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller", {
          handed: ({ input }, call) =>
            Effect.gen(function* () {
              const { message } = input;
              if (message._tag !== "propose") return yield* Effect.die("a propose was sent");
              const { data } = message;
              const changed = {
                ...data,
                ...(other === "job" ? { job: data.job + "x" } : {}),
                ...(other === "message" ? { commits: [...(data.commits ?? []), f.root] } : {}),
              };
              const wrong = call({
                ...input,
                ...(other === "id" ? { id: Program.DeliveryId.make("none") } : {}),
                message: { _tag: "propose", data: changed },
              });
              const stranger = Process.Id.make(crypto.randomUUID());
              yield* other === "process"
                ? Effect.provideService(wrong, ProcessLedger.Recipient, stranger)
                : wrong;
              yield* Effect.sleep(Duration.times(poll, 8));
              expect(f.writes()).toBe(0);
              // The token is the same, so this one goes only when the work before it has stopped.
              yield* call(input);
            }),
        });
        yield* (yield* proposeOne(f, app, job, first)).pushed;
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

for (const when of [
  "the first look",
  "the answer, which is then sent",
  "the answer, which is cut off",
] as const)
  it.effect.prop(
    `A5 a sender who loses room use before ${when} gets no event, and the host is sent nothing more, a reopened app included`,
    { first: chain, job: Arbitrary.schema(word) },
    ({ first, job }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const branch = "fabrikalfa/" + job;
        const early = when === "the first look";
        const proposed = commitsOf("first", first);
        const sent = early ? 0 : proposed.length + 1;
        const stays = Effect.fnUntraced(function* (
          app: Effect.Success<ReturnType<typeof f.open>>,
          target: Parameters<typeof app.events>[0],
        ) {
          // It looks again and again, so what is asserted below is not only late.
          const before = app.looks();
          const events = yield* Effect.repeat(
            Effect.andThen(Effect.sleep("5 millis"), app.events(target, 0)),
            { until: (found) => found.length > 0 || app.looks() > before + 12 },
          );
          expect(events).toEqual([]);
          expect(f.writes()).toBe(sent);
          expect(yield* f.historyOf(branch, f.root)).toHaveLength(early ? 0 : proposed.length);
          expect(yield* f.changesOf(branch)).toHaveLength(early ? 0 : 1);
        });
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            const lost = yield* Deferred.make<void>();
            const loses = Effect.andThen(
              Deferred.succeed(reached, undefined),
              Deferred.await(lost),
            );
            const app = yield* f.open(
              "caller",
              early
                ? { handed: ({ input }, call) => Effect.andThen(loses, call(input)) }
                : {
                    answering: Effect.andThen(
                      loses,
                      when === "the answer, which is cut off" ? Effect.die("cut") : Effect.void,
                    ),
                  },
            );
            yield* app.team.add;
            const { to, target } = yield* app.start("one", branch, { room: "/public/team" });
            const by = { job, turn: "turn" };
            const data = {
              ...by,
              base: f.root,
              commits: yield* f.edits.accept(by, f.root, proposed),
            };
            const answer = yield* app.submit(to, "d1", { _tag: "propose", data });
            expect(answer._tag).toBe("accepted");
            yield* Deferred.await(reached);
            yield* app.team.close;
            yield* Deferred.succeed(lost, undefined);
            yield* stays(app, target);
            return target;
          }),
        );
        yield* stays(yield* f.open("caller"), target);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

type App = Effect.Success<ReturnType<Effect.Success<typeof scene>["open"]>>;
/** Waits until the installer has looked again and again, so what is asserted after it is not only late. */
const looked = Effect.fnUntraced(function* (app: App) {
  const before = app.looks();
  yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => app.looks() > before + 12 }).pipe(
    Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.die("no later look came") }),
  );
});

/** Where a publish is when its sender loses access: nothing sent, a commit on its way, the change open but its reply lost, or all of it done. */
for (const when of [
  "the first look",
  "a commit's reply",
  "the open's reply",
  "the answer",
] as const)
  it.effect.prop(
    `A6 a sender removed before ${when} is sent nothing, and the next job's request is published under its own asker alone`,
    {
      first: chain,
      second: chain,
      job: Arbitrary.schema(word),
      reopens: Arbitrary.schema(Schema.Boolean),
    },
    ({ first, second, job, reopens }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const branch = "fabrikalfa/" + job;
        const proposed = commitsOf("first", [["a"], ...first]);
        const all = proposed.length + 1;
        const sent = {
          "the first look": 0,
          "a commit's reply": 1,
          "the open's reply": all,
          "the answer": all,
        }[when];
        // The first job's runner stops here, so its request is left on the way.
        const process = yield* Effect.scoped(
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            const never = Effect.andThen(Deferred.succeed(reached, undefined), Effect.never);
            const app = yield* f.open(
              "alternate",
              when === "the answer" ? { answering: never } : {},
            );
            const process = yield* app.start("one", branch);
            if (when === "the first look") yield* f.hold("read");
            if (when === "a commit's reply") yield* f.hold("commit", 2);
            if (when === "the open's reply") f.fail("silent");
            const by = { job: job + 1, turn: "turn1" };
            const data = {
              ...by,
              base: f.root,
              commits: yield* f.edits.accept(by, f.root, proposed),
            };
            const answer = yield* app.submit(process.to, "d1", { _tag: "propose", data });
            expect(answer._tag).toBe("accepted");
            if (when === "the answer") yield* Deferred.await(reached);
            else if (when === "the open's reply") yield* f.met;
            else yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => f.held() > 0 });
            yield* app.revoke;
            return process;
          }),
        );
        yield* f.release;
        f.fail("none");
        expect(f.writes()).toBe(sent);
        const next = Effect.fnUntraced(function* (app: App) {
          const asker = { job: job + 2, turn: "turn2" };
          const commits = commitsOf("second", second);
          // While the host is read the writer is busy, and it may not know yet that a change is open. That ends by itself.
          for (let n = 1; ; n++) {
            const head = (yield* f.historyOf(branch, f.root)).at(-1)?.id ?? f.root;
            const [change] = yield* f.changesOf(branch);
            const ids = yield* f.edits.accept(asker, head, commits);
            const answer = yield* app.submit(
              process.to,
              "n" + n,
              change
                ? { _tag: "push", data: { ...asker, parent: head, commits: ids } }
                : { _tag: "propose", data: { ...asker, base: head, commits: ids } },
            );
            expect(answer._tag).toBe("accepted");
            const rows = yield* app.events(process.target, n);
            expect(rows).toHaveLength(n);
            const { event, identity } = rows[n - 1]!;
            expect(identity).toEqual({ _tag: "stamped", senders: [f.caller] });
            const own = { ...asker, request: "n" + n };
            if (event._tag === "event" && event.name === "pushed") {
              expect(event).toMatchObject({ data: { asker: own } });
              return n;
            }
            expect(event).toMatchObject({ data: own });
            expect(event).toMatchObject({
              name: "refused",
              data: { why: expect.stringMatching(/^(?:busy|none)$/u) },
            });
            if (n === 30) expect(event, "still refused").toMatchObject({ name: "pushed" });
            yield* Effect.sleep(poll);
          }
        });
        const count = yield* Effect.scoped(Effect.flatMap(f.open("caller"), next));
        const made = yield* f.historyOf(branch, f.root);
        expect(made.map(({ message }) => message)).toEqual([
          ...messages(proposed).slice(0, Math.min(sent, proposed.length)),
          ...messages(commitsOf("second", second)),
        ]);
        expect(yield* f.changesOf(branch)).toHaveLength(1);
        const writes = f.writes();
        if (!reopens) return;
        // A later runner takes up the first request once more. It is over, and its sender is still gone.
        const app = yield* f.open("caller");
        yield* looked(app);
        expect(yield* app.events(process.target, 0)).toHaveLength(count);
        expect(f.writes()).toBe(writes);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

for (const when of ["the first look", "the answer"] as const)
  it.effect.prop(
    `A6 a sender who lost room use before ${when} and gets it back is told once how its request ended, and nothing is published again`,
    { first: chain, job: Arbitrary.schema(word), reopens: Arbitrary.schema(Schema.Boolean) },
    ({ first, job, reopens }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const branch = "fabrikalfa/" + job;
        const early = when === "the first look";
        const proposed = commitsOf("first", first);
        const asker = { job, turn: "turn" };
        const sent = early ? 0 : proposed.length + 1;
        const reached = yield* Deferred.make<void>();
        const lost = yield* Deferred.make<void>();
        const loses = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(lost));
        const told = Effect.fnUntraced(function* (app: App, target: Parameters<App["events"]>[0]) {
          yield* app.team.reopen;
          const [change] = yield* f.changesOf(branch);
          const commit = (yield* f.historyOf(branch, f.root)).at(-1)?.id;
          const wanted = {
            event: early
              ? { name: "refused", data: { ...asker, request: "d1", why: "denied", head: null } }
              : {
                  name: "pushed",
                  data: {
                    asker: { ...asker, request: "d1" },
                    change: change!.number,
                    patchSet: 1,
                    commit,
                  },
                },
            identity: { _tag: "stamped", senders: [f.caller] },
          };
          expect(yield* app.events(target, 1)).toMatchObject([wanted]);
          yield* Effect.sleep(Duration.times(poll, 8));
          expect(yield* app.events(target, 1)).toHaveLength(1);
          expect(f.writes()).toBe(sent);
        });
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open(
              "caller",
              early
                ? { handed: ({ input }, call) => Effect.andThen(loses, call(input)) }
                : { answering: loses },
            );
            yield* app.team.add;
            const { to, target } = yield* app.start("one", branch, { room: "/public/team" });
            const ids = yield* f.edits.accept(asker, f.root, proposed);
            const data = { ...asker, base: f.root, commits: ids };
            const answer = yield* app.submit(to, "d1", { _tag: "propose", data });
            expect(answer._tag).toBe("accepted");
            yield* Deferred.await(reached);
            yield* app.team.close;
            yield* Deferred.succeed(lost, undefined);
            yield* looked(app);
            expect(yield* app.events(target, 0)).toEqual([]);
            if (!reopens) yield* told(app, target);
            return target;
          }),
        );
        if (reopens) yield* told(yield* f.open("caller"), target);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

it.effect.prop(
  "A6 a sender who loses room use, and gets it back after the next job's request was taken, is still told once how its own ended",
  {
    first: chain,
    second: chain,
    job: Arbitrary.schema(word),
    reopens: Arbitrary.schema(Schema.Boolean),
  },
  ({ first, second, job, reopens }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const branch = "fabrikalfa/" + job;
      const reached = yield* Deferred.make<void>();
      const lost = yield* Deferred.make<void>();
      const told = Effect.fnUntraced(function* (app: App, target: Parameters<App["events"]>[0]) {
        yield* app.team.reopen;
        const rows = yield* app.events(target, 2);
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(yield* app.events(target, 2)).toHaveLength(2);
        const [change] = yield* f.changesOf(branch);
        for (const [n, set] of [change!.sets[0]!, change!.sets.at(-1)!].entries())
          expect(rows.map(({ event }) => event)).toContainEqual({
            _tag: "event",
            name: "pushed",
            data: expect.objectContaining({
              asker: expect.objectContaining({ job: job + (n + 1), request: "d" + (n + 1) }),
              patchSet: set.number,
              commit: set.commit,
            }),
          });
      });
      const target = yield* Effect.scoped(
        Effect.gen(function* () {
          const loses = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(lost));
          const app = yield* f.open("caller", { answering: loses });
          yield* app.team.add;
          const { to, target } = yield* app.start("one", branch, { room: "/public/team" });
          const one = { job: job + 1, turn: "turn" };
          const proposed = yield* f.edits.accept(one, f.root, commitsOf("first", first));
          const propose = { _tag: "propose", data: { ...one, base: f.root, commits: proposed } };
          expect((yield* app.submit(to, "d1", propose))._tag).toBe("accepted");
          yield* Deferred.await(reached);
          // The first request is over and its sender has not been told. The next one is taken in, and sent.
          const parent = (yield* f.historyOf(branch, f.root)).at(-1)!.id;
          const two = { job: job + 2, turn: "turn" };
          const pushed = yield* f.edits.accept(two, parent, commitsOf("second", second));
          const push = { _tag: "push", data: { ...two, parent, commits: pushed } };
          expect((yield* app.submit(to, "d2", push))._tag).toBe("accepted");
          yield* Effect.repeat(
            Effect.andThen(Effect.sleep("5 millis"), app.outcomeOf(target, "d2")),
            {
              until: (answer) => answer !== null,
            },
          );
          yield* app.team.close;
          yield* Deferred.succeed(lost, undefined);
          yield* looked(app);
          expect(yield* app.events(target, 0)).toEqual([]);
          if (!reopens) yield* told(app, target);
          return target;
        }),
      );
      if (reopens) yield* told(yield* f.open("caller"), target);
      expect(f.writes()).toBe(first.length + 1 + second.length);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

/** Where the two publishes are when one process goes down and the other's sender loses room use. */
for (const when of ["the first look", "the answer"] as const)
  it.effect.prop(
    `A7 a held asker's request waits at ${when} and is answered once when its process is back, while the request of one without access ends`,
    { first: chain, job: Arbitrary.schema(word) },
    ({ first, job }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const early = when === "the first look";
        const proposed = commitsOf("first", first);
        const branches = ["held", "lost"].map((name) => `fabrikalfa/${name}-${job}`);
        const each = proposed.length + 1;
        const reached = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        let arrived = 0;
        const stops = Effect.suspend(() =>
          Effect.andThen(
            ++arrived === 2 ? Deferred.succeed(reached, undefined) : Effect.void,
            Deferred.await(gate),
          ),
        );
        const app = yield* f.open(
          "caller",
          early
            ? { handed: ({ input }, call) => Effect.andThen(stops, call(input)) }
            : { answering: stops },
        );
        yield* app.team.add;
        const held = yield* app.start("one", branches[0]!);
        const lost = yield* app.start("two", branches[1]!, { room: "/public/team" });
        const by = { job, turn: "turn" };
        const data = {
          ...by,
          base: f.root,
          commits: yield* f.edits.accept(by, f.root, proposed),
        };
        for (const [{ to }, id] of [
          [held, "d1"],
          [lost, "d2"],
        ] as const)
          expect((yield* app.submit(to, id, { _tag: "propose", data }))._tag).toBe("accepted");
        yield* Deferred.await(reached);
        yield* app.fall(held.target);
        yield* app.team.close;
        yield* Deferred.succeed(gate, undefined);
        yield* looked(app);
        const denied = { _tag: "refused", why: "denied", head: null };
        const pushed = { _tag: "pushed", patchSet: 1 };
        expect(f.writes()).toBe(early ? 0 : 2 * each);
        const waits = yield* app.outcomeOf(held.target, "d1");
        const ended = yield* app.outcomeOf(lost.target, "d2");
        if (early) expect(waits).toBe(null);
        else expect(waits).toMatchObject(pushed);
        expect(ended).toMatchObject(early ? denied : pushed);
        expect(yield* app.answersTo(held.target)).toEqual([]);
        expect(yield* app.answersTo(lost.target)).toEqual([]);
        yield* app.rise(held.target);
        yield* Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), app.answersTo(held.target)), {
          until: (found) => found.length > 0,
        }).pipe(
          Effect.timeoutOrElse({
            duration: "5 seconds",
            orElse: () => Effect.die("the held one never got its answer"),
          }),
        );
        yield* looked(app);
        expect(yield* app.answersTo(held.target)).toMatchObject([
          { request: "d1", answer: pushed },
        ]);
        expect(yield* app.answersTo(lost.target)).toEqual([]);
        expect(f.writes()).toBe(early ? each : 2 * each);
        // An answer that is sent may still not be taken in, so how it ended stays known until the next request.
        expect(yield* app.outcomeOf(held.target, "d1"), "sent").toMatchObject(pushed);
        expect(yield* app.outcomeOf(lost.target, "d2"), "not told").toEqual(ended);
        // Closed for good, it is never told, so nothing is kept for it either.
        yield* app.close(lost.target);
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(yield* app.outcomeOf(lost.target, "d2"), "gone").toBe(null);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

// Plants: read held as gone, and the first one's work ends while it is down; look again each poll while it is held.
it.effect.prop(
  "A8 while one process is down another's request is published and answered, the first is looked at no more as time goes by, and is answered once when it is back, though its request is sent again around the restart",
  {
    first: chain,
    job: Arbitrary.schema(word),
    again: Arbitrary.schema(Schema.Literals(["while down", "once back", "both"])),
  },
  ({ first, job, again }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const proposed = commitsOf("first", first);
      const each = proposed.length + 1;
      const down = yield* Deferred.make<void>();
      const reached = yield* Deferred.make<void>();
      const resends: Effect.Effect<void>[] = [];
      const app = yield* f.open("caller", {
        handed: ({ input, recipient }, call) =>
          Effect.suspend(() => {
            if (resends.length > 0) return call(input);
            resends.push(
              call(input).pipe(Effect.provideService(ProcessLedger.Recipient, recipient)),
            );
            return Effect.andThen(
              Deferred.succeed(reached, undefined),
              Effect.andThen(Deferred.await(down), call(input)),
            );
          }),
      });
      const held = yield* app.start("one", `fabrikalfa/held-${job}`);
      const other = yield* app.start("two", `fabrikalfa/other-${job}`);
      const by = { job, turn: "turn" };
      const data = {
        ...by,
        base: f.root,
        commits: yield* f.edits.accept(by, f.root, proposed),
      };
      const ask = Effect.fnUntraced(function* ({ to }: typeof held, id: string) {
        expect((yield* app.submit(to, id, { _tag: "propose", data }))._tag).toBe("accepted");
      });
      const told = (target: typeof held.target) =>
        Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), app.answersTo(target)), {
          until: (found) => found.length > 0,
        }).pipe(Effect.timeoutOption("5 seconds"), Effect.andThen(app.answersTo(target)));
      const pushed = { _tag: "pushed", patchSet: 1 };
      yield* ask(held, "d1");
      yield* Deferred.await(reached);
      yield* app.fall(held.target);
      yield* Deferred.succeed(down, undefined);
      yield* ask(other, "d2");
      expect(yield* told(other.target)).toMatchObject([{ request: "d2", answer: pushed }]);
      // Its change is watched for as long as it runs, and this law counts the looks for the first one.
      yield* app.close(other.target);
      if (again !== "once back") yield* resends[0]!;
      yield* Effect.sleep(Duration.times(poll, 8));
      const looks = app.looks();
      yield* Effect.sleep(Duration.times(poll, 16));
      expect(app.looks(), "a longer hold costs no more looks").toBe(looks);
      expect(yield* app.answersTo(held.target)).toEqual([]);
      expect(f.writes(), "the other one's request alone").toBe(each);
      yield* app.rise(held.target);
      if (again !== "while down") yield* resends[0]!;
      const once = [{ request: "d1", answer: pushed }];
      expect(yield* told(held.target)).toMatchObject(once);
      yield* Effect.sleep(Duration.times(poll, 8));
      expect(yield* app.answersTo(held.target)).toMatchObject(once);
      expect(f.writes()).toBe(2 * each);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

for (const why of ["closed", "never started", "name", "version"] as const)
  it.effect.prop(
    `A5 the work for a process that ended, or runs another program or version, stops (${why})`,
    { first: chain, job: Arbitrary.schema(word) },
    ({ first, job }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const rests = Effect.fnUntraced(function* (looks: () => number) {
          yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => looks() > 0 });
          yield* Effect.sleep(Duration.times(poll, 8));
          const before = looks();
          yield* Effect.sleep(Duration.times(poll, 8));
          expect(looks()).toBe(before);
        });
        f.fail("read");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            const { target } = yield* proposeOne(f, app, job, first);
            yield* f.met;
            if (why === "name" || why === "version") return;
            if (why === "never started") app.starting();
            yield* app.close(target);
            // A process that ends before its life was saved gives its name up, and that is all that is left of it.
            if (why === "never started") yield* app.close(target, "released");
            yield* rests(app.looks);
          }),
        );
        // The process wakes under a new runner, and hands its unanswered use to an installer that holds something else.
        if (why === "name" || why === "version")
          yield* rests((yield* f.open("caller", { as: why })).looks);
        expect(f.writes()).toBe(0);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

for (const [at, how] of [
  ["every", "fails"],
  ["every", "dies"],
  ["second", "fails"],
  ["second", "dies"],
] as const)
  it.effect.prop(
    `A5 a publish goes on once the Ledger can be read again (${at} read ${how})`,
    { first: chain, job: Arbitrary.schema(word) },
    ({ first, job }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        app.upset({ at, how });
        const { target, pushed } = yield* proposeOne(f, app, job, first);
        yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => app.looks() > 4 }).pipe(
          Effect.timeoutOrElse({
            duration: "5 seconds",
            orElse: () => Effect.die("no later look came"),
          }),
        );
        expect(f.writes()).toBe(0);
        expect(yield* app.events(target, 0)).toEqual([]);
        app.upset(undefined);
        yield* pushed;
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    depth,
  );

// A step run again at boot can hand its use over before the new life is saved as started.
it.effect.prop(
  "A5 a process that is still starting has not ended, so its publish waits and goes once when its start is saved",
  { first: chain, job: Arbitrary.schema(word) },
  ({ first, job }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const app = yield* f.open("caller");
      app.starting();
      const { target, pushed } = yield* proposeOne(f, app, job, first);
      yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => app.looks() > 0 }).pipe(
        Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.die("no look came") }),
      );
      yield* Effect.sleep(Duration.times(poll, 8));
      // It waits for the process's own facts, so time alone brings no further look.
      const looks = app.looks();
      yield* Effect.sleep(Duration.times(poll, 8));
      expect(app.looks()).toBe(looks);
      expect(f.writes()).toBe(0);
      expect(yield* app.events(target, 0)).toEqual([]);
      app.starting(false);
      yield* pushed;
      yield* Effect.sleep(Duration.times(poll, 8));
      expect(yield* app.events(target, 1)).toHaveLength(1);
      expect(f.writes()).toBe(first.length + 1);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

it.effect.prop(
  "A5 the installer refuses a pack whose program is not the reviewed one",
  { part: Arbitrary.schema(Schema.Literals(["declaration", "implementation"])) },
  ({ part }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const other = swapped(yield* pack, { [part]: { ...changerequest[part] } });
      const answer = yield* Effect.flip(f.select(other));
      expect(answer).toMatchObject({ _tag: "PackRefused", reason: "mismatch" });
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  depth,
);

for (const bad of ["unknown base", "branch", "target", "repository"] as const)
  it.effect.prop(
    `A1 a request the host cannot hold is refused once under its asker, not left waiting, and writes nothing (${bad})`,
    {
      first: chain,
      job: Arbitrary.schema(word),
    },
    ({ first, job }) =>
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        const { to, target } = yield* app.start(
          "one",
          bad === "branch" ? "a..b" : "fabrikalfa/" + job,
          {
            ...(bad === "target" ? { target: "a..b" } : {}),
            ...(bad === "repository" ? { path: "local/other" } : {}),
          },
        );
        const asker = { job, turn: "turn" };
        const data = {
          ...asker,
          base: bad === "unknown base" ? "d".repeat(40) : f.root,
          title: "title",
          description: "",
          commits: yield* f.edits.accept(asker, f.root, commitsOf("first", first)),
        };
        expect((yield* app.submit(to, "d1", { _tag: "propose", data }))._tag).toBe("accepted");
        // The edit was not made on the unknown base, and that is all the host has to know.
        const why = {
          "unknown base": "stale",
          repository: "denied",
          branch: "host",
          target: "host",
        }[bad];
        expect(yield* app.events(target, 1)).toEqual([
          {
            event: {
              _tag: "event",
              name: "refused",
              data: { ...asker, request: "d1", why, head: null },
            },
            identity: { _tag: "stamped", senders: [f.caller] },
          },
        ]);
        expect(f.writes()).toBe(0);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    { arbitrary: { ...depth.arbitrary, runs: runsFor({ fast: 3, full: 6 }) } },
  );

it.effect.prop(
  "A1 a request the program cannot hold is refused when it is sent, and then no event leaves and nothing is written (base)",
  { first: chain, job: Arbitrary.schema(word) },
  ({ first, job }) =>
    Effect.gen(function* () {
      const f = yield* scene;
      const app = yield* f.open("caller");
      const { to, target } = yield* app.start("one", "fabrikalfa/" + job);
      const asker = { job, turn: "turn" };
      const commits = yield* f.edits.accept(asker, f.root, commitsOf("first", first));
      const data = { ...asker, title: "title", description: "", commits };
      const sent = yield* app.submit(to, "d1", { _tag: "propose", data: { ...data, base: job } });
      expect(sent).toEqual({ _tag: "refused", reason: "invalid" });
      yield* Effect.sleep(Duration.times(poll, 8));
      expect(yield* app.events(target, 0)).toEqual([]);
      expect(f.writes()).toBe(0);
      // The process is as it was: the same request on a real base is published, and that is the only thing it ever tells.
      const good = { _tag: "propose", data: { ...data, base: f.root } };
      expect((yield* app.submit(to, "d2", good))._tag).toBe("accepted");
      expect((yield* app.events(target, 1)).map(({ event }) => event)).toMatchObject([
        { name: "pushed", data: { asker: { ...asker, request: "d2" } } },
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
  { arbitrary: { ...depth.arbitrary, runs: runsFor({ fast: 3, full: 6 }) } },
);

/** A bare Git repository with one commit on main, and the project's own processes on it. */
const processes = Effect.gen(function* () {
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const git = (...args: string[]) =>
    execFileSync("git", ["--git-dir", root + "/repo.git", ...args], {
      encoding: "utf8",
      input: "",
    }).trim();
  git("init", "--quiet", "--bare");
  const identity = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];
  const tree = git("hash-object", "-w", "-t", "tree", "--stdin");
  const base = git(...identity, "commit-tree", tree, "-m", "seed");
  git("update-ref", "refs/heads/main", base);
  // Node's own handle signals this one child and nothing else: no pid read back, and no process group.
  const start = (mode: string) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const child = spawn(
          process.execPath,
          [import.meta.dirname + "/Changes.process.test-support.ts", mode, root, base],
          { stdio: ["ignore", "inherit", "inherit"] },
        );
        const ended = new Promise<string>((resolve) => {
          child.once("exit", (code, signal) => resolve(signal ?? String(code)));
        });
        const running = () => child.exitCode === null && child.signalCode === null;
        return { child, ended, running };
      }),
      ({ child, ended, running }) =>
        Effect.promise(async () => {
          if (running()) child.kill("SIGKILL");
          await ended;
        }),
    );
  /** Runs one until it did its part, then kills it. */
  const killed = Effect.fnUntraced(function* (mode: string) {
    const { child, ended, running } = yield* start(mode);
    yield* Effect.promise(async () => {
      while (![`landed-${mode}`, "target"].every((key) => existsSync(root + "/" + key))) {
        if (!running()) throw new Error(mode + " ended by itself");
        await setTimeout(10);
      }
    });
    expect(child.kill("SIGKILL")).toBe(true);
    expect(yield* Effect.promise(() => ended)).toBe("SIGKILL");
  });
  return { root, git, base, start, killed };
});

it.live(
  "A3 scenario: killed after the branch, after a later commit and after the open, a publish still makes one change with one patch set",
  () =>
    Effect.gen(function* () {
      const { root, git, base, start, killed } = yield* processes;
      for (const mode of Object.keys(kills)) yield* killed(mode);
      const last = yield* start("finish");
      expect(yield* Effect.promise(() => last.ended)).toBe("0");

      // Every host write was sent once, in order, though three of its replies were lost.
      expect(
        readFileSync(root + "/sends", "utf8")
          .trim()
          .split("\n"),
      ).toEqual(["commit 1", "commit 2", "commit 3", "open 1"]);
      const log = git("log", "--reverse", "--format=%s", `${base}..refs/heads/${branch}`);
      expect(log.split("\n")).toEqual(messages(commits).map((message) => message.split("\n")[0]));
      const commit = git("rev-parse", "refs/heads/" + branch);
      expect(git("for-each-ref", "--format=%(refname) %(objectname)", "refs/changes")).toBe(
        "refs/changes/1/1 " + commit,
      );
      expect(Schema.decodeUnknownSync(Seen)(readFileSync(root + "/seen", "utf8"))).toEqual({
        changes: [{ number: 1, title: "Tea", description: "", sets: [{ number: 1, commit }] }],
        events: [
          {
            _tag: "event",
            name: "pushed",
            data: {
              repository,
              change: 1,
              patchSet: 1,
              commit,
              asker: { ...asker, request: "d1" },
              account,
            },
          },
        ],
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// O8. https://github.com/kamp-us/tea-fabrika/issues/3838. Plants: start each watch from the newest set and not from the last one told; start a
// watch only from a publish.
it.live(
  "O8 scenario: a plain `git push` while the project is down is told once after it starts, and still once when it is killed right after that",
  () =>
    Effect.gen(function* () {
      const { root, git, start, killed } = yield* processes;
      yield* killed("opened");
      const ours = git("rev-parse", "refs/heads/" + branch);
      const run = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", input: "" });
      run("clone", "--quiet", "--branch", branch, root + "/repo.git", root + "/work");
      const work = (...args: string[]) => run("-C", root + "/work", ...args).trim();
      const identity = ["-c", "user.name=PRIVATE", "-c", "user.email=person@example.invalid"];
      work(...identity, "commit", "--quiet", "--allow-empty", "-m", "by hand");
      work("push", "--quiet", "origin", branch);
      const theirs = work("rev-parse", "HEAD");
      expect(git("rev-parse", "refs/heads/" + branch)).toBe(theirs);
      yield* killed("told");
      const last = yield* start("after");
      expect(yield* Effect.promise(() => last.ended)).toBe("0");
      const { events } = Schema.decodeUnknownSync(Seen)(readFileSync(root + "/seen", "utf8"));
      const pushed = { repository, change: 1 };
      expect(events).toEqual(
        [
          { ...pushed, patchSet: 1, commit: ours, asker: { ...asker, request: "d1" }, account },
          { ...pushed, patchSet: 2, commit: theirs, asker: null, account: null },
        ].map((data) => ({ _tag: "event", name: "pushed", data })),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plants: take the hosts when a runner opens; return them with the ports.
it.live(
  "A7 scenario: the installer takes its hosts when it is installed, so the services of the runner name none of them",
  () =>
    Effect.gen(function* () {
      const probed = probe([
        { service: changerequest.Publish, contract: changerequest.publish },
        { service: changerequest.Outcome, contract: changerequest.outcome },
        { service: changerequest.Outside, contract: changerequest.outside },
      ]);
      const f = yield* sceneOf(packWith([probed.file]));
      const app = yield* f.open("caller", { beside: yield* f.beside("probe") });
      yield* app.startOther("probe as p", "/public", "probe");
      const [keys] = yield* probed.found(1);
      expect(app.ports).toEqual([
        changerequest.Publish.key,
        changerequest.Outcome.key,
        changerequest.Outside.key,
      ]);
      expect(keys).toContain(changerequest.Publish.key);
      expect(keys).not.toContain(BranchHosts.key);
      expect(keys).not.toContain(ChangeHosts.key);
      expect(keys).not.toContain(AcceptedEdits.key);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
