import { expect, it } from "@effect/vitest";
import { ChangeRequest } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Deferred, Effect, Exit, Fiber, Option, Schema } from "effect";

import {
  attempts,
  depth,
  draws,
  type Failing,
  type NewCommit,
  outcomes,
  pending,
  remove,
  world,
  write,
} from "./Publications.test-support.ts";

const refused = (why: string, head: CommitId | null = null) => ({ _tag: "refused", why, head });
const kinds: readonly Failing[] = ["unavailable", "unreadable", "many"];
type World = Effect.Success<ReturnType<typeof world>>;
type Site = Effect.Success<ReturnType<World["site"]>>;
type Chain = ReturnType<World["chain"]>;

/** The branch holds the chain once, one change shows it, and the answer names both. */
const whole = Effect.fnUntraced(function* (
  w: World,
  at: Site,
  chain: Chain,
  answer: unknown,
  base: CommitId = w.root,
) {
  const ids = yield* w.holds(at.branch, chain, base);
  const moves = w.movesOf(at.branch);
  expect(moves.slice(moves.length - ids.length)).toEqual(ids);
  const changes = yield* w.changesOf(at.branch);
  expect(changes).toHaveLength(1);
  const { number } = changes[0]!.id;
  // A propose with no commits publishes the head it named.
  const head = ids.at(-1) ?? base;
  expect(answer).toEqual({
    _tag: "pushed",
    change: number,
    patchSet: yield* w.setOf(number, head),
    commit: head,
    account: "bot",
  });
  return { number, head, moves: moves.length };
});

it.effect.prop(
  "P5 a publish killed at any point or losing any reply makes each commit and the change once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      // Three commits hold every kind of step: the one that makes the branch, one on top, and one after that.
      const first = w.chain(w.seed, draw.steps.slice(0, 3));
      const count = first.commits.length;
      const dry = yield* w.site();
      w.meet({});
      yield* w.publish(w.bindingOf(dry, w.request()), yield* w.propose(first.commits));
      const points = w.calls().length;
      const plans = [
        // Each run takes every second point, and the draw says which half.
        ...Array.from({ length: points }, (_, at) => ({ kill: at })).filter(
          ({ kill }) => kill % 2 === draw.pick % 2,
        ),
        ...Array.from({ length: count + 1 }, (_, at) =>
          (["landed", "never", "late"] as const).map((how) => ({ lose: { at, how } })),
        ).flat(),
      ];
      for (const [n, plan] of plans.entries()) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(first.commits);
        w.meet(plan);
        const exit = yield* Effect.exit(w.publish(b, asked));
        expect(pending(exit), JSON.stringify(plan)).toBe(true);
        const answer = yield* w.settle(b, asked);
        const { number, head, moves } = yield* whole(w, at, first, answer);
        expect(moves).toBe(count);
        expect(answer).toMatchObject({ patchSet: 1 });
        if (n % 4 !== draw.pick % 4) continue;
        // A fix on the open change recovers the same way, at the same kinds of points.
        const second = w.chain(first.after.at(-1), draw.steps.slice(0, 3));
        const fix = w.bindingOf(at, w.request());
        const push = yield* w.push(second.commits, number, head);
        w.meet(plan);
        const lost = yield* Effect.exit(w.publish(fix, push));
        // A push has no open, so the last points of a propose may never come.
        const again = yield* w.settle(fix, push);
        if (Exit.isSuccess(lost)) expect(again).toEqual(lost.value);
        expect((yield* whole(w, at, second, again, head)).moves).toBe(2 * count);
      }
      for (const [lost] of w.back.commits.entries()) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(w.back.commits);
        w.meet({ lose: { at: lost, how: "landed" } });
        expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        yield* whole(w, at, w.back, yield* w.settle(b, asked));
      }
    }),
  depth,
);

it.effect.prop(
  "P6 a loose lease never writes a commit again while an earlier try may still land",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      for (let lost = 0; lost <= count; lost++)
        for (const how of ["landed", "never", "late"] as const) {
          const at = yield* w.site();
          const b = w.bindingOf(at, w.request());
          const asked = yield* w.propose(chain.commits);
          w.meet({ lease: "loose", lose: { at: lost, how } });
          expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
          const moves = w.movesOf(at.branch);
          w.meet({ lease: "loose" });
          if (lost < count && how !== "landed") {
            for (let again = 0; again < 3; again++)
              expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
            expect(w.sends()).toBe(0);
            expect(w.movesOf(at.branch)).toEqual(moves);
            if (how === "never") continue;
            // Once the slow try lands, the same request goes on from it.
            yield* w.arrive;
          }
          yield* whole(w, at, chain, yield* w.publish(b, asked));
          expect(w.movesOf(at.branch)).toHaveLength(count);
        }
    }),
  depth,
);

