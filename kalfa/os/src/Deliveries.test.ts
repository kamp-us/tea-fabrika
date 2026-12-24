import { expect, it } from "@effect/vitest";
import { ChangeRequest, Errors, HostCommit, Read, RefRule, RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { ProjectId } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Exit, Option, Redacted, Result, Schema } from "effect";

import { ciPaths } from "./BranchSettings.ts";
import {
  account,
  ci,
  depth,
  draws,
  landed,
  need,
  pending,
  proof,
  queued,
  reasonOf,
  review,
  robot,
  rule,
  stranger,
  stream,
  waiting,
  world,
} from "./Deliveries.test-support.ts";
import { Deliveries, type Look, Publications } from "./index.ts";

const other = (commit: CommitId, merged: boolean) => ({ _tag: "other", commit, merged });
const permission = { _tag: "permission" };
/** The change's first commit is patch set 1. Each push after it is the next one. */
const replaced = (commit: CommitId, patchSet = 2) => ({
  _tag: "replaced",
  commit,
  change: expect.any(Number),
  patchSet,
});
const conflict = { _tag: "failed", why: "conflict" };
type World = Effect.Success<ReturnType<typeof world>>;
type Site = Effect.Success<ReturnType<World["site"]>>;
const allowed = Effect.fnUntraced(function* (w: World, ...files: Parameters<World["site"]>) {
  const at = yield* w.site(...files);
  yield* w.approve(at.change, at.c1);
  return at;
});
/** Looks again and again with nothing in the way, and lets the host merge between two looks, until the delivery stands still. */
const settle = Effect.fnUntraced(function* (w: World, b: ReturnType<World["bindingOf"]>) {
  w.meet({});
  const seen: Look[] = [];
  for (let n = 0; n < 4; n++) {
    seen.push(yield* w.look(b));
    if (seen.at(-1)?._tag === "landed") break;
    yield* w.merge;
  }
  return seen.at(-1)!;
});
const refused = new Errors.HostRefused({ reason: "denied" });
const lost = new Errors.WriteMayHaveApplied({ cause: Redacted.make("private") });

// Plants: drop the program's name, the standing, or the row from `admit`, each in turn; pick `BranchWrites`' row by its subject alone.
it.effect.prop(
  "P1 only the live deliver process of a reviewed queuer row makes a request, and that row lets no program push",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at);
      const changer = yield* w.start(
        Process.Name.make("changer"),
        yield* w.resolve("", "changerequest"),
      );
      const rows: readonly (typeof b.relationships)[] = [
        [],
        [{ ...w.row, object: "queue:other/repository" }],
        [{ ...w.row, subject: "program:fabrika/changerequest" }],
        [{ ...w.row, relation: "pusher", object: `branches:${w.repository}/**` }],
      ];
      w.meet({});
      for (const relationships of rows)
        expect(yield* w.look({ ...b, relationships })).toEqual(waiting(permission));
      const { entry, name, id } = changer;
      const wrong: Record<string, Partial<typeof b>> = {
        "another program": { entry, name, id, relationships: [w.row, ...rows[2]!] },
        "another version": { entry: { ...b.entry, version: entry.version } },
        "another computer": { computer: Process.Place.make("x" + w.computer) },
        "another room": { room: "public" },
        "another process": { id: changer.id },
      };
      for (const [what, over] of Object.entries(wrong))
        expect(yield* reasonOf(w.look({ ...b, ...over })), what).toBe("denied");
      expect(w.sends()).toBe(0);
      expect(yield* w.tries).toBe(0);
      const ended = yield* allowed(w);
      yield* ended.job.stop;
      expect(yield* reasonOf(w.look(w.bindingOf(ended)))).toBe("denied");
      expect(w.sends()).toBe(0);
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      expect(w.sends()).toBe(1);

      const queuer = { ...w.row, subject: "program:fabrika/changerequest" } as const;
      const ask = {
        ...w.ask,
        on: new HostCommit.NewBranch({ branch: w.target, parent: w.base }),
      };
      const push = (relationships: typeof b.relationships) =>
        Effect.result(w.run(ask, { ...w.binding(), relationships }));
      expect(Result.isSuccess(yield* push([queuer]))).toBe(false);
      expect(Result.isSuccess(yield* push([queuer, ...w.binding().relationships]))).toBe(true);
    }),
  depth,
);

// Plant: keep the first answer of `admit` for the process and use it again.
it.effect.prop(
  "P2 a right taken away counts at the next request, in a project opened again too",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const first = yield* allowed(w);
      expect(yield* w.look(w.bindingOf(first))).toEqual(queued(first.c1));
      const next = yield* w.commit([first.c1], { more: "more\n" });
      yield* w.merge;
      const again = { ...(yield* allowed(w, undefined, next)), job: first.job };
      w.meet({});
      expect(yield* w.look(w.bindingOf(again, "ready", { relationships: [] }))).toEqual(
        waiting(permission),
      );
      yield* w.lose;
      expect(pending(yield* Effect.exit(w.look(w.bindingOf(again))))).toBe(true);
      expect(w.sends()).toBe(0);
      yield* w.regain;
      expect(yield* w.look(w.bindingOf(again))).toEqual(queued(again.c1));
    }),
  depth,
);

