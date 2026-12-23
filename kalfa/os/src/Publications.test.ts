import { expect, it } from "@effect/vitest";
import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { ProjectId } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Exit, Option, Result } from "effect";

import { configuration } from "./BranchWrites.test-support.ts";
import { Publications } from "./index.ts";
import {
  attempts,
  depth,
  draws,
  type NewCommit,
  outcomes,
  pending,
  remove,
  world,
  write,
} from "./Publications.test-support.ts";

const refused = (why: string, head: CommitId | null = null) => ({ _tag: "refused", why, head });
/** Every combination of the choices. */
const cross = <const A extends Record<string, readonly unknown[]>>(choices: A) =>
  Object.entries(choices).reduce<Record<string, unknown>[]>(
    (rows, [key, values]) =>
      rows.flatMap((row) => values.map((value) => ({ ...row, [key]: value }))),
    [{}],
  ) as { readonly [K in keyof A]: A[K][number] }[];
const duplicate = { _tag: "BranchRefused", reason: "duplicate" };

it.effect.prop(
  "P1 one live process owns a branch, and a process that may not push it never claims it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const claims = Effect.map(w.rowsOf(outcomes), (rows) =>
        rows.filter((row) => row.type === "claimed"),
      );
      for (const landed of [false, true]) {
        const owner = yield* w.site();
        const first = w.bindingOf(owner, w.request());
        const asked = yield* w.propose(w.chain().commits);
        // A claim stands from the first saved request, even when its writer died before any write.
        w.meet(
          landed
            ? {}
            : { before: (name) => (name === "acquire" ? Effect.die("killed") : Effect.void) },
        );
        yield* Effect.exit(w.publish(first, asked));
        const moves = w.movesOf(owner.branch);
        expect(moves.length > 0).toBe(landed);
        const head = moves.at(-1);
        const other = yield* w.site();
        yield* owner.process.stop;
        yield* owner.process.release;
        const next = yield* w.start(owner.name);
        for (const thief of [other, next]) {
          const b = w.bindingOf({ ...thief, branch: owner.branch }, w.request());
          const count = yield* claims;
          const change = (yield* w.changesOf(owner.branch))[0]?.id.number ?? 1;
          w.meet({});
          expect(yield* w.publish(b, yield* w.propose(w.chain().commits))).toEqual(
            refused("denied"),
          );
          expect(
            yield* w.publish(
              w.bindingOf({ ...thief, branch: owner.branch }, w.request()),
              yield* w.push(w.chain().commits, change, head ?? w.root),
            ),
          ).toEqual(refused("denied", head ?? w.root));
          expect(w.sends()).toBe(0);
          expect(w.movesOf(owner.branch)).toEqual(moves);
          expect(yield* claims).toEqual(count);
        }
      }
      // The branch is free when the second process asks, and claimed while its trees are made.
      for (const dies of [false, true]) {
        const owner = yield* w.site();
        const chain = w.chain();
        const first = w.bindingOf(owner, w.request());
        const asked = yield* w.propose(chain.commits);
        const claim = Effect.exit(w.publish(first, asked)).pipe(Effect.asVoid);
        w.meet({
          before: (name, nth) =>
            name === "edit" && nth === 1
              ? claim
              : dies && name === "acquire"
                ? Effect.die("killed")
                : Effect.void,
        });
        const thief = w.bindingOf({ ...(yield* w.site()), branch: owner.branch }, w.request());
        expect(yield* w.publish(thief, yield* w.propose(w.chain().commits))).toEqual(
          refused("denied"),
        );
        expect(w.movesOf(owner.branch)).toHaveLength(dies ? 0 : chain.commits.length);
        expect(yield* w.settle(first, asked)).toMatchObject({ _tag: "pushed" });
        yield* w.holds(owner.branch, chain);
      }
      const sibling = yield* w.resolve("/other", "changerequest");
      const elsewhere = yield* configuration(w.repository, w.prefix + "x/**");
      for (const wrong of [{ entry: sibling }, { relationships: elsewhere }, { room: "public" }]) {
        const owner = yield* w.site();
        w.meet({});
        const b = { ...w.bindingOf(yield* w.site(), w.request()), branch: owner.branch, ...wrong };
        expect(yield* w.publish(b, yield* w.propose(w.chain().commits))).toEqual(refused("denied"));
        expect(w.sends()).toBe(0);
        const chain = w.chain();
        expect(
          yield* w.publish(w.bindingOf(owner, w.request()), yield* w.propose(chain.commits)),
        ).toMatchObject({ _tag: "pushed" });
        yield* w.holds(owner.branch, chain);
      }
    }),
  depth,
);