it.effect.prop(
  "P7 a head or a change that is not provably ours ends the publish with no write after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const { commits } = chain;
      const count = commits.length;
      const heads = ["another", "tree", "message", "merge", "child", "gone"] as const;
      const nothing = write("made", "x");
      for (let step = 0; step < count; step++)
        for (const kind of heads)
          for (const lost of [true, false]) {
            const at = yield* w.site();
            const b = w.bindingOf(at, w.request());
            const asked = yield* w.propose(commits);
            const want = commits[step]!;
            let found: CommitId | undefined;
            const move = Effect.gen(function* () {
              const parent = (yield* w.headOf(at.branch)) ?? w.root;
              if (kind === "another") found = yield* w.foreign([w.root], nothing, "another");
              if (kind === "tree") found = yield* w.foreign([parent], nothing, want.message);
              if (kind === "message")
                found = yield* w.foreign([parent], want.edit, want.message + "\n");
              if (kind === "merge")
                found = yield* w.foreign([parent, w.other], want.edit, want.message);
              if (kind === "child")
                found = yield* w.foreign(
                  [yield* w.foreign([parent], want.edit, want.message)],
                  nothing,
                  "on top",
                );
              yield* w.point(at.branch, found);
            });
            if (kind === "gone" && step === 0) continue;
            let last: CommitId | undefined;
            w.meet({
              before: (name, nth) =>
                name === "write" && nth === step + 1
                  ? w.headOf(at.branch).pipe(
                      Effect.tap((head) => Effect.sync(() => void (last = head))),
                      Effect.andThen(lost ? Effect.void : move),
                    )
                  : Effect.void,
              ...(lost ? { lose: { at: step, how: "never" } } : {}),
            });
            const first = yield* Effect.exit(w.publish(b, asked));
            if (lost) {
              expect(pending(first)).toBe(true);
              yield* move;
              w.meet({});
            }
            const sends = w.sends();
            const answer = Exit.isSuccess(first) ? first.value : yield* w.publish(b, asked);
            expect(answer, `${kind} at ${step}`).toEqual({
              _tag: "moved",
              expected: last ?? null,
              found: found ?? null,
              head: last ?? null,
            });
            expect(w.sends()).toBe(sends);
            expect(yield* w.publish(b, asked)).toEqual(answer);
            expect(yield* w.headOf(at.branch)).toBe(found);
            expect(w.movesOf(at.branch)).toHaveLength(step);
            expect(yield* w.changesOf(at.branch)).toEqual([]);
          }
      for (const kind of ["title", "target", "draft", "two", "newest"] as const) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(commits);
        w.meet({ lose: { at: count, how: "never" } });
        expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        const head = (yield* w.headOf(at.branch))!;
        const elsewhere = Ref.BranchName.make(at.branch + "-target");
        yield* w.point(elsewhere, w.root);
        yield* w.openBy(at.branch, {
          ...(kind === "target" ? { target: elsewhere } : {}),
          ...(kind === "title" ? { title: "theirs" } : {}),
          draft: kind === "draft",
        });
        if (kind === "two") yield* w.openBy(at.branch, { target: elsewhere });
        const found = kind === "newest" ? yield* w.foreign([head], nothing, "on top") : head;
        yield* w.point(at.branch, found);
        w.meet({});
        expect(yield* w.publish(b, asked), kind).toEqual(
          kind === "newest"
            ? { _tag: "moved", expected: head, found, head }
            : refused("exists", head),
        );
        expect(w.sends()).toBe(0);
        expect(yield* w.changesOf(at.branch)).toHaveLength(kind === "two" ? 2 : 1);
      }
      // Our own change may lag behind the branch in the look after a lost open. Nobody moved, so the publish waits.
      const at = yield* w.site();
      const b = w.bindingOf(at, w.request());
      const asked = yield* w.propose(commits);
      w.meet({ lose: { at: count, how: "landed" } });
      expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
      w.meet({
        listed: ({ _tag, ...found }) => new ChangeRequest.Open({ ...found, newest: w.root }),
      });
      expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
      expect(w.sends()).toBe(0);
      expect(yield* w.causeOf(b)).toBe(undefined);
      yield* whole(w, at, chain, yield* w.settle(b, asked));
    }),
  depth,
);