// Plant: leave the stream off the list in `Writers.ts`.
it.effect.prop(
  "P4 a client cannot write what a delivery saved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const row = { type: "landed", body: { _tag: "landed" } };
      const forged = w.client.append(stream, EntryId.make("forged"), row);
      expect(Exit.isFailure(yield* Effect.exit(forged))).toBe(true);
      expect(yield* w.rows).toEqual([]);
    }),
  depth,
);

// Plants: save the try after the request is sent, or never; show an entry as landed.
it.effect.prop(
  "D1 a kill at any call, with or without a lost reply, leaves one entry at most and ends landed",
  {
    ...draws,
    cut: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
  },
  ({ cut, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const clean = yield* allowed(w);
      w.meet({});
      yield* w.look(w.bindingOf(clean));
      yield* w.merge;
      const points = w.calls().length;
      expect(points).toBeGreaterThan(12);
      let cuts = 0;
      for (const lose of [undefined, "landed", "never"] as const)
        // Every sixth point, from a drawn one on: the runs together reach them all.
        for (let kill = cut; kill < points; kill += 6) {
          const at = yield* allowed(w);
          const b = w.bindingOf(at);
          const tries = yield* w.tries;
          // The try is on record before its request leaves.
          const before = (call: string) =>
            call === "send"
              ? Effect.map(w.tries, (now) => expect(now).toBe(tries + 1))
              : Effect.void;
          w.meet({ kill, before, ...(lose ? { lose } : {}) });
          if (pending(yield* Effect.exit(w.look(b)))) cuts++;
          const m1 = yield* w.merge;
          const end = yield* settle(w, b);
          expect(end._tag, `killed at ${kill}, ${lose}`).toBe("landed");
          if (m1) expect(end).toEqual(landed(m1));
          expect(w.entries(at.change)).toBe(1);
          expect(yield* w.look(b)).toEqual(end);
        }
      expect(cuts).toBeGreaterThan(3);
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: ignore `repeats`.
it.effect.prop(
  "D2 a host that promises nothing for a repeated request is never asked twice after a lost reply",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const lose of ["never", "landed"] as const) {
        const at = yield* allowed(w);
        const b = w.bindingOf(at);
        w.meet({ repeats: "unknown", lose });
        const shown = lose === "never" ? waiting(proof) : queued(at.c1);
        for (const _again of [1, 2, 3]) expect(yield* w.look(b)).toEqual(shown);
        expect(w.sends()).toBe(1);
        yield* w.dismiss(at.change);
        expect(yield* w.look(b)).toEqual(lose === "never" ? waiting(proof, review) : shown);
        yield* w.approve(at.change, at.c1);
      }
    }),
  depth,
);

// Plants: let `observe` ask; take the kind and the commit from the ask instead of the first message.
it.effect.prop(
  "D3 observe shows every state of the host and never asks, and an ask that is not its first message makes no request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const b = w.bindingOf(at, "observe");
      const see = (shown: object) => Effect.map(w.look(b), (look) => expect(look).toEqual(shown));
      w.meet({});
      yield* see(waiting(review));
      yield* w.approve(at.change, at.c1);
      yield* see(waiting());
      const ready = { _tag: "ready", data: { commit: at.c1 } };
      const elsewhere = { _tag: "observe", data: { commit: w.root } };
      for (const ask of [ready, elsewhere, { _tag: "observe" }, null])
        expect(yield* reasonOf(w.look(b, ask))).toBe("invalid");
      for (const ask of [b.message, { ...ready, data: { commit: w.root } }])
        expect(yield* reasonOf(w.look(w.bindingOf(at), ask))).toBe("invalid");
      yield* w.enqueue(at.change, at.c1);
      yield* see(queued(at.c1));
      const m1 = yield* w.merge;
      yield* see(landed(m1));
      expect(w.sends()).toBe(0);
      expect(yield* w.tries).toBe(0);
      // It began after the merge, and a later push has moved the branch on.
      const late = yield* allowed(w);
      yield* w.enqueue(late.change, late.c1);
      const m2 = yield* w.merge;
      yield* w.push(late.source, yield* w.commit([late.c1], { late: "late\n" }));
      expect(yield* w.look(w.bindingOf(late, "observe"))).toEqual(landed(m2));
      expect(yield* w.look(w.bindingOf(late))).toEqual(landed(m2));
      expect(w.sends()).toBe(0);
    }),
  depth,
);