// https://github.com/kamp-us/tea-fabrika/issues/4307. Plants: compare files, not ids; skip the claim check; skip the change check, and a change
// that shows all we ask is taken for ours; drop the check of the target; answer a branch that is not there as moved;
// drop the look at the target; name the base as this writer's commit before the claim is saved.
// Named commits land before the open, which then finds that the target is not there. P13 of the recovery laws holds that, so it is not a case here.
for (const { named, target } of [
  { named: false, target: "main" },
  { named: false, target: "itself" },
  { named: false, target: "not there" },
  { named: true, target: "main" },
  { named: true, target: "itself" },
] as const)
  it.effect.prop(
    `P1 takeover, asked with ${named ? "commits" : "no commits"}, target ${target}: a propose with no commits takes a branch over only when nobody claimed it, it stands at the exact base, no change is on it and its target is there; any other place is refused by the first reason that holds, and nothing is claimed`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const branchAt = ["nowhere", "base", "the same files", "another commit"] as const;
        const claimants = ["nobody", "this process", "another process"] as const;
        const changes = ["none", "open", "merged", "closed"] as const;
        const places = cross({
          at: branchAt,
          claimant: claimants,
          change: changes,
          outside: [false, true],
        });
        const worlds = 8;
        for (let part = 0; part < worlds; part++) {
          // Each publish reads every row of its project, so a few places share one world.
          const w = yield* world(draw);
          const elsewhere = yield* configuration(w.repository, w.prefix + "x/**");
          const edit = write("made", "by hand");
          const base = yield* w.foreign([w.root], edit, "by hand");
          const heads = {
            nowhere: undefined,
            base,
            "the same files": yield* w.foreign([w.root], edit, "the same files"),
            "another commit": yield* w.foreign([base], write("made", "more"), "more"),
          };
          for (const [n, place] of places.entries()) {
            if (n % worlds !== part) continue;
            const { at, claimant, change, outside } = place;
            const label = JSON.stringify({ ...place, named, target });
            const mine = yield* w.site();
            const other = yield* w.site();
            if (claimant !== "nobody") {
              const holder = claimant === "this process" ? mine : { ...other, branch: mine.branch };
              // A claim stands from the first saved request, though its writer died before any write.
              w.meet({
                before: (name) => (name === "acquire" ? Effect.die("killed") : Effect.void),
              });
              const first = yield* w.propose(w.chain().commits);
              yield* Effect.exit(w.publish(w.bindingOf(holder, w.request()), first));
            }
            yield* w.point(mine.branch, base);
            if (change !== "none") yield* w.openBy(mine.branch, {});
            const found = heads[at];
            yield* w.point(mine.branch, found);
            const chain = w.chain(
              new Map([...w.seed, ["made", { mode: "100644", text: "by hand" }]]),
            );
            const { title, ...untitled } = yield* w.propose(named ? chain.commits : [], base);
            const titled = (n + draw.pick) % 2 === 0;
            const asked = {
              ...untitled,
              ...(titled ? { title } : {}),
              target: { main: "main", itself: mine.branch, "not there": "no-such-branch" }[target],
            };
            const claims = Effect.map(w.rowsOf(outcomes), (rows) =>
              rows.filter(({ type }) => type === "claimed"),
            );
            const before = yield* claims;
            const listed = yield* w.changesOf(mine.branch);
            w.meet({
              listed: (whole) => {
                const { _tag, ...shown } = whole;
                if (change === "closed") return new ChangeRequest.Closed(shown);
                if (change === "merged")
                  return new ChangeRequest.Merged({ ...shown, mergedAs: w.root });
                return whole;
              },
            });
            const b = w.bindingOf(mine, w.request());
            const answer = yield* w.publish(
              outside ? { ...b, relationships: elsewhere } : b,
              asked,
            );

            const held = claimant === "this process";
            // A process that claimed the branch before may find its own change, opened without an answer that named it.
            const own = held && change === "open" && titled && target === "main";
            const expected = (() => {
              if (outside || target === "itself" || claimant === "another process")
                return refused("denied");
              if (named) {
                // Named commits are the way of an accepted edit. They make a branch, or go on one that was claimed before.
                if (held && found !== undefined && found !== base)
                  return { _tag: "moved", expected: base, found, head: null };
                if (change !== "none" && !own)
                  return refused("exists", held && found ? base : null);
                if (own && !found) return refused("exists");
                if (!held && found) return { _tag: "moved", expected: null, found, head: null };
                return "pushed";
              }
              if (!found) return refused("empty");
              if (found !== base) return { _tag: "moved", expected: base, found, head: null };
              if (change !== "none" && !own) return refused("exists", held ? base : null);
              if (target === "not there") return refused("host", held ? base : null);
              return "pushed";
            })();
            const after = yield* claims;
            const now = yield* w.changesOf(mine.branch);
            if (expected !== "pushed") {
              expect(answer, label).toEqual(expected);
              expect(yield* w.headOf(mine.branch), label).toBe(found);
              expect(w.movesOf(mine.branch), label).toEqual([]);
              expect(now, label).toEqual(listed);
              // Named commits claim the branch they were to make, before they find it there.
              const late = named && claimant === "nobody" && answer._tag === "moved";
              expect(after, label).toHaveLength(before.length + (late ? 1 : 0));
              if (answer._tag !== "refused" || answer.why !== "host") continue;
              expect(yield* w.causeOf(b), label).toEqual({ tag: "NoSuchBranch", path: null });
              // A mistyped target uses up nothing: the branch is still anyone's, so another process opens the change with the right one.
              const next = w.bindingOf(
                held ? mine : { ...other, branch: mine.branch },
                w.request(),
              );
              w.meet({});
              expect(yield* w.publish(next, { ...asked, target: "main" }), label).toMatchObject({
                _tag: "pushed",
                commit: base,
              });
              continue;
            }
            const head = (yield* w.headOf(mine.branch))!;
            expect(answer, label).toMatchObject({ _tag: "pushed" });
            expect(answer, label).toMatchObject({
              _tag: "pushed",
              change: now[0]!.id.number,
              commit: head,
            });
            expect(now, label).toHaveLength(1);
            expect(after, label).toHaveLength(before.length + (claimant === "nobody" ? 1 : 0));
            if (named) {
              yield* w.holds(mine.branch, chain, base);
              continue;
            }
            expect(head, label).toBe(base);
            expect(w.movesOf(mine.branch), label).toEqual([]);
            expect(now[0], label).toMatchObject({
              target: "main",
              newest: base,
              title: titled ? title : mine.branch,
            });
            // From here it is the one writer: another process may not have the branch, and its own fix goes on top.
            const thief = w.bindingOf({ ...other, branch: mine.branch }, w.request());
            const { number } = now[0]!.id;
            w.meet({});
            expect(yield* w.publish(thief, yield* w.propose([], base)), label).toEqual(
              refused("denied"),
            );
            const fix = w.bindingOf(mine, w.request());
            expect(
              yield* w.publish(fix, yield* w.push(chain.commits, number, base)),
              label,
            ).toMatchObject({ _tag: "pushed", change: number });
            yield* w.holds(mine.branch, chain, base);
          }
        }
      }),
    depth,
  );