it.effect.prop(
  "P8 a failed or cut-short read waits, and is never taken for nothing there",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      const losses = [undefined, draw.pick % count, count];
      for (const lost of losses)
        for (const how of lost === undefined
          ? (["never"] as const)
          : (["landed", "never"] as const)) {
          const start = Effect.gen(function* () {
            const at = yield* w.site();
            const b = w.bindingOf(at, w.request());
            const asked = yield* w.propose(chain.commits);
            if (lost !== undefined) {
              w.meet({ lose: { at: lost, how } });
              expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
            }
            return { at, b, asked };
          });
          const dry = yield* start;
          w.meet({});
          yield* w.publish(dry.b, dry.asked);
          const reads = w.readsAt();
          expect(reads.length).toBeGreaterThan(0);
          for (const [n, point] of reads.entries()) {
            const { at, b, asked } = yield* start;
            w.meet({ fail: { at: point, how: kinds[(n + draw.pick) % kinds.length]! } });
            expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
            // The failed read is the last call: nothing is written on a guess.
            expect(w.calls()).toHaveLength(point + 1);
            yield* whole(w, at, chain, yield* w.settle(b, asked));
          }
        }
      // While a request is accepted nothing is sent yet: a failed read waits, and a host that says no ends it.
      const held = yield* w.site();
      w.meet({});
      yield* w.publish(w.bindingOf(held, w.request()), yield* w.propose(chain.commits));
      const { id, newest } = (yield* w.changesOf(held.branch))[0]!;
      const fix = w.chain(chain.after.at(-1)).commits;
      for (const start of ["propose", "push"] as const) {
        const head = start === "push" ? newest : null;
        // Dies at the writer, so every read of the run is one that accepts the request.
        const run = Effect.fnUntraced(function* (fail?: { at: number; how: Failing }) {
          const at = start === "push" ? held : yield* w.site();
          const b = w.bindingOf(at, w.request());
          w.meet({
            before: (name) => (name === "acquire" ? Effect.die("killed") : Effect.void),
            ...(fail ? { fail } : {}),
          });
          const exit = yield* Effect.exit(
            w.publish(
              b,
              start === "push"
                ? yield* w.push(fix, id.number, newest)
                : yield* w.propose(chain.commits),
            ),
          );
          return { b, exit };
        });
        yield* run();
        const points = w.readsAt();
        expect(points.length).toBeGreaterThan(1);
        for (const [n, point] of points.entries())
          for (const how of ["refused", kinds[(n + draw.pick) % kinds.length]!] as const) {
            // The waits of a propose are drawn above, at these same points.
            if (start === "propose" && how !== "refused") continue;
            const { b, exit } = yield* run({ at: point, how });
            expect(w.sends()).toBe(0);
            if (how !== "refused") {
              expect(pending(exit), `${start} ${how}`).toBe(true);
              expect(w.calls()).toHaveLength(point + 1);
              continue;
            }
            expect(Exit.isSuccess(exit) && exit.value, start).toEqual(refused("host", head));
            expect(yield* w.causeOf(b)).toEqual({ tag: "HostRefused", path: null });
          }
      }
    }),
  depth,
);