/** What can stand between a delivery and its request, and how it is undone. */
const obstacles = (w: World, at: Site) => ({
  pause: { on: w.hold("pause", at.job), off: w.hold("resume", at.job), over: {} },
  access: { on: w.lose, off: w.regain, over: {} },
  row: { on: Effect.void, off: Effect.void, over: { relationships: [] } },
  hold: { on: Effect.orDie(at.job.fall), off: Effect.orDie(at.job.rise), over: {} },
});
const all = ["pause", "access", "row", "hold"] as const;

// Plants: check the pause, the access, the row or the standing outside the transaction that saves the try; wait for a pause to end
// inside it, then send on the old reading.
it.effect.prop(
  "D4 D8 D10 D11 a pause, lost access, a missing row or a held process stops a first request and every later one, and one is made after",
  {
    ...draws,
    turn: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))),
  },
  ({ turn, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const what of all) {
        // It is in the way before the first arrival, after a wait for a review, or after a try whose request never arrived.
        for (const when of ["first", "review", "try"] as const) {
          const name = what + " at " + when;
          const at = yield* w.site();
          const b = w.bindingOf(at);
          const { on, off, over } = obstacles(w, at)[what];
          w.meet({ lose: "never" });
          if (when !== "first") expect(yield* w.look(b), name).toEqual(waiting(review));
          if (when === "try") {
            yield* w.approve(at.change, at.c1);
            expect(yield* w.look(b), name).toEqual(waiting(proof));
            expect(w.sends()).toBe(1);
          }
          const tries = yield* w.tries;
          w.meet({});
          // The last approval comes before or after what is in the way.
          if (when !== "try" && turn % 2 === 0) yield* w.approve(at.change, at.c1);
          yield* on;
          if (when !== "try" && turn % 2 === 1) yield* w.approve(at.change, at.c1);
          for (const _again of [1, 2]) {
            const exit = yield* Effect.exit(w.look({ ...b, ...over }));
            if (what === "row")
              expect(Exit.getSuccess(exit), name).toEqual(
                Option.some(waiting(...(when === "try" ? [proof] : []), permission)),
              );
            else expect(pending(exit), name).toBe(true);
          }
          expect(w.sends(), name).toBe(0);
          expect(yield* w.tries, name).toBe(tries);
          // A review taken back meanwhile counts: nothing judged before is sent after.
          yield* w.dismiss(at.change);
          yield* off;
          expect(yield* w.look(b), name).toEqual(
            waiting(...(when === "try" ? [proof] : []), review),
          );
          expect(w.sends(), name).toBe(0);
          yield* w.approve(at.change, at.c1);
          expect(yield* w.look(b), name).toEqual(queued(at.c1));
          expect(w.sends(), name).toBe(1);
          expect(w.entries(at.change), name).toBe(1);
        }
        // Between the reading and the transaction.
        const at = yield* allowed(w);
        const { on, off } = obstacles(w, at)[what];
        if (what === "row") continue;
        w.meet({ before: (call) => (call === "writer" ? on : Effect.void) });
        expect(pending(yield* Effect.exit(w.look(w.bindingOf(at)))), what).toBe(true);
        expect(w.sends(), what).toBe(0);
        yield* off;
      }
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: ask about access before the saved try is looked at; forget the landed row.
it.effect.prop(
  "D4 D11 what became of a sent request is saved whoever may still hear it, with no new request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const what of ["access", "pause", "hold"] as const) {
        const at = yield* allowed(w);
        const b = w.bindingOf(at);
        const { on, off } = obstacles(w, at)[what];
        w.meet({ lose: "landed" });
        yield* w.look(b);
        yield* on;
        const m1 = yield* w.merge;
        w.meet({});
        expect(yield* w.look(b), what).toEqual(landed(m1));
        const saved = yield* w.rows;
        yield* off;
        w.meet({});
        expect(yield* w.look(b), what).toEqual(landed(m1));
        // The saved result alone answers, and the host is not read again.
        expect(w.calls()).toEqual(["ledger"]);
        expect(yield* w.rows).toEqual(saved);
      }
    }),
  depth,
);