it.effect.prop(
  "P2 each commit goes on the one before, with the files and message asked, and one change holds them",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const first = w.chain();
      const answer = yield* w.publish(
        w.bindingOf(at, w.request()),
        yield* w.propose(first.commits),
      );
      const ids = yield* w.holds(at.branch, first);
      expect(w.movesOf(at.branch)).toEqual(ids);
      const [change, ...more] = yield* w.changesOf(at.branch);
      expect(more).toEqual([]);
      expect(change).toMatchObject({
        target: "main",
        title: "title " + draw.word,
        description: "description",
        newest: ids.at(-1),
      });
      const number = change!.id.number;
      expect(answer).toEqual({
        _tag: "pushed",
        change: number,
        patchSet: 1,
        commit: ids.at(-1),
        account: "bot",
      });
      const second = w.chain(first.after.at(-1));
      const fix = yield* w.publish(
        w.bindingOf(at, w.request()),
        yield* w.push(second.commits, number, ids.at(-1)!),
      );
      const fixes = yield* w.holds(at.branch, second, ids.at(-1));
      expect(w.movesOf(at.branch)).toEqual([...ids, ...fixes]);
      expect(fix).toEqual({
        _tag: "pushed",
        change: number,
        patchSet: yield* w.setOf(number, fixes.at(-1)!),
        commit: fixes.at(-1),
        account: "bot",
      });
      expect(yield* w.changesOf(at.branch)).toHaveLength(1);
      const again = yield* w.site();
      expect(
        yield* w.publish(w.bindingOf(again, w.request()), yield* w.propose(w.back.commits)),
      ).toMatchObject({ _tag: "pushed" });
      yield* w.holds(again.branch, w.back);
    }),
  depth,
);

it.effect.prop(
  "P2 a path that is a special object key arrives as a path, and `absent` removes a file and is never written as its content",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const path of ["__proto__", "constructor", "toString", "absent"]) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const commits = [
          { message: "both", edit: { ...write(path, "absent"), ...remove("run.sh") } },
          { message: "gone", edit: remove(path) },
          { message: "back", edit: write(path, "last") },
        ];
        const asked = yield* w.propose(commits);
        expect(yield* w.publish(b, asked), path).toMatchObject({ _tag: "pushed" });
        const made = (yield* w.history(at.branch, w.root)).map(({ files }) => files);
        expect(made.map((held) => held.get(path)?.text)).toEqual(["absent", undefined, "last"]);
        expect(made.map((held) => held.has("run.sh"))).toEqual([false, false, false]);
        // The same request with other bytes for that one path names another commit, so it is another request.
        const [both, gone] = asked.commits;
        const other = yield* w.foreign([gone!], write(path, "other"), "back");
        expect(
          yield* Effect.flip(w.publish(b, { ...asked, commits: [both, gone, other] })),
        ).toMatchObject(duplicate);
      }
    }),
  depth,
);

