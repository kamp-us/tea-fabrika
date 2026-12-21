import { expect, it } from "@effect/vitest";
import { HostCommit } from "@kalfa/codehost";
import * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
import { BadEntry, EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, HashMap, Option, Result } from "effect";

import {
  branch,
  cases,
  configuration,
  decisions,
  lab,
  repo,
  subject,
} from "./BranchWrites.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { wrap } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const published = ["read", "acquire", "write"];
const denied = { _tag: "BranchRefused", reason: "denied" };

it.effect.prop(
  "B1 the reviewed repository pattern alone selects branches",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { prefix, other, nested, target, repository } = f;
      for (const [pattern, name, allow] of [
        [prefix + "/**", target, true],
        [other + "/**", target, false],
        [other + "/**", other + "/" + nested, true],
        [prefix + "/**", prefix, false],
        [prefix + "/**", prefix + "x/" + nested, false],
        [prefix + "/**", "a" + draw.left + "/" + nested, false],
        [target, target, true],
        [target, target + "x", false],
        [prefix + "/*", target, false],
        [prefix + "/b*", prefix + "/b" + draw.right, true],
        [prefix + "/**/end", prefix + "/end", true],
        [prefix + "/**/end", target + "/end", true],
        ["*/**", prefix, false],
        [undefined, target, false],
      ] as const) {
        const relationships = yield* configuration(repository, pattern);
        const on = new HostCommit.NewBranch({ branch: branch(name), parent: f.base });
        const result = yield* Effect.result(
          f.run({ ...f.ask, on }, { ...f.binding(), branch: on.branch, relationships }),
        );
        expect(f.calls.splice(0), name).toEqual(allow ? published : []);
        expect(Result.isSuccess(result)).toBe(allow);
        yield* f.point();
      }
      for (const invalid of [
        "",
        "/**/*.x",
        "**/",
        "a//b",
        "a/./b",
        "a/../b",
        "x**",
        "**x",
        "x?",
        "[ab]",
        "{x,y}",
        "!a",
        "#x",
        "a:b",
        "a b",
        "a\\b",
        "-x",
        "a.lock",
        "HEAD",
      ])
        yield* Effect.flip(configuration(repository, invalid));
      for (const configured of [
        repo(repository + "x"),
        repo(repository.toUpperCase()),
        repo("org/" + draw.id),
      ])
        yield* Effect.flip(configuration(repository, "**", subject, {}, configured));
      for (const who of [
        "program:",
        "program:a:b",
        "program:a b",
        "program:a#b",
        "human:" + draw.left,
      ])
        yield* Effect.flip(configuration(repository, "**", who));
      yield* Effect.flip(configuration(repository, "**", subject, { EXAMPLE_RELATIONSHIPS: "[]" }));
    }),
  depth,
);