// Plants: compare the ids of c1 and the merge; take a merge that is on no branch.
it.effect.prop(
  "D5 only a merge on the target with exactly the files of c1 merged there is landed, whoever made it and however",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const lines = Array.from({ length: 12 }, () => "same\n");
      const text = (at?: number) =>
        lines.flatMap((line, n) => (n === at ? ["new\n", line] : [line])).join("");
      const base = yield* w.commit([w.root], { list: text(), old: "old\n" });
      yield* w.push(w.main, base);
      const file = ".github/one.yaml";
      const change = { [file]: "on: push\n", list: text(2) };
      const c1 = yield* w.commit([base], change);
      const at = yield* allowed(w, undefined, c1);
      const moved = yield* w.commit([base], { elsewhere: "elsewhere\n" });
      const made = {
        merge: [yield* w.commit([moved, c1], change), true],
        squash: [yield* w.commit([moved], change), true],
        "one more file": [yield* w.commit([moved, c1], { ...change, more: "more\n" }), false],
        "one file less": [yield* w.commit([moved, c1], { [file]: "on: push\n" }), false],
        "one line elsewhere": [yield* w.commit([moved, c1], { ...change, list: text(8) }), false],
      } as const;
      let head = base;
      const point = Effect.fnUntraced(function* (to: CommitId) {
        yield* w.git
          .moveRef({ ref: Ref.toRef(w.main), from: Option.some(head), to })
          .pipe(Effect.orDie);
        head = to;
      });
      let serial = 0;
      const see = (as: CommitId, of: Option.Option<CommitId>) => {
        w.meet({
          over: (hosts) => ({
            place: (id) =>
              Effect.map(
                hosts.place(id),
                Option.map((place) => ({
                  waiting: Option.none(),
                  merged: of,
                  change: new ChangeRequest.Merged({
                    ...place.change,
                    _tag: "Merged",
                    mergedAs: as,
                  }),
                })),
              ),
          }),
        });
        return w.look(w.bindingOf(at, "ready", { request: EntryId.make("seen" + ++serial) }));
      };
      for (const [name, [as, whole]] of Object.entries(made))
        for (const of of [Option.some(c1), Option.none<CommitId>()]) {
          const unproved = Option.isSome(of) ? { ...queued(c1), missing: [proof] } : waiting(proof);
          yield* point(moved);
          expect(yield* see(as, of), name + ", not on the target").toEqual(unproved);
          yield* point(as);
          expect(yield* see(as, of), name).toEqual(whole ? landed(as) : unproved);
          // The same files under another commit's name are not this delivery's.
          expect(yield* see(as, Option.some(base)), name).toEqual(waiting(other(base, true)));
        }
      expect(w.sends()).toBe(0);
    }),
  depth,
);

// Plant: rebuild the merge on the target's newest commit instead of on the merge's own first parent.
it.effect.prop(
  "D5b every merge the host makes itself of an entry for c1 is landed",
  {
    ...draws,
    flags: Arbitrary.array(Arbitrary.schema(Schema.Boolean), { minLength: 4, maxLength: 4 }),
  },
  ({ flags, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const turn of [0, 1, 2, 3]) {
        const [moves, joins, deletes, later] = flags.map((flag, n) => flag !== (n === turn));
        const start = (yield* w.headOf(w.main))!;
        const file = `.github/s${turn}.yaml`;
        let c1 = yield* w.commit([start], {
          [file]: "on: push\n",
          ...(deletes ? { README: undefined } : {}),
        });
        if (deletes) yield* w.push(w.main, yield* w.commit([start], { README: undefined }));
        if (moves)
          yield* w.push(
            w.main,
            yield* w.commit([(yield* w.headOf(w.main))!], { ["moved" + turn]: "moved\n" }),
          );
        if (joins)
          c1 = yield* w.commit([c1, (yield* w.headOf(w.main))!], {
            ...(moves ? { ["moved" + turn]: "moved\n" } : {}),
            ["joined" + turn]: "joined\n",
          });
        const at = yield* allowed(w, undefined, c1);
        const b = w.bindingOf(at);
        w.meet({});
        expect(yield* w.look(b)).toEqual(queued(c1));
        const m1 = yield* w.merge;
        expect(m1).toBeDefined();
        if (later) yield* w.push(w.main, yield* w.commit([m1!], { ["later" + turn]: "later\n" }));
        expect(yield* w.look(b)).toEqual(landed(m1));
        yield* w.push(w.main, yield* w.commit([(yield* w.headOf(w.main))!], { README: "back\n" }));
      }
    }),
  depth,
);

// Plants: read `AlreadyQueued` as ours whatever commit it names; compare the files before the commit the host merged.
it.effect.prop(
  "D9 an entry or a merge of another commit is shown as that, and never as queued or landed for c1",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const c0 = yield* allowed(w);
      yield* w.enqueue(c0.change, c0.c1);
      const next = yield* w.commit([c0.c1], { again: "again\n" });
      yield* w.push(c0.source, next);
      yield* w.check(next);
      yield* w.approve(c0.change, next);
      const b = w.bindingOf({ ...c0, c1: next });
      w.meet({});
      expect(yield* w.look(b)).toEqual(waiting(other(c0.c1, false)));
      expect(w.sends()).toBe(0);
      // It is not seen at first, so the request goes out and the host says who is in the way.
      let hidden = true;
      w.meet({
        over: (hosts) => ({
          place: (id) =>
            Effect.map(
              hosts.place(id),
              Option.map((place) => {
                const shown = hidden ? { ...place, waiting: Option.none() } : place;
                hidden = false;
                return shown;
              }),
            ),
        }),
      });
      expect(yield* w.look(b)).toEqual(waiting(other(c0.c1, false)));
      expect(w.sends()).toBe(1);
      // One that a person queued for this very commit is followed.
      const mine = yield* allowed(w);
      yield* w.enqueue(mine.change, mine.c1);
      w.meet({});
      expect(yield* w.look(w.bindingOf(mine))).toEqual(queued(mine.c1));
      expect(w.sends()).toBe(0);
    }),
  depth,
);