it.effect.prop(
  "P3 a chain Git would refuse at any place, or a change that exists, moves no branch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const good = w.chain();
      const held = yield* w.site();
      yield* w.publish(w.bindingOf(held, w.request()), yield* w.propose(good.commits));
      const head = (yield* w.headOf(held.branch))!;
      const { number } = (yield* w.changesOf(held.branch))[0]!.id;
      const bad = {
        "the same content": ["empty", "NoChange", write("plain", "plain")],
        "nothing to remove": ["empty", "NoChange", remove("absent")],
      } as const;
      for (const [name, [why, tag, edit]] of Object.entries(bad))
        for (const start of ["propose", "push"] as const)
          for (let place = 0; place <= draw.steps.length; place++) {
            const { commits } = w.chain(start === "push" ? good.after.at(-1) : undefined);
            const chain = [
              ...commits.slice(0, place),
              { message: "bad", edit },
              ...commits.slice(place),
            ];
            const at = start === "push" ? held : yield* w.site();
            const moves = w.movesOf(at.branch);
            w.meet({});
            const b = w.bindingOf(at, w.request());
            expect(
              yield* w.publish(
                b,
                start === "push" ? yield* w.push(chain, number, head) : yield* w.propose(chain),
              ),
              `${name} at ${place} of a ${start}`,
            ).toEqual(refused(why, start === "push" ? head : null));
            // The program hears why in one word. The row keeps which rule it was.
            expect(yield* w.causeOf(b), name).toEqual({ tag, path: null });
            expect(w.sends()).toBe(0);
            expect(w.movesOf(at.branch)).toEqual(moves);
          }
      // Text no commit or change gives back as it was asked: a NUL, or half of a surrogate pair.
      const lost = ["a\0b", draw.word + "\ud83d", "\ude00" + draw.word, "\ude00\ud83d"];
      const edit = write("made", "x");
      for (const [tag, chain, extra] of [
        // Git writes no commit whose message has a NUL, so an accepted commit never has one.
        ...["", ...lost.slice(1)].map(
          (message) => ["BadMessage", [{ message, edit }], {}] as const,
        ),
        ...lost.map((title) => ["BadTitle", [], { title }] as const),
      ]) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        w.meet({});
        expect(
          yield* w.publish(b, yield* w.propose([...good.commits, ...chain], w.root, extra)),
          JSON.stringify([chain, extra]),
        ).toEqual(refused("host"));
        expect(yield* w.causeOf(b)).toEqual({ tag, path: null });
        expect(w.sends()).toBe(0);
      }
      // A whole pair is one character, and Git keeps it.
      const pair = { message: "whole \u{1f600}", edit };
      expect(
        yield* w.publish(
          w.bindingOf(yield* w.site(), w.request()),
          yield* w.propose([pair], w.root, { title: pair.message }),
        ),
      ).toMatchObject({ _tag: "pushed" });
      // A push looks at its change first: one that ended, or is not of this branch, gets no commit.
      const moves = w.movesOf(held.branch);
      const source = new ChangeRequest.SourceBranch({
        repository: Option.some(w.repository),
        name: w.main,
      });
      const shown: Record<
        string,
        (found: ChangeRequest.ChangeRequest) => ChangeRequest.ChangeRequest
      > = {
        closed: ({ _tag, ...found }) => new ChangeRequest.Closed(found),
        merged: ({ _tag, ...found }) => new ChangeRequest.Merged({ ...found, mergedAs: w.root }),
        source: ({ _tag, ...found }) => new ChangeRequest.Open({ ...found, source }),
        number: ({ _tag, ...found }) =>
          new ChangeRequest.Open({ ...found, id: w.idOf(found.id.number + 100) }),
      };
      for (const [kind, change] of Object.entries(shown)) {
        w.meet({ change });
        const { commits } = w.chain(good.after.at(-1));
        const b = w.bindingOf(held, w.request());
        const exit = yield* Effect.exit(w.publish(b, yield* w.push(commits, number, head)));
        if (kind === "number") expect(pending(exit)).toBe(true);
        else {
          expect(Exit.isSuccess(exit) && exit.value, kind).toEqual(refused("host", head));
          const tag = kind === "source" ? "OtherBranch" : "EndedChange";
          expect(yield* w.causeOf(b), kind).toEqual({ tag, path: null });
        }
        expect(w.sends()).toBe(0);
        expect(w.movesOf(held.branch)).toEqual(moves);
      }
      const none = yield* w.site();
      w.meet({});
      expect(yield* w.publish(w.bindingOf(none, w.request()), yield* w.propose([]))).toEqual(
        refused("empty"),
      );
      // Even a change that shows all we ask is somebody else's while the branch is not ours.
      yield* w.point(none.branch, head);
      yield* w.openBy(none.branch, {});
      for (const base of [w.root, head])
        expect(
          yield* w.publish(w.bindingOf(none, w.request()), yield* w.propose(good.commits, base)),
        ).toEqual(refused("exists"));
      expect(w.sends()).toBe(0);
      expect(yield* w.headOf(none.branch)).toBe(head);
    }),
  depth,
);