it.effect.prop(
  "B2 every input sender must still have room use",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const block = Effect.fnUntraced(function* (reason: "membership" | "use") {
        for (const senders of [f.senders, [f.guest, f.host] as const]) {
          const b = { ...f.binding(), senders };
          const failure = yield* Effect.flip(f.run(f.ask, b));
          expect(failure).toMatchObject(denied);
          expect(failure).not.toHaveProperty("failed");
          expect((yield* f.rows).at(-1)?.body).toMatchObject({
            attempt: b.attempt,
            sender: "denied",
            failed: { _tag: "human", id: f.member },
            reason,
            push: "skipped",
          });
        }
      });
      yield* f.grant(f.room, "user", f.them, "Delete");
      yield* block("use");
      yield* f.grant(f.room, "user");
      const broken = wrap(f.runner, (tx) => ({
        ...tx,
        read: (stream, after) =>
          stream === "os/tree" ? { entries: [], next: Option.none() } : tx.read(stream, after),
      }));
      expect(yield* Effect.flip(f.run(f.ask, f.binding(), broken))).toMatchObject({
        reason: "unavailable",
      });
      yield* f.revoke;
      yield* block("membership");
      expect(f.calls).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "B3 only the bound live change request program may write and never to main",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { entry, repository, current, target, ask } = f;
      const broad = yield* configuration(repository, "**");
      for (const [path, name] of [
        ["/work", "push"],
        ["/other", "changerequest"],
      ] as const) {
        const sibling = yield* f.resolve(path, name);
        const worker = yield* f.start(Process.Name.make(name), sibling);
        const relationships = yield* configuration(
          repository,
          "**",
          "program:fabrika" + path + "/" + name,
        );
        for (const selected of [entry, sibling]) {
          expect(
            yield* Effect.flip(
              f.run(ask, {
                ...f.binding(),
                name: worker.name,
                id: worker.id,
                entry: selected,
                relationships: [...broad, ...relationships],
              }),
            ),
          ).toMatchObject(denied);
        }
      }
      const main = branch("main");
      const on = new HostCommit.NewBranch({ branch: main, parent: f.base });
      expect(
        yield* Effect.flip(
          f.run({ ...ask, on }, { ...f.binding(), branch: main, relationships: broad }),
        ),
      ).toMatchObject(denied);
      for (const foreign of [repository + "x", repository + "/more", repository.toUpperCase()]) {
        expect(yield* Effect.flip(f.run({ ...ask, repository: repo(foreign) }))).toMatchObject(
          denied,
        );
      }
      for (const overrides of [
        { room: "public" },
        { computer: Process.Place.make("other") },
        { entry: { ...entry, version: version(draw.id + 1) } },
        { branch: branch(target + "x") },
        { relationships: [] },
        { relationships: yield* configuration(repository, "**", "program:fabrika/work/push") },
      ]) {
        expect(yield* Effect.flip(f.run(ask, { ...f.binding(), ...overrides }))).toMatchObject(
          denied,
        );
      }
      yield* current.stop;
      yield* Effect.flip(f.run());
      yield* current.release;
      const next = yield* f.start(current.name);
      yield* Effect.flip(f.run());
      expect(f.calls).toEqual([]);
      for (const row of yield* f.rows)
        expect(row.body).toMatchObject({ sender: "allowed", push: "denied" });
      for (const process of [next, yield* f.start(Process.Name.make("new" + draw.id))]) {
        yield* f.run(ask, { ...f.binding(), name: process.name, id: process.id });
        yield* f.point();
      }
    }),
  depth,
);

it.effect.prop(
  "B4 only the runner saves a decision and each attempt opens at most once",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { project, room, computer, repository, entry, current } = f;
      const b = f.binding();
      const row = b.relationships[0]!;
      yield* Effect.flip(f.fact(row.object, row.relation, row.subject));
      const failure = wrap(f.runner, (tx) => ({
        ...tx,
        append: () => Result.fail(new BadEntry({ part: "body" })),
      }));
      expect(yield* Effect.flip(f.run(f.ask, b, failure))).toMatchObject({ reason: "unavailable" });
      expect(f.calls).toEqual([]);
      yield* f.run(f.ask, b);
      const saved = (yield* f.rows)[0]!;
      expect(saved.body).toEqual({
        project,
        room,
        computer,
        senders: [
          { _tag: "human", id: f.owner },
          { _tag: "human", id: f.member },
        ],
        name: current.name,
        id: current.id,
        program: entry.name,
        version: entry.version,
        request: b.request,
        attempt: b.attempt,
        repository,
        branch: f.target,
        operation: "NewBranch",
        parent: f.base,
        at: expect.any(Number),
        sender: "allowed",
        push: "allowed",
        relationship: row,
      });
      expect(
        yield* Effect.flip(
          f.client.append(decisions, EntryId.make("other"), { type: saved.type, body: saved.body }),
        ),
      ).toMatchObject({ _tag: "AdmissionRefused" });
      expect(yield* Effect.flip(f.run(f.ask, b))).toMatchObject({ reason: "duplicate" });
      expect(yield* f.rows).toHaveLength(1);
      expect(f.calls).toEqual(published);
    }),
  depth,
);