// Plant: save the change that merged another commit as the one this delivery follows.
it.effect.prop(
  "D9 a merge of another commit is shown and not followed for good: a new change of the same commit is found later, and lands once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const kind of ["ready", "observe"] as const) {
        const old = yield* w.site();
        w.meet({});
        // The host records c1 as a patch set, and then merges a later one that does not hold it.
        yield* w.host.get(Read.Read.changeRequest(old.change)).pipe(Effect.orDie);
        const c0 = yield* w.commit([(yield* w.headOf(w.main))!], { [`c0-${old.n}`]: "c0\n" });
        yield* w.push(old.source, c0);
        yield* w.check(c0);
        yield* w.approve(old.change, c0);
        yield* w.enqueue(old.change, c0);
        expect(yield* w.merge).toBeDefined();
        const b = w.bindingOf(old, kind);
        for (const _again of [1, 2]) expect(yield* w.look(b)).toEqual(waiting(other(c0, true)));
        const next = yield* w.site(undefined, old.c1);
        yield* w.approve(next.change, old.c1);
        if (kind === "observe") {
          expect(yield* w.look(b)).toEqual(waiting());
          yield* w.enqueue(next.change, old.c1);
        }
        expect(yield* w.look(b)).toEqual(queued(old.c1));
        const m1 = yield* w.merge;
        expect(yield* w.look(b)).toEqual(landed(m1));
        expect(w.sends()).toBe(kind === "ready" ? 1 : 0);
        expect([w.entries(old.change), w.entries(next.change)]).toEqual([1, 1]);
      }
    }),
  depth,
);

const answers = (
  at: Site,
): Readonly<Record<string, readonly [Errors.QueueError, "all" | "one" | "none"]>> => ({
  NotReady: [new Errors.NotReady({ missing: [{ _tag: "commit" }] }), "all"],
  AlreadyQueued: [
    new Errors.AlreadyQueued({
      entry: new ChangeRequest.QueueEntry({ change: at.change, commit: at.c1, request: "gone" }),
    }),
    "all",
  ],
  EntryWithdrawn: [
    new Errors.EntryWithdrawn({
      entry: new ChangeRequest.QueueEntry({ change: at.change, commit: at.c1, request: "gone" }),
    }),
    "all",
  ],
  ChangeRequestEnded: [new Errors.ChangeRequestEnded({ id: at.change }), "all"],
  HostRefused: [refused, "one"],
  NoSuchChangeRequest: [new Errors.NoSuchChangeRequest({ id: at.change }), "one"],
  HostUnavailable: [new Errors.HostUnavailable({}), "none"],
  WriteMayHaveApplied: [lost, "none"],
});

// Plants: let `HostRefused` settle an earlier unanswered try; say `queued` from the reply alone.
it.effect.prop(
  "D12 each answer settles the tries it proves something about and no other, on a host with and without the promise",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const repeats of ["same", "unknown"] as const)
        for (const earlier of [false, true]) {
          const model = yield* allowed(w);
          for (const [name, [say, settles]] of Object.entries(answers(model))) {
            const at = yield* allowed(w);
            const b = w.bindingOf(at);
            const where = `${name}, ${repeats}, ${earlier ? "after a lost try" : "first"}`;
            if (earlier) {
              w.meet({ repeats, lose: "never" });
              expect(yield* w.look(b), where).toEqual(waiting(proof));
            }
            w.meet({ repeats, say });
            // A lost try is never followed by another where the host makes no promise.
            const sends = earlier && repeats === "unknown" ? 0 : 1;
            const open = sends === 0 || settles === "none" || (earlier && settles === "one");
            expect(yield* w.look(b), where).toEqual(waiting(...(open ? [proof] : [])));
            expect(w.sends(), where).toBe(sends);
            w.meet({ repeats, lose: "landed" });
            const next = yield* w.look(b);
            expect(next, where).toEqual(
              open && repeats === "unknown" ? waiting(proof) : queued(at.c1),
            );
            expect(w.entries(at.change), where).toBe(next._tag === "queued" ? 1 : 0);
          }
        }
    }),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "D12 an entry that is gone when the host is looked at again is not shown as queued, nor asked for twice without the promise",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const repeats of ["same", "unknown"] as const) {
        const at = yield* allowed(w);
        w.meet({
          repeats,
          over: (hosts) => ({
            place: (id) =>
              Effect.map(
                hosts.place(id),
                Option.map((place) => ({ ...place, waiting: Option.none() })),
              ),
          }),
        });
        const shown = waiting(...(repeats === "same" ? [] : [proof]));
        expect(yield* w.look(w.bindingOf(at)), repeats).toEqual(shown);
        expect(yield* w.look(w.bindingOf(at)), repeats).toEqual(shown);
        expect(w.sends(), repeats).toBe(repeats === "same" ? 2 : 1);
        expect(w.entries(at.change)).toBe(1);
      }
    }),
  depth,
);