it.effect.prop(
  "P4 each host write has its own saved row before it is sent, and none is sent without one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      for (let lost = 0; lost <= count; lost++) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const seen = new Set<string>();
        const before = Effect.fnUntraced(function* (name: string) {
          if (name !== "write" && name !== "open") return;
          const row = (yield* w.rowsOf(name === "write" ? attempts : outcomes)).at(-1)!;
          const head = (yield* w.headOf(at.branch)) ?? w.root;
          expect(row.body).toMatchObject({
            name: at.name,
            id: at.id,
            program: b.entry.name,
            request: b.request,
            repository: w.repository,
            branch: at.branch,
            ...(name === "write"
              ? { parent: head, push: "allowed" }
              : { _tag: "opening", head, target: "main" }),
          });
          expect(seen).not.toContain(row.id);
          seen.add(row.id);
        });
        const asked = yield* w.propose(chain.commits);
        w.meet({ before, lose: { at: lost, how: "never" } });
        expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        w.meet({ before });
        expect(yield* w.publish(b, asked)).toMatchObject({ _tag: "pushed" });
        // Every send had a row of its own: the lost one, its retry, and each other step.
        expect(seen.size).toBe(count + 2);
        const tries = (yield* w.rowsOf(outcomes)).flatMap(({ type, body }) =>
          type === "opening" ? [body] : [],
        );
        expect(tries.slice(lost === count ? -2 : -1)).toMatchObject(
          lost === count ? [{ try: 1 }, { try: 2 }] : [{ try: 1 }],
        );
        yield* w.holds(at.branch, chain);
      }
      for (const deny of ["asked", "decision", "opening"]) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(chain.commits);
        w.meet({ deny });
        expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        expect(w.sends()).toBe(deny === "opening" ? count : 0);
        expect(yield* w.settle(b, asked)).toMatchObject({ _tag: "pushed" });
        yield* w.holds(at.branch, chain);
      }
    }),
  depth,
);

it.effect.prop(
  "P9 the owned commit is the last one confirmed, and none while a request is unanswered or the branch moved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const first = w.chain();
      const count = first.commits.length;
      yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(first.commits));
      const { number } = (yield* w.changesOf(at.branch))[0]!.id;
      const other = yield* w.site();
      yield* w.publish(w.bindingOf(other, w.request()), yield* w.propose(w.chain().commits));
      const owns = Effect.fnUntraced(function* (expected: CommitId | undefined) {
        const owned = yield* w.owned(number);
        expect(Option.getOrUndefined(Result.getOrThrow(owned))).toEqual(
          expected && {
            change: expect.objectContaining({ repository: w.repository, number }),
            branch: at.branch,
            expected,
            writer: at.id,
          },
        );
      });
      let head = (yield* w.headOf(at.branch))!;
      yield* owns(head);
      expect(yield* w.owned(number + 100)).toEqual(Result.succeed(Option.none()));
      expect(yield* w.owned(number, ProjectId.make("another"))).toEqual(
        Result.succeed(Option.none()),
      );
      let files = first.after.at(-1);
      for (let sent = 0; sent < count; sent++) {
        // Unanswered: some commits landed and nobody has said so.
        const chain = w.chain(files);
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.push(chain.commits, number, head);
        w.meet({ lose: { at: sent, how: draw.order ? "landed" : "never" } });
        expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        yield* owns(undefined);
        // Another process may use the same request id. Its refusal does not answer our request.
        const thief = { ...(yield* w.site()), branch: at.branch };
        w.meet({});
        expect(yield* w.publish(w.bindingOf(thief, b.request), asked)).toMatchObject({
          why: "denied",
        });
        yield* owns(undefined);
        yield* w.settle(b, asked);
        head = (yield* w.headOf(at.branch))!;
        files = chain.after.at(-1);
        yield* owns(head);
        // Refused halfway: the commits that landed are confirmed, and the refused one is not.
        const half = w.chain(files);
        w.meet({ refuse: { at: sent } });
        const answer = yield* w.publish(
          w.bindingOf(at, w.request()),
          yield* w.push(half.commits, number, head),
        );
        head = (yield* w.headOf(at.branch))!;
        files = half.after[sent - 1] ?? files;
        expect(answer).toEqual(refused("host", head));
        yield* owns(head);
      }
      const theirs = yield* w.foreign([head], write("made", "x"), "theirs");
      yield* w.point(at.branch, theirs);
      const push = (parent: CommitId, commits: readonly NewCommit[]) =>
        Effect.flatMap(w.push(commits, number, parent), (asked) =>
          w.publish(w.bindingOf(at, w.request()), asked),
        );
      expect(yield* push(head, w.chain(files).commits)).toMatchObject({ _tag: "moved" });
      yield* owns(undefined);
      expect(yield* push(head, [{ message: "bad", edit: remove("absent") }])).toMatchObject({
        why: "empty",
      });
      yield* owns(undefined);
      // Once somebody accepts their commit, ours on top of it is the confirmed one.
      expect(yield* push(theirs, [{ message: "on top", edit: remove("made") }])).toMatchObject({
        _tag: "pushed",
      });
      yield* owns(yield* w.headOf(at.branch));
      yield* w.runner.append(outcomes, w.request(), { type: "answered", body: "unreadable" });
      expect(Result.getFailure(yield* w.owned(number))).toMatchObject(
        Option.some({ _tag: "HostUnreadable" }),
      );
    }),
  depth,
);