it.effect.prop(
  "B5 exact head conflicts and unreadable refs stop before acquisition",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const ref = Ref.toRef(f.target);
      for (const [op, at] of [
        [HostCommit.NewBranch, f.base],
        [HostCommit.NewBranch, f.winner],
        [HostCommit.OnBranch, f.winner],
        [HostCommit.OnBranch, undefined],
      ] as const) {
        yield* f.point(at);
        const on = new op({ branch: f.target, parent: f.base });
        expect(yield* Effect.flip(f.run({ ...f.ask, on }))).toMatchObject({
          _tag: "RefMoved",
          ref,
          at: Option.fromUndefinedOr(at),
        });
        expect(f.calls.splice(0)).toEqual(["read"]);
      }
      f.hooks.failRead = true;
      expect(yield* Effect.flip(f.run())).toMatchObject({ _tag: "HostUnreadable" });
      expect(f.calls).toEqual(["read"]);
    }),
  depth,
);

it.effect.prop(
  "B6 creation and extension forward one owned commit and no extra fields",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ask, target, repository } = f;
      for (const extra of [
        { force: true },
        { on: { ...ask.on, force: true } },
        { program: subject },
        { sender: f.member },
        { grant: true },
        { repositoryPath: repository },
        { on: { ...ask.on, branch: ".." } },
      ])
        expect(yield* Effect.flip(f.run({ ...ask, ...extra }))).toMatchObject({
          reason: "invalid",
        });
      expect(f.calls).toEqual([]);
      let parent = f.base;
      for (const operation of [HostCommit.NewBranch, HostCommit.OnBranch]) {
        const on = new operation({ branch: target, parent });
        const content = Uint8Array.from([...draw.bytes, f.writes.length]);
        const expected = content.slice();
        const shared = new Uint8Array(new SharedArrayBuffer(content.length));
        shared.set(content);
        const second = Path.make(f.path + "-shared");
        const input = {
          ...ask,
          on,
          changes: new Map<Path, Uint8Array>([
            [f.path, content],
            [second, shared],
          ]),
        };
        const log = wrap(f.runner, (tx) => {
          input.on = new HostCommit.NewBranch({ branch: branch("main"), parent: f.winner });
          input.message = "changed";
          input.changes.clear();
          content.fill(255);
          shared.fill(255);
          return tx;
        });
        const pending = f.run(input, f.binding(), log);
        content.fill(254);
        shared.fill(254);
        const made = yield* pending;
        expect(f.calls.splice(0)).toEqual(published);
        const store = yield* f.store;
        expect(HashMap.getUnsafe(store.branches, target)).toBe(made);
        const commit = HashMap.getUnsafe(store.commits, made);
        expect(commit.parents).toEqual([parent]);
        expect(commit.message).toBe(ask.message);
        expect(commit.files.get(f.path)?.bytes).toEqual(expected);
        expect(commit.files.get(second)?.bytes).toEqual(expected);
        expect(f.writes.at(-1)?.attributes).toMatchObject({
          "kalfa.codehost.repository": repository,
          "vcs.ref.head.name": target,
          "vcs.ref.base.revision": parent,
          "kalfa.codehost.branch.new": operation === HostCommit.NewBranch,
        });
        parent = made;
      }
    }),
  depth,
);

it.effect.prop(
  "B7 a late move or lost reply reaches the caller once",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      for (const op of [HostCommit.NewBranch, HostCommit.OnBranch]) {
        yield* f.point(op === HostCommit.NewBranch ? undefined : f.base);
        const on = new op({ branch: f.target, parent: f.base });
        f.hooks.beforeWrite = f.point(f.winner);
        expect(yield* Effect.flip(f.run({ ...f.ask, on }))).toMatchObject({
          _tag: "RefMoved",
          ref: Ref.toRef(f.target),
          at: Option.some(f.winner),
        });
        expect(f.calls.splice(0)).toEqual(published);
        expect(HashMap.getUnsafe((yield* f.store).branches, f.target)).toBe(f.winner);
      }
      yield* f.point();
      f.hooks.beforeWrite = Effect.void;
      yield* f.uncertain;
      expect(yield* Effect.flip(f.run())).toMatchObject({ _tag: "WriteMayHaveApplied" });
      expect(f.calls).toEqual(published);
      expect(HashMap.has((yield* f.store).branches, f.target)).toBe(true);
    }),
  depth,
);