it.effect.prop(
  "P13 a first publish refused halfway is finished by a second one on the head it named",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const { commits } = chain;
      const count = commits.length;
      for (let landed = 1; landed <= count; landed++) {
        const at = yield* w.site();
        w.meet({ refuse: { at: landed } });
        const half = yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(commits));
        const head = (yield* w.headOf(at.branch))!;
        expect(half).toEqual(refused("host", head));
        const rest: readonly NewCommit[] = commits.slice(landed);
        // The rest can meet the same losses as a first publish.
        const lost = draw.pick % (rest.length + 1);
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(rest, head);
        w.meet({ lose: { at: lost, how: draw.order ? "landed" : "never" } });
        expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        const { moves } = yield* whole(w, at, chain, yield* w.settle(b, asked));
        expect(moves).toBe(count);
      }
      // The open names a branch the host does not have. The next one names a good one.
      const wrong = yield* w.site();
      const mistaken = w.bindingOf(wrong, w.request());
      w.meet({});
      const missing = yield* w.publish(
        mistaken,
        yield* w.propose(commits, w.root, { target: "no-such-branch" }),
      );
      const reached = (yield* w.headOf(wrong.branch))!;
      expect(missing).toEqual(refused("host", reached));
      expect(yield* w.causeOf(mistaken)).toEqual({ tag: "NoSuchBranch", path: null });
      const named = yield* w.publish(
        w.bindingOf(wrong, w.request()),
        yield* w.propose([], reached),
      );
      yield* whole(w, wrong, chain, named);
      // Our change was opened, but the answer could not name it. The next propose goes on with it.
      for (const kind of ["on top", "late", "found"] as const)
        for (const empty of [true, false]) {
          const at = yield* w.site();
          const b = w.bindingOf(at, w.request());
          const asked = yield* w.propose(commits);
          let head: CommitId | undefined;
          let found: CommitId | undefined;
          const top = Effect.gen(function* () {
            head = (yield* w.headOf(at.branch))!;
            found = yield* w.foreign([head], write("made", "theirs"), "theirs");
            yield* w.point(at.branch, found);
          });
          if (kind === "on top")
            w.meet({ before: (name) => (name === "change" ? top : Effect.void) });
          else {
            w.meet({ lose: { at: count, how: kind === "late" ? "late" : "landed" } });
            expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
            if (kind === "found") yield* top;
            else {
              head = found = yield* w.headOf(at.branch);
              yield* w.grant(w.room, "user", w.them, "Delete");
            }
            w.meet({});
          }
          expect(yield* w.publish(b, asked), kind).toEqual(
            kind === "late"
              ? refused("denied", head)
              : { _tag: "moved", expected: head, found, head },
          );
          if (kind === "late") {
            yield* w.grant(w.room, "user");
            yield* w.arrive;
          }
          expect(yield* w.changesOf(at.branch)).toHaveLength(1);
          // A propose anywhere but on the branch's head is told where that is, not that a change exists.
          for (const base of new Set([w.root, head!])) {
            if (base === found) continue;
            w.meet({});
            expect(
              yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(commits, base)),
            ).toEqual({ _tag: "moved", expected: base, found, head });
            expect(w.sends()).toBe(0);
          }
          const files = new Map(chain.after.at(-1));
          if (kind !== "late") files.set("made", { mode: "100644", text: "theirs" });
          const more = w.chain(files, empty ? [] : draw.steps.slice(0, 2));
          const next = w.bindingOf(at, w.request());
          const on = yield* w.propose(more.commits, found);
          w.meet({
            lose: {
              at: draw.pick % (more.commits.length + 1),
              how: draw.order ? "landed" : "never",
            },
          });
          expect(pending(yield* Effect.exit(w.publish(next, on)))).toBe(true);
          yield* whole(w, at, more, yield* w.settle(next, on), found);
        }
      // Any other change on our branch is still in the way.
      for (const kind of ["title", "target", "draft", "two", "ended", "newest"] as const) {
        const at = yield* w.site();
        w.meet({ refuse: { at: count } });
        yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(commits));
        const head = (yield* w.headOf(at.branch))!;
        const elsewhere = Ref.BranchName.make(at.branch + "-target");
        yield* w.point(elsewhere, w.root);
        yield* w.openBy(at.branch, {
          ...(kind === "target" ? { target: elsewhere } : {}),
          ...(kind === "title" ? { title: "theirs" } : {}),
          draft: kind === "draft",
        });
        if (kind === "two") yield* w.openBy(at.branch, { target: elsewhere });
        w.meet({
          listed: (whole) => {
            const { _tag, ...found } = whole;
            if (kind === "ended") return new ChangeRequest.Closed(found);
            if (kind === "newest") return new ChangeRequest.Open({ ...found, newest: w.root });
            return whole;
          },
        });
        expect(
          yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(commits, head)),
          kind,
        ).toEqual(refused("exists", head));
        expect(w.sends()).toBe(0);
      }
      // Somebody moved or removed the branch in between: it is neither built on nor made again.
      for (const kind of ["moved", "gone"] as const)
        for (const rest of [commits, []]) {
          const at = yield* w.site();
          w.meet({ refuse: { at: count } });
          yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(commits));
          const head = (yield* w.headOf(at.branch))!;
          const found =
            kind === "gone" ? undefined : yield* w.foreign([head], write("made", "x"), "theirs");
          yield* w.point(at.branch, found);
          w.meet({});
          const more = rest.length ? [{ message: "more", edit: remove("plain") }] : [];
          expect(
            yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(more, head)),
          ).toEqual({
            _tag: "moved",
            expected: head,
            found: found ?? null,
            head,
          });
          expect(w.sends()).toBe(0);
          expect(Option.fromUndefinedOr(yield* w.headOf(at.branch))).toEqual(
            Option.fromUndefinedOr(found),
          );
        }
    }),
  depth,
);