it.effect.prop(
  "P10 a request sent again returns its saved answer, and one with other content writes nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const other = yield* w.site();
      yield* w.publish(w.bindingOf(other, w.request()), yield* w.propose(chain.commits));
      const { number } = (yield* w.changesOf(other.branch))[0]!.id;
      const changed = {
        job: "another",
        turn: "another",
        target: "another",
        base: yield* w.foreign([w.root], write("made", "x"), "x"),
        title: "another",
        description: "another",
      };
      for (const crash of [true, false]) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(chain.commits);
        w.meet(crash ? { lose: { at: draw.pick % chain.commits.length, how: "landed" } } : {});
        const first = yield* Effect.exit(w.publish(b, asked));
        expect(Exit.isSuccess(first)).toBe(!crash);
        const moves = w.movesOf(at.branch);
        w.meet({});
        for (const input of [
          ...Object.entries(changed).map(([key, value]) => ({ ...asked, [key]: value })),
          { ...asked, commits: [...asked.commits, w.other] },
          { ...asked, commits: asked.commits.slice(1) },
          { ...asked, commits: [w.other, ...asked.commits.slice(1)] },
          yield* w.push(chain.commits, number, w.root, { job: asked.job, turn: asked.turn }),
        ])
          expect(yield* Effect.flip(w.publish(b, input))).toMatchObject(duplicate);
        for (const input of [
          { ...asked, extra: true },
          { ...asked, base: "bad" },
          { ...asked, commits: ["bad"] },
          // A request never holds files.
          { ...asked, commits: chain.commits },
        ])
          expect(yield* Effect.flip(w.publish(b, input))).toMatchObject({ reason: "invalid" });
        expect(new Set(w.calls())).toEqual(new Set(["ledger"]));
        expect(w.movesOf(at.branch)).toEqual(moves);
        const answer = yield* w.settle(b, asked);
        yield* w.holds(at.branch, chain);
        if (Exit.isSuccess(first)) expect(answer).toEqual(first.value);
        w.meet({});
        expect(yield* w.publish(b, structuredClone(asked))).toEqual(answer);
        expect(new Set(w.calls())).toEqual(new Set(["ledger"]));
        // The same id from another process is another request: it takes no answer of ours.
        const thief = yield* w.site();
        expect(
          yield* w.publish({ ...b, name: thief.name, id: thief.id }, structuredClone(asked)),
        ).toEqual(refused("denied"));
      }
    }),
  depth,
);

it.effect.prop(
  "P11 a sender who loses room use stops the publish at that step, the open included",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      for (let landed = 0; landed <= count; landed++) {
        const at = yield* w.site();
        const lose = w.grant(w.room, "user", w.them, "Delete").pipe(Effect.orDie, Effect.asVoid);
        w.meet({
          after: (name, nth) =>
            (landed ? name === "write" && nth === landed : name === "edit" && nth === 1)
              ? lose
              : Effect.void,
        });
        const answer = yield* w.publish(
          w.bindingOf(at, w.request()),
          yield* w.propose(chain.commits),
        );
        yield* w.grant(w.room, "user");
        const ids = yield* w.holds(at.branch, {
          commits: chain.commits.slice(0, landed),
          after: chain.after.slice(0, landed),
        });
        expect(answer).toEqual(refused("denied", ids.at(-1) ?? null));
        expect(w.sends()).toBe(landed);
        expect(yield* w.changesOf(at.branch)).toEqual([]);
      }
    }),
  depth,
);