// Plants: read the merged entry before the change; take the change's newest commit as the merged one.
it.effect.prop(
  "D13 a merge between any two reads of a look, and a push beside it, never hides the merge or names another commit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      // The entry is there from the start, or comes and merges between the same two reads. It is ours, or of a later commit with our files.
      for (const late of [false, true])
        for (const ours of late ? [true, false] : [true])
          for (const [read, side] of [
            ["entry", "before"],
            ["entry", "after"],
            ["change", "before"],
            ["change", "after"],
          ] as const) {
            const at = yield* allowed(w);
            const queue = ours ? at.c1 : yield* w.commit([at.c1], {});
            const later = yield* w.commit([queue], { [`later${at.n}`]: "later\n" });
            const b = w.bindingOf(at, "observe");
            // The first look finds the change, so each later one reads its place.
            w.meet({});
            yield* w.look(b);
            if (!late) yield* w.enqueue(at.change, queue);
            let m1: CommitId | undefined;
            const step = Effect.gen(function* () {
              // The push comes with its merge: one that a look sees first has ended this delivery already.
              if (!ours) {
                yield* w.push(at.source, queue);
                yield* w.check(queue);
                yield* w.approve(at.change, queue);
              }
              if (late) yield* w.enqueue(at.change, queue);
              m1 = yield* w.merge;
            });
            const before = yield* w.look(b);
            w.meet({
              newest: later,
              [side]: (call: string, nth: number) =>
                call === read && nth === 1 ? step : Effect.void,
            });
            const name = `${side} ${read}, ${late ? "late" : "early"}, ${ours ? "ours" : "other"}`;
            const after = ours ? landed : () => replaced(queue);
            const shown = yield* w.look(b);
            expect(m1, name).toBeDefined();
            // A look that read the change before its merge shows what was true then.
            const past = read === "change" && side === "after";
            expect(shown, name).toEqual(past ? before : after(m1));
            expect(yield* w.look(b), name).toEqual(after(m1));
            // One that never followed this change shows the merge and waits: another change may still hold c1.
            expect(yield* w.look(w.bindingOf(at)), name).toEqual(
              ours ? landed(m1) : waiting(other(queue, true)),
            );
            expect(w.sends(), name).toBe(0);
          }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: fall back to the change's own paths when there is no merged tree.
it.effect.prop(
  "D14 a host that gives no merged tree makes every change wait, and a conflict is shown as one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      w.meet({
        over: () => ({ landing: () => Effect.succeed({ conflicts: false, paths: Option.none() }) }),
      });
      expect(yield* w.look(w.bindingOf(at))).toEqual(waiting({ _tag: "rule", paths: [] }));
      const clash = yield* allowed(w, { README: "mine\n" });
      yield* w.push(w.main, yield* w.commit([w.root], { README: "theirs\n" }));
      expect(w.sends()).toBe(0);
      w.meet({});
      expect(yield* w.look(w.bindingOf(clash))).toEqual(conflict);
      expect(w.sends()).toBe(0);
      expect(yield* w.look(w.bindingOf(at))).toEqual(queued(at.c1));
    }),
  depth,
);

// Plants: give no CI list to `missing`; take the list from the binding alone.
it.effect.prop(
  "R1 R2 a host rule that asks no listed person for a CI path waits as `rule`, and no setting takes `.github/**` off the list",
  { ...draws, added: Arbitrary.array(Arbitrary.schema(RefRule.Pattern), { maxLength: 4 }) },
  ({ added, ...draw }) =>
    Effect.gen(function* () {
      expect(ciPaths(added)).toEqual([".github/**", ...added]);
      const w = yield* world(draw);
      const loose: readonly (readonly RefRule.Need[])[] = [
        [],
        [{ ...need, person: false }],
        [{ ...need, approvals: 0 }],
        [{ ...need, from: "any" }],
      ];
      const settings = "app/settings.toml";
      for (const file of [".github/one.yaml", settings]) {
        const at = yield* allowed(w, { [file]: "text\n" });
        yield* w.approve(at.change, at.c1, robot);
        yield* w.approve(at.change, at.c1, stranger);
        const b = w.bindingOf(at, "ready", { ci: [...added, settings] });
        w.meet({});
        for (const needs of loose) {
          const paths = needs.map((each) => ({ ...each, paths: [file] as const }));
          yield* w.setRule({ checks: [ci], needs: paths });
          const look = yield* w.look(b);
          expect(look).toMatchObject({ missing: [{ _tag: "rule", paths: [file] }] });
        }
        yield* w.setRule({ checks: [ci], needs: [{ ...need, paths: [".github/**", settings] }] });
        yield* w.dismiss(at.change);
        const asks = { ...review, paths: [".github/**", settings] };
        expect(yield* w.look(b)).toEqual(waiting(asks));
        expect(w.sends()).toBe(0);
        yield* w.approve(at.change, at.c1);
        expect(yield* w.look(b)).toEqual(queued(at.c1));
        expect(w.sends()).toBe(1);
        yield* w.setRule(rule);
      }
    }),
  depth,
);