/** The tries to open a change that this request saved. */
const openings = (w: World, b: { readonly request: string }) =>
  Effect.map(w.rowsOf(outcomes), (rows) =>
    rows.filter(
      ({ type, body }) =>
        type === "opening" && JSON.stringify(body).includes(JSON.stringify(b.request)),
    ),
  );

it.effect.prop(
  "P14 a paused job sends no commit and opens no change, and goes on to one change after a resume",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const { commits } = chain;
      const count = commits.length;
      for (const whose of ["its own", "its parent's"] as const)
        for (let landed = 0; landed <= count; landed++) {
          const parent = yield* w.site();
          const at = yield* w.site(parent);
          const holder = whose === "its own" ? at : parent;
          const b = w.bindingOf(at, w.request());
          const asked = yield* w.propose(commits);
          const parked = yield* Deferred.make<void>();
          w.meet({
            // The pause comes while the request is accepted, or right after a commit.
            after: (name, nth) =>
              (landed ? name === "write" && nth === landed : name === "edit" && nth === 1)
                ? w.hold("pause", holder)
                : Effect.void,
            parked: Deferred.succeed(parked, undefined),
          });
          if (landed < count) {
            // A commit waits inside the call, and the call goes on by itself.
            const task = yield* Effect.forkChild(w.publish(b, asked));
            yield* Deferred.await(parked).pipe(Effect.raceFirst(Fiber.join(task)));
            expect(yield* Deferred.isDone(parked)).toBe(true);
            yield* Effect.repeat(Effect.yieldNow, { times: 10 });
            expect(w.sends()).toBe(landed);
            expect(w.movesOf(at.branch)).toHaveLength(landed);
            yield* w.hold("resume", holder);
            yield* whole(w, at, chain, yield* Fiber.join(task));
          } else {
            // The open does not wait inside: every call says "later" until the resume.
            const first = yield* Effect.exit(w.publish(b, asked));
            expect(pending(first)).toBe(true);
            expect(w.sends()).toBe(count);
            w.meet({});
            for (let again = 0; again < 2; again++)
              expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
            expect(w.sends()).toBe(0);
            expect(w.calls()).not.toContain("opener");
            expect(yield* openings(w, b)).toEqual([]);
            yield* w.hold("resume", holder);
            yield* whole(w, at, chain, yield* w.settle(b, asked));
          }
          expect(yield* openings(w, b)).toHaveLength(1);
        }
      // An open that never landed is a fresh one again: it waits too, and saves no second try.
      const at = yield* w.site();
      const b = w.bindingOf(at, w.request());
      const asked = yield* w.propose(commits);
      w.meet({ lose: { at: count, how: "never" } });
      expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
      yield* w.hold("pause", at);
      w.meet({});
      expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
      expect(w.sends()).toBe(0);
      expect(yield* openings(w, b)).toHaveLength(1);
      yield* w.hold("resume", at);
      yield* whole(w, at, chain, yield* w.settle(b, asked));
      // A job that is shutting down, itself or with its parent, is refused, as its commits are.
      for (let step = 0; step < 2 * count; step++) {
        const landed = (step % count) + 1;
        const parent = yield* w.site();
        const closing = yield* w.site(parent);
        const { stop } = (step < count ? closing : parent).process;
        const last = w.bindingOf(closing, w.request());
        w.meet({
          after: (name, nth) =>
            name === "write" && nth === landed ? Effect.orDie(Effect.asVoid(stop)) : Effect.void,
        });
        const answer = yield* w.publish(last, yield* w.propose(commits));
        expect(answer).toEqual(refused("denied", yield* w.headOf(closing.branch)));
        expect(w.sends()).toBe(landed);
        expect(yield* openings(w, last)).toEqual([]);
        expect(yield* w.changesOf(closing.branch)).toEqual([]);
      }
      // Nobody can say whether a job is paused once one pause record cannot be read, so its open waits. This comes last: the record stays.
      const unread = yield* w.site();
      const blind = w.bindingOf(unread, w.request());
      const waits = yield* w.propose(commits);
      w.meet({
        after: (name, nth) =>
          name === "write" && nth === count
            ? w.runner
                .append("os/pauses", w.request(), { type: "t" + draw.word, body: { id: draw.id } })
                .pipe(Effect.orDie, Effect.asVoid)
            : Effect.void,
      });
      expect(pending(yield* Effect.exit(w.publish(blind, waits)))).toBe(true);
      expect(w.sends()).toBe(count);
      w.meet({});
      expect(pending(yield* Effect.exit(w.publish(blind, waits)))).toBe(true);
      expect(w.calls()).not.toContain("opener");
      expect(yield* openings(w, blind)).toEqual([]);
      expect(yield* w.causeOf(blind)).toBe(undefined);
      expect(yield* w.changesOf(unread.branch)).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "P15 a paused job still learns the result of an open it already sent",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      for (const whose of ["its own", "its parent's"] as const)
        for (const kind of ["saved", "landed", "late", "answered"] as const) {
          const parent = yield* w.site();
          const at = yield* w.site(parent);
          const b = w.bindingOf(at, w.request());
          const asked = yield* w.propose(chain.commits);
          w.meet(
            kind === "landed" || kind === "late"
              ? { lose: { at: count, how: kind } }
              : {
                  before: (name) =>
                    kind === "saved" && name === "change" ? Effect.die("killed") : Effect.void,
                },
          );
          const first = yield* Effect.exit(w.publish(b, asked));
          expect(pending(first)).toBe(kind !== "answered");
          yield* w.hold("pause", whose === "its own" ? at : parent);
          w.meet({});
          if (kind === "late") {
            expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
            yield* w.arrive;
          }
          const answer = yield* w.publish(b, asked);
          yield* whole(w, at, chain, answer);
          expect(w.sends()).toBe(0);
          expect(yield* openings(w, b)).toHaveLength(1);
          if (Exit.isSuccess(first)) expect(answer).toEqual(first.value);
        }
    }),
  depth,
);