it.effect.prop(
  "P12 only our change at our last commit is answered as pushed",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const { commits } = chain;
      const another = Ref.BranchName.make(w.prefix + "/another");
      const source = (name: Ref.BranchName) =>
        new ChangeRequest.SourceBranch({ repository: Option.some(w.repository), name });
      for (const start of ["propose", "push"] as const)
        for (const kind of ["child", "source", "number", "behind", "draft", "ended"] as const) {
          const at = yield* w.site();
          let asked: unknown = yield* w.propose(commits);
          if (start === "push") {
            yield* w.publish(w.bindingOf(at, w.request()), asked);
            const [change] = yield* w.changesOf(at.branch);
            const { commits: fix } = w.chain(chain.after.at(-1));
            asked = yield* w.push(fix, change!.id.number, change!.newest);
          }
          const b = w.bindingOf(at, w.request());
          let theirs: CommitId | undefined;
          const move = Effect.gen(function* () {
            const head = (yield* w.headOf(at.branch))!;
            theirs = yield* w.foreign([head], write("made", "x"), "theirs");
            yield* w.point(at.branch, theirs);
          });
          let last: CommitId | undefined;
          // A push also reads its change before it writes. This law is about the read after the last commit.
          const final = start === "push" ? 2 : 1;
          w.meet({
            before: (name, nth) =>
              name !== "change" || nth !== final
                ? Effect.void
                : w.headOf(at.branch).pipe(
                    Effect.tap((head) => Effect.sync(() => void (last ??= head))),
                    Effect.andThen(kind === "child" ? move : Effect.void),
                  ),
            change: (whole, nth) => {
              const { _tag, ...found } = whole;
              if (nth !== final) return whole;
              if (kind === "source")
                return new ChangeRequest.Open({ ...found, source: source(another) });
              if (kind === "number")
                return new ChangeRequest.Open({ ...found, id: w.idOf(found.id.number + 100) });
              if (kind === "behind") return new ChangeRequest.Open({ ...found, newest: w.root });
              if (kind === "draft") return new ChangeRequest.Draft({ ...found, newest: w.root });
              if (kind === "ended") return new ChangeRequest.Closed({ ...found, newest: w.root });
              return new ChangeRequest.Open(found);
            },
          });
          const exit = yield* Effect.exit(w.publish(b, asked));
          const answered = (yield* w.rowsOf(outcomes)).filter(
            ({ type, body }) =>
              type === "answered" && JSON.stringify(body).includes(JSON.stringify(b.request)),
          );
          if (kind === "behind" || kind === "draft" || kind === "number") {
            // The host has not caught up, or told of another change: nothing is saved, and a later look answers.
            expect(pending(exit), `${start} ${kind}`).toBe(true);
            expect(answered).toEqual([]);
            const { id } = (yield* w.changesOf(at.branch))[0]!;
            expect(yield* w.settle(b, asked)).toMatchObject({
              _tag: "pushed",
              change: id.number,
              commit: last,
            });
            continue;
          }
          expect(answered).toHaveLength(1);
          expect(Exit.isSuccess(exit) && exit.value, `${start} ${kind}`).toEqual(
            kind === "child"
              ? { _tag: "moved", expected: last, found: theirs, head: last }
              : refused("host", last),
          );
          const tags: Record<string, string> = { source: "OtherBranch", ended: "EndedAfterPush" };
          const tag = tags[kind];
          expect(yield* w.causeOf(b), `${start} ${kind}`).toEqual(tag ? { tag, path: null } : null);
        }
    }),
  depth,
);

// Plant: count a process that is being stopped as live. The change read of the app takes a request with no `asked` row for over once its
// writer is closing or being stopped.
it.effect.prop(
  "P19 a process that is closing or being stopped saves no `asked` row, also when it ends while its request is checked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const how of ["closing", "stopping"] as const)
        for (const when of ["before", "between the checks and the row"] as const) {
          const at = yield* w.site();
          const b = w.bindingOf(at, w.request());
          const { stop, stopping } = at.process;
          const asks = yield* w.propose(w.chain().commits);
          let ended = 0;
          const end = Effect.andThen(
            Effect.sync(() => void ended++),
            how === "closing" ? Effect.orDie(Effect.asVoid(stop)) : Effect.orDie(stopping),
          );
          if (when === "before") yield* end;
          w.meet(
            when === "before"
              ? {}
              : {
                  before: (name, nth) => (name === "edit" && nth === 1 ? end : Effect.void),
                },
          );
          const answer = yield* w.publish(b, asks);
          expect(ended, `${how} ${when}`).toBe(1);
          expect(answer, `${how} ${when}`).toEqual(refused("denied"));
          expect(w.sends()).toBe(0);
          const asked = (yield* w.rowsOf(outcomes)).filter(({ type }) => type === "asked");
          expect(asked, `${how} ${when}`).toEqual([]);
        }
    }),
  depth,
);

// Plants: leave out a push whose request is in no inbox; give the commits that landed and not the ones that may still land; give only the
// last commit; call a push with a saved commit answered.
it.effect.prop(
  "P20 whatever stopped a push, its commits are known by tree before the first one can land, and it is answered only once it ended",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const read = (at: Parameters<typeof Publications.commits>[1]) =>
        w.runner
          .transaction((tx) => ({ found: Publications.commits(tx, at) }))
          .pipe(Effect.map(({ found }) => Result.getOrThrow(found)));
      const here = { project: w.project, repository: w.repository };
      const dry = yield* w.site();
      const { commits: steps } = w.chain();
      w.meet({});
      yield* w.publish(w.bindingOf(dry, w.request()), yield* w.propose(steps));
      const points = w.calls().length;
      const plans = [
        ...Array.from({ length: points }, (_, kill) => ({ kill })).filter(
          ({ kill }) => kill % 2 === draw.pick % 2,
        ),
        ...steps.flatMap((_, at) =>
          (["landed", "never", "late"] as const).map((how) => ({ lose: { at, how } })),
        ),
      ];
      for (const plan of plans) {
        const what = JSON.stringify(plan);
        const at = yield* w.site();
        // No request here is in an inbox: `w.request` makes its id up.
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(steps);
        const mine = () =>
          Effect.map(read(here), (all) => all.filter(({ branch }) => branch === at.branch));
        w.meet(plan);
        yield* Effect.exit(w.publish(b, asked));
        // What Git itself has now, also a commit that no row names yet.
        const landed = yield* w.treesOf(at.branch, w.root);
        const before = yield* mine();
        if (landed.length) expect(before, what).toHaveLength(1);
        // The last point of a push is the save of its answer.
        const ended = (yield* w.causeOf(b)) !== undefined;
        for (const { answered, commits } of before) {
          expect(answered, what).toBe(ended);
          expect(commits, what).toHaveLength(steps.length);
          for (const [n, { id, tree }] of landed.entries()) {
            expect(commits[n]?.tree, what).toBe(tree);
            expect([undefined, id], what).toContain(commits[n]?.commit);
          }
          for (const one of commits.slice(landed.length)) expect(one.commit, what).toBeUndefined();
        }
        yield* w.settle(b, asked);
        const now = yield* w.treesOf(at.branch, w.root);
        expect(now, what).toHaveLength(steps.length);
        expect(yield* mine(), what).toEqual([
          {
            branch: at.branch,
            answered: true,
            commits: now.map(({ id, tree }) => ({ tree, commit: id })),
          },
        ]);
      }
      const project = ProjectId.make("another-project");
      expect(yield* read({ ...here, project })).toEqual([]);
      const repository = RepositoryPath.RepositoryPath.make("another/repository");
      expect(yield* read({ ...here, repository })).toEqual([]);
    }),
  depth,
);