// Plant: leave the look as it is.
it.effect.prop(
  "D15 a look fits the limit it is given, says how much it left out, and a merge is told whatever the limit",
  {
    ...draws,
    files: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 60 }))),
  },
  ({ files, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const paths = Array.from(
        { length: files },
        (_, n) => `.github/${"long".repeat(20)}/${n}.yaml`,
      );
      const at = yield* allowed(w, Object.fromEntries(paths.map((path) => [path, path])));
      const many = Array.from({ length: files }, (_, n) => ({
        ...need,
        paths: [`.github/*/${n}.yaml`] as const,
        from: [account(50 + n, "p").id] as const,
      }));
      for (const needs of [[], many]) {
        yield* w.setRule({ checks: [ci], needs });
        const named = needs.length > 0 ? needs.length : files;
        for (const most of [50, 200, 1000, 5000, 1_000_000]) {
          w.meet({});
          const look = yield* w.look(w.bindingOf(at, "ready", { most }));
          if (look._tag !== "waiting") return expect(look._tag).toBe("waiting");
          expect(JSON.stringify(look.missing).length).toBeLessThanOrEqual(Math.min(most, 10_000));
          const left = look.missing.flatMap((each) => ("paths" in each ? each.paths : []));
          expect(left.length + look.more).toBe(named);
          if (most > 100_000 && files < 50) expect(look.more).toBe(0);
        }
        expect(w.sends()).toBe(0);
      }
      yield* w.setRule(rule);
      const b = w.bindingOf(at, "ready", { most: 1 });
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      expect(yield* settle(w, b)).toMatchObject({ _tag: "landed" });
    }),
  depth,
);

// Plant: take the request id from the try's number.
it.effect.prop(
  "D1 every try of one delivery asks under one name, and no two deliveries share it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const names = new Set<string | undefined>();
      for (const request of ["one", "two"]) {
        const b = w.bindingOf(at, "ready", { request: EntryId.make(request) });
        w.meet({ lose: "never" });
        for (const _again of [1, 2, 3]) expect(yield* w.look(b)).toEqual(waiting(proof));
      }
      const Asked = Schema.Struct({ request: Schema.String, ask: Schema.String });
      const asked = (yield* w.rows)
        .filter(({ type }) => type === "asked")
        .map(({ body }) => Schema.decodeUnknownSync(Asked)(body));
      expect(asked).toHaveLength(6);
      for (const { request, ask } of asked) names.add(request + ask);
      expect(names.size).toBe(2);
      expect(new Set(asked.map(({ ask }) => ask)).size).toBe(2);
      w.meet({});
      yield* w.look(w.bindingOf(at, "ready", { request: EntryId.make("two") }));
      expect(yield* w.requestOf(at.change)).toBe(asked.at(-1)!.ask);
    }),
  depth,
);