it.effect.prop(
  "P17 a process that goes down before any write leaves its publish unsettled, and it is published once when the process is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      for (let landed = 0; landed <= count + 1; landed++) {
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        const asked = yield* w.propose(chain.commits);
        const { fall, rise } = at.process;
        if (landed === 0) yield* fall;
        w.meet({
          after: (name, nth) =>
            (name === "write" && nth === landed) || (name === "open" && landed === count + 1)
              ? Effect.orDie(Effect.asVoid(fall))
              : Effect.void,
        });
        const first = yield* Effect.exit(w.publish(b, asked));
        expect(w.sends()).toBe(landed);
        // With every write done, only reads are left, and the answer is known at once.
        expect(pending(first)).toBe(landed <= count);
        w.meet({});
        if (landed <= count)
          for (let again = 0; again < 2; again++)
            expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
        expect(w.sends()).toBe(0);
        yield* rise;
        yield* whole(w, at, chain, yield* w.settle(b, asked));
        expect(yield* openings(w, b)).toHaveLength(1);
      }
      // Down and without access is still down. Access is judged when the process is back.
      const at = yield* w.site();
      const b = w.bindingOf(at, w.request());
      const asked = yield* w.propose(chain.commits);
      yield* at.process.fall;
      yield* w.grant(w.room, "user", w.them, "Delete");
      w.meet({});
      expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
      yield* at.process.rise;
      expect(yield* w.publish(b, asked)).toEqual(refused("denied"));
      expect(w.sends()).toBe(0);
    }),
  depth,
);