// Plant: skip a row that names no asked push.
it.effect.prop(
  "P21 a saved commit that no asked push names is a failure, never a push that is not there",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const b = w.bindingOf(at, w.request());
      const { project, repository, branch, name, id, request } = b;
      const stray = { project, repository, branch, name, id, request };
      yield* w.runner.append(outcomes, EntryId.make("stray"), {
        type: "settled",
        body: { _tag: "settled", ...stray, step: 1, commit: w.root, recovered: false },
      });
      const found = yield* w.runner.transaction((tx) => ({
        all: Publications.commits(tx, { project, repository }),
      }));
      expect(Result.isFailure(found.all)).toBe(true);
    }),
  depth,
);

// Plants: count what was asked for as landed; give the bot's id where the accepted one belongs; leave the edit out; keep only the last push of a writer.
it.effect.prop(
  "P22 each accepted push says who asked for it, its edit, how it ended, and by accepted id which of its commits landed",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { project, repository } = w;
      const steps = w.chain().commits;
      // How many of its commits the host takes before it says no. The last count is a push that ends well.
      for (let taken = 0; taken <= steps.length; taken++) {
        const what = `${taken} of ${steps.length}`;
        const at = yield* w.site();
        const from = { job: "job" + taken, turn: "turn" + taken };
        const ids = yield* w.make(steps, w.root);
        const [first, ...rest] = ids;
        const { edit } = yield* w.accept([first!, ...rest], w.root, from);
        const b = w.bindingOf(at, w.request());
        const here = { ...from, target: "main", description: "", title: "title" };
        w.meet(taken < steps.length ? { refuse: { at: taken } } : {});
        const answer = yield* w.publish(b, {
          _tag: "propose",
          base: w.root,
          commits: ids,
          ...here,
        });
        const landed = (yield* w.treesOf(at.branch, w.root)).map(({ id }) => id);
        expect(landed, what).toHaveLength(taken);
        const commits = ids.map((accepted, n) => ({ accepted, commit: landed[n] }));
        const { name, id, branch } = at;
        const wanted: object[] = [
          { name, id, branch, request: b.request, ...from, edit, answer, commits },
        ];
        if (taken > 0 && taken < steps.length) {
          // The rest goes on where that one stopped, and names the same edit.
          const next = w.bindingOf(at, w.request());
          w.meet({});
          const ended = yield* w.publish(next, {
            _tag: "propose",
            base: landed.at(-1),
            commits: ids.slice(taken),
            ...here,
          });
          const all = (yield* w.treesOf(at.branch, w.root)).map((made) => made.id);
          expect(all, what).toHaveLength(steps.length);
          const more = commits.slice(taken).map((one, n) => ({ ...one, commit: all[taken + n] }));
          wanted.push({ request: next.request, ...from, edit, answer: ended, commits: more });
        }
        const read = yield* w.runner.transaction((tx) => ({
          all: Publications.publishes(tx, { project, repository }),
          own: Publications.claimed(tx, { project, id: at.id }),
          others: [
            Publications.claimed(tx, { project: ProjectId.make("another"), id: at.id }),
            Publications.claimed(tx, {
              project,
              id: Process.Id.make("00000000-0000-4000-8000-000000000000"),
            }),
          ],
        }));
        // Plants: leave out the project; leave out the writer; leave out the repository.
        expect(read.own, what).toEqual(
          Result.succeed(Option.some({ repository, branch: at.branch })),
        );
        const none = Result.succeed(Option.none());
        expect(read.others, what).toEqual([none, none]);
        const mine = Result.getOrThrow(read.all).filter((one) => one.branch === branch);
        expect(mine, what).toHaveLength(wanted.length);
        expect(mine, what).toMatchObject(wanted);
      }
    }),
  depth,
);