// Plants: stop at the live changes; take any merged change that holds the commit; read a list that is too long as an empty one.
it.effect.prop(
  "D5 a merge of c1 made before the first look is found beside every other change that holds c1, and a list that cannot be read says nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const kind of ["observe", "ready"] as const)
        for (const others of ["live", "merged"] as const) {
          const one = yield* allowed(w);
          // Every change here began at c1, and all but one were pushed on.
          const more = [];
          for (const _each of [1, 2]) more.push(yield* w.site(undefined, one.c1));
          for (const { source, change, n } of more) {
            const next = yield* w.commit([one.c1], { ["next" + n]: "next\n" });
            yield* w.push(source, next);
            yield* w.check(next);
            yield* w.approve(change, next);
            yield* w.host.get(Read.Read.changeRequest(change));
            if (others === "merged") {
              yield* w.enqueue(change, next);
              expect(yield* w.merge).toBeDefined();
            }
          }
          const b = w.bindingOf(one, kind);
          yield* w.enqueue(one.change, one.c1);
          const m1 = yield* w.merge;
          expect(m1).toBeDefined();
          const long = new Errors.TooMany({ most: 1 });
          w.meet({
            over: (hosts) => ({
              holding: (path, commit, states) =>
                states === "merged" ? Effect.fail(long) : hosts.holding(path, commit, states),
            }),
          });
          expect(pending(yield* Effect.exit(w.look(b)))).toBe(true);
          w.meet({});
          expect(yield* w.look(b), `${kind} beside ${others}`).toEqual(landed(m1));
          expect(w.sends()).toBe(0);
        }
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: show an entry for c1 as queued whatever the change's newest commit is; leave the entry in the queue.
it.effect.prop(
  "D9 a push after our own entry shows that c1 was replaced and takes the entry out, and undone it is not queued again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at);
      w.meet({});
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      const next = yield* w.commit([at.c1], { next: "next\n" });
      yield* w.push(at.source, next);
      // Decision 3514, ruling 2: a new commit after `ready` takes the change out, and only a new `ready` puts it back.
      expect(yield* w.look(b)).toEqual(replaced(next));
      expect(yield* w.merge).toBeUndefined();
      expect(yield* w.look(b)).toEqual(replaced(next));
      yield* w.push(at.source, at.c1);
      expect(yield* w.look(b)).toEqual(replaced(next));
      expect(yield* w.requestOf(at.change)).toBeUndefined();
      expect(yield* w.merge).toBeUndefined();
      expect(w.sends()).toBe(1);
    }),
  depth,
);

// Plant: keep a landing though its target moved.
it.effect.prop(
  "D14 one host that stays open judges again once the target moved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site({ README: "mine\n", ".github/one.yaml": "on: push\n" });
      const b = w.bindingOf(at);
      w.meet({});
      const kept = w.hosts();
      for (const _again of [1, 2])
        expect(yield* w.look(b, b.message, kept)).toEqual(waiting(review));
      yield* w.push(w.main, yield* w.commit([w.root], { README: "theirs\n" }));
      yield* w.approve(at.change, at.c1);
      // The end is told at the first look that finds the conflict, and a later move of the target does not take it back. The repair starts
      // from it (decision 3514, `failed { why }`).
      expect(yield* w.look(b, b.message, kept)).toEqual(conflict);
      expect(w.sends()).toBe(0);
    }),
  depth,
);

// Plant: let a second look send on what it read before the first one saved its try.
it.effect.prop(
  "D1 of two looks at once one sends, also where the host promises nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const repeats of ["same", "unknown"] as const) {
        const at = yield* allowed(w);
        const b = w.bindingOf(at);
        let first: unknown;
        let sends = 0;
        const inner = Effect.gen(function* () {
          first = yield* Effect.exit(w.look(b));
          sends = w.sends();
        });
        let began = false;
        w.meet({
          repeats,
          lose: "never",
          before: (call) => {
            if (call !== "writer" || began) return Effect.void;
            began = true;
            return inner;
          },
        });
        expect(pending(yield* Effect.exit(w.look(b)))).toBe(true);
        expect(first).toEqual(Exit.succeed(waiting(proof)));
        expect([sends, w.sends()]).toEqual([1, 1]);
      }
    }),
  depth,
);

// Plants: answer from the `found` row alone; compare the asked commit instead of the merge.
it.effect.prop(
  "V7 the change of a merge and the commit that was asked for are read back from what its delivery saved, and nothing is for a delivery that still waits",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const waits = yield* w.site();
      const at = yield* allowed(w);
      const ask = (merged: CommitId, repository = w.repository, project = w.project) =>
        w.ledger
          .transaction((tx) => Deliveries.landed(tx, { project, repository, merged }))
          .pipe(Effect.flatMap(Effect.fromResult));
      yield* w.look(w.bindingOf(waits));
      const end = yield* settle(w, w.bindingOf(at));
      if (end._tag !== "landed") return yield* Effect.die(end);
      const landed = Option.some({ change: at.change.number, commit: at.c1 });
      expect(yield* ask(end.commit)).toEqual(landed);
      const dates = Result.getOrThrow(yield* w.ledger.transaction((tx) => Publications.dates(tx)));
      expect([at.c1, end.commit, waits.c1].map((each) => dates.has(each))).toEqual([
        true,
        true,
        false,
      ]);
      // A second delivery of the same merge names the same.
      yield* settle(w, w.bindingOf(at, "observe", { request: EntryId.make("again") }));
      expect(yield* ask(end.commit)).toEqual(landed);
      for (const other of [at.c1, waits.c1]) expect(yield* ask(other)).toEqual(Option.none());
      expect(yield* ask(end.commit, RepositoryPath.RepositoryPath.make("local/other"))).toEqual(
        Option.none(),
      );
      expect(yield* ask(end.commit, w.repository, ProjectId.make("other"))).toEqual(Option.none());
    }),
  depth,
);