it.effect.prop(
  "P18 a process that is gone for good between two writes leaves a record of each commit it put on the branch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const count = chain.commits.length;
      for (const how of ["its reply came", "its reply was lost"] as const)
        for (let landed = 1; landed <= count; landed++) {
          const at = yield* w.site();
          const b = w.bindingOf(at, w.request());
          const asked = yield* w.propose(chain.commits);
          const { fall, stop, release } = at.process;
          w.meet({
            after: (name, nth) =>
              name === "write" && nth === landed ? Effect.orDie(Effect.asVoid(fall)) : Effect.void,
            ...(how === "its reply was lost" ? { lose: { at: landed - 1, how: "landed" } } : {}),
          });
          expect(pending(yield* Effect.exit(w.publish(b, asked)))).toBe(true);
          yield* stop;
          yield* release;
          const ids = yield* w.holds(at.branch, {
            commits: chain.commits.slice(0, landed),
            after: chain.after.slice(0, landed),
          });
          expect(ids).toHaveLength(landed);
          const mine = Effect.fnUntraced(function* (stream: string, type: string) {
            const rows = yield* w.rowsOf(stream);
            return rows.flatMap((row) =>
              row.type === type &&
              Schema.is(Schema.Struct({ request: Schema.Literal(b.request) }))(row.body)
                ? [row.body]
                : [],
            );
          });
          // What it asked for, then each write with the commit it went on, saved before the write was sent.
          expect(yield* mine(outcomes, "asked")).toMatchObject([
            { name: at.name, id: at.id, branch: at.branch, job: asked.job },
          ]);
          const parents = [w.root, ...ids].slice(0, landed);
          expect(yield* mine(attempts, "decision")).toMatchObject(
            parents.map((parent) => ({ branch: at.branch, parent, push: "allowed" })),
          );
          const known = how === "its reply came" ? ids : ids.slice(0, -1);
          expect(yield* mine(outcomes, "settled")).toMatchObject(
            known.map((commit, n) => ({ step: n + 1, commit })),
          );
        }
    }),
  depth,
);

/** Every row a publish may write: its own, and those of its commits. */
const written = (w: World) => Effect.all([w.rowsOf(attempts), w.rowsOf(outcomes)]);

it.effect.prop(
  "P16 a request that arrives when its job is paused or its sender lost room use writes nothing until it may, and an answered one does nothing again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const chain = w.chain();
      const nothing = Effect.fnUntraced(function* (at: Site) {
        expect(w.sends()).toBe(0);
        expect(yield* w.headOf(at.branch)).toBe(undefined);
        expect(yield* w.changesOf(at.branch)).toEqual([]);
      });
      for (const met of ["its own pause", "its parent's pause", "lost room use"] as const)
        for (const before of ["never received", "answered"] as const) {
          const parent = yield* w.site();
          const at = yield* w.site(parent);
          const holder = met === "its own pause" ? at : parent;
          const b = w.bindingOf(at, w.request());
          const asked = yield* w.propose(chain.commits);
          w.meet({});
          const saved = before === "answered" ? yield* w.publish(b, asked) : undefined;
          // All of it comes before this arrival, not during it.
          yield* met === "lost room use"
            ? w.grant(w.room, "user", w.them, "Delete")
            : w.hold("pause", holder);
          const parked = yield* Deferred.make<void>();
          w.meet({ parked: Deferred.succeed(parked, undefined) });
          if (saved) {
            const rows = yield* written(w);
            const again = yield* Effect.exit(w.publish(b, asked));
            expect(w.calls().filter((name) => name !== "ledger")).toEqual([]);
            expect(yield* written(w)).toEqual(rows);
            yield* whole(w, at, chain, saved);
            // Who may still be given the answer is for the caller to settle, so only a paused job's is looked at.
            if (met !== "lost room use") expect(again).toEqual(Exit.succeed(saved));
          } else if (met === "lost room use") {
            expect(yield* w.publish(b, asked)).toEqual(refused("denied"));
            yield* nothing(at);
          } else {
            const task = yield* Effect.forkChild(w.publish(b, asked));
            yield* Deferred.await(parked).pipe(Effect.raceFirst(Fiber.join(task)));
            expect(yield* Deferred.isDone(parked)).toBe(true);
            yield* Effect.repeat(Effect.yieldNow, { times: 10 });
            yield* nothing(at);
            yield* w.hold("resume", holder);
            yield* whole(w, at, chain, yield* Fiber.join(task));
          }
          if (met === "lost room use") yield* w.grant(w.room, "user");
        }
    }),
  depth,
);
