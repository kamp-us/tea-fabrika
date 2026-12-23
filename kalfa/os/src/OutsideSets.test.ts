import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { GitUnavailable, TooLarge, UnreadableCommit } from "@kalfa/git/Repository";
import { Ledger } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, Option, Result, Schema } from "effect";

import { ChangeHosts, judgeSets, Publications } from "./index.ts";
import { draws, outcomes, pending, world, write } from "./Publications.test-support.ts";

const oneOf = <const A extends readonly [string, ...string[]]>(...of: A) =>
  Arbitrary.schema(Schema.Literals(of));
const upTo = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));

/** What a person pushes by hand: a commit of their own, the branch back at a commit of ours, or a new commit with the content of one of ours that
 * has a saved row, each counted from the newest. */
const person = Arbitrary.all({
  to: oneOf("new", "ours", "ours", "ours", "copy", "copy"),
  back: upTo(4),
  /** Whether anybody reads the change right after, so that the host records where the branch is. */
  read: Arbitrary.schema(Schema.Boolean),
});
type Person = typeof person extends Arbitrary.Arbitrary<infer A> ? A : never;
const away: Person = { to: "new", back: 0, read: true };
const move = Arbitrary.all({
  kind: oneOf("own", "own", "person"),
  count: upTo(2),
  /** How a publish of ours goes: to its end, refused halfway, cut off, or with the reply of one of its writes lost. */
  how: oneOf("whole", "whole", "refused", "killed", "landed", "landed", "landed", "never", "late"),
  at: upTo(3),
  person,
  middle: Arbitrary.all({
    goes: oneOf("away and back", "drawn"),
    people: Arbitrary.array(person, { minLength: 1, maxLength: 2 }),
  }).pipe(
    Arbitrary.map(({ goes, people }): readonly Person[] =>
      goes === "drawn" ? people : [away, { ...away, to: "ours" }],
    ),
  ),
  /** When a person makes those pushes: before one of its writes, before its first look at the change, once its commits landed, or while it waits. */
  during: oneOf("never", "write", "change", "landed", "landed", "waiting", "waiting"),
  /** Who looks: nobody, or somebody whose read of the change is judged at once or only after the next move. */
  look: oneOf("none", "now", "now", "later"),
});
/** Mostly the change is open from the first move on, since a set can only come after that. Some runs then copy a commit of ours that was pushed over. */
const run = Arbitrary.all({
  opens: oneOf("yes", "yes", "copied", "drawn"),
  moves: Arbitrary.array(move, { minLength: 3, maxLength: 6 }),
}).pipe(
  Arbitrary.map(({ opens, moves: [first, second, third, ...rest] }) => {
    const whole = { kind: "own", how: "whole" } as const;
    const open = { ...first!, ...whole, during: "never" } as const;
    if (opens === "drawn") return [first!, second!, third!, ...rest];
    if (opens === "yes") return [open, second!, third!, ...rest];
    const copies = {
      ...third!,
      kind: "person",
      person: { to: "copy", back: 0, read: true },
    } as const;
    return [open, { ...second!, ...whole, during: "landed" } as const, copies, ...rest];
  }),
);
const depth = { arbitrary: { seed: 3838, runs: runsFor({ fast: 60, full: 200 }) } };

type Move = typeof move extends Arbitrary.Arbitrary<infer A> ? A : never;
type World = Effect.Success<ReturnType<typeof world>>;
type Refs = World["refs"];

/**
 * Whose each patch set is, from who moved the branch and in what order. Two kinds are ours though a person had moved the branch: the set that
 * a receipt of ours names, and one that nobody can tell from ours, which is the first set that holds a commit of ours, with no later commit of
 * ours in any set before it.
 */
const truthOf = (
  refs: Refs,
  branch: Ref.BranchName,
  change: number,
  receipts: ReadonlySet<number>,
) => {
  const under = `refs/changes/${change}/`;
  const own: CommitId[] = [];
  const sets: { readonly patchSet: number; readonly commit: CommitId; readonly isOurs: boolean }[] =
    [];
  let by = "nobody";
  for (const { ref, to, by: who } of refs)
    if (ref === Ref.toRef(branch)) {
      by = who;
      if (who === "us") own.push(to);
    } else if (ref.startsWith(under)) {
      const patchSet = Number(ref.slice(under.length));
      const at = own.indexOf(to);
      const recorded = sets.map(({ commit }) => commit);
      const isFirst = !recorded.includes(to);
      const isOurs =
        by === "us" ||
        receipts.has(patchSet) ||
        (at >= 0 && isFirst && !own.slice(at + 1).some((later) => recorded.includes(later)));
      sets.push({ patchSet, commit: to, isOurs });
    }
  return sets;
};

const Request = Schema.Struct({ request: Schema.String });
const Settled = Schema.Struct({ request: Schema.String, commit: CommitId });

// O1. https://github.com/kamp-us/tea-fabrika/issues/3838. A set that is judged the same at every look is told once by whoever tells the new ones.
// Plants: take the first set of our commit as ours, whatever came before it; judge by the commit alone; judge while a request runs; skip the
// compare for a commit with no row; compare for a step that has a saved commit and took one send.
it.effect.prop(
  "O1 over any mix of own publishes, whole, cut short or with a lost reply, and of pushes by hand, before, during and after them: a look while one of our requests has no answer judges nothing, and any other look says of each set whether we made it, in the host's order",
  { ...draws, run },
  ({ run: moves, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const { project, repository } = w;
      const receipts = new Set<number>();
      /** Our commits with a saved row that took one send each. After a lost reply nobody can tell a copy from the commit it lost. */
      const once = new Set<CommitId>();
      let change: number | undefined;
      let head: CommitId | null = null;
      let stopped = false;
      let waiting: Effect.Effect<void> | undefined;
      let later: Effect.Effect<void> | undefined;
      let texts = 0;

      /** Reads the sets, and gives the look at whose they are, which may come later. */
      const look = Effect.gen(function* () {
        const opened = w.refs.find(({ ref }) => ref.startsWith("refs/changes/"));
        if (!opened) return Effect.void;
        const id = w.idOf(Number(opened.ref.split("/")[2]));
        const read = yield* w.looking(ChangeHosts.use((hosts) => hosts.patchSets(id)));
        const sets = Option.getOrThrow(read);
        const who = { project, repository, branch: at.branch, writer: at.id };
        return Effect.gen(function* () {
          const rows = yield* w.rowsOf(outcomes);
          const requests = (of: string) =>
            rows
              .filter(({ type }) => type === of)
              .map(({ body }) => Schema.decodeUnknownSync(Request)(body).request);
          const answered = requests("answered");
          const isRunning = requests("asked").some((request) => !answered.includes(request));
          const truth = truthOf(w.refs, at.branch, id.number, receipts);
          expect(Option.getOrUndefined(yield* w.looking(judgeSets(who, sets)))).toEqual(
            isRunning
              ? undefined
              : truth.slice(0, sets.length).map((set) => ({ ...set, account: null })),
          );
        }).pipe(Effect.orDie);
      }).pipe(Effect.orDie);

      const pushes = ({ to, back, read }: Person) =>
        Effect.gen(function* () {
          const ours = [...new Set(w.movesOf(at.branch))].toReversed();
          const now = yield* w.headOf(at.branch);
          const saved = [...once].toReversed();
          const copied = to === "copy" ? saved[back % saved.length] : undefined;
          const made = copied
            ? yield* w.copy(copied)
            : yield* w.foreign([now ?? w.root], write("made", "theirs" + ++texts), "theirs");
          yield* w.point(at.branch, (to === "ours" && ours[back % ours.length]) || made);
          if (read) yield* Effect.flatten(look);
        });

      /** One publish of ours to its answer. What it still owes when it is cut off runs before our next one. */
      const publishes = Effect.fnUntraced(function* ({ count, how, at: point, ...one }: Move) {
        const commits = Array.from({ length: count + 1 }, () => ({
          message: "ours " + ++texts,
          edit: write("made", "ours" + texts),
        }));
        const now = yield* w.headOf(at.branch);
        const base: CommitId = head ?? w.root;
        let asked: object;
        if (change !== undefined) asked = yield* w.push(commits, change, base);
        // A branch that a person pushed is taken over where it is.
        else if (head === null && now !== undefined) {
          asked = yield* w.propose([], now);
          // From here on that commit is what our request put in the change.
          w.refs.push({ ref: Ref.toRef(at.branch), to: now, by: "us" });
        } else asked = yield* w.propose(commits, base);
        const b = w.bindingOf(at, w.request());
        const ended = (answer: Effect.Success<ReturnType<World["publish"]>>) => {
          if (answer._tag === "pushed") {
            receipts.add(answer.patchSet);
            change = answer.change;
            head = answer.commit;
          } else {
            head = answer.head ?? head;
            stopped = answer._tag === "moved" && head !== null;
          }
        };
        const middle = Effect.andThen(
          Effect.flatten(look),
          Effect.forEach(one.middle, pushes, { discard: true }),
        );
        // A push looks at the change before its first write too.
        const reading = one.during === "landed" ? "change" : one.during;
        const moment =
          one.during === "write"
            ? point + 1
            : one.during === "landed" && change !== undefined
              ? 2
              : 1;
        w.meet({
          ...(how === "refused" && { refuse: { at: point } }),
          ...(how === "killed" && { kill: point * 4 + count }),
          ...((how === "landed" || how === "never" || how === "late") && {
            lose: { at: point, how },
          }),
          before: (name, nth) =>
            (name === reading && nth === moment ? middle : Effect.void).pipe(Effect.orDie),
        });
        const exit = yield* Effect.exit(w.publish(b, asked));
        if (how === "whole" || how === "refused")
          for (const { type, body } of yield* w.rowsOf(outcomes)) {
            if (type !== "settled") continue;
            const row = Schema.decodeUnknownSync(Settled)(body);
            if (row.request === b.request) once.add(row.commit);
          }
        if (Exit.isSuccess(exit)) return ended(exit.value);
        expect(pending(exit), JSON.stringify(exit)).toBe(true);
        if (one.during === "waiting") yield* middle;
        waiting = Effect.map(w.settle(b, asked), ended).pipe(Effect.orDie);
      });

      for (const one of moves) {
        const before = later;
        later = undefined;
        if (waiting && one.kind === "own") {
          yield* waiting;
          waiting = undefined;
        }
        if (one.kind === "own" && !stopped) yield* publishes(one);
        else yield* pushes(one.person);
        if (before) yield* before;
        if (one.look === "now") yield* Effect.flatten(look);
        if (one.look === "later") later = yield* look;
      }
      if (waiting) yield* waiting;
      yield* Effect.flatten(look);
    }),
  depth,
);

// O4. Every reader of these rows takes an answered `pushed` for work of a job: the ticket's evidence, the change reader, the branch cleanup.
// Plant: save an `answered` row for an outside set.
it.effect.prop(
  "O4 an outside set leaves the project's saved rows as they were, and so what they say was pushed and whose the branch is",
  { ...draws, people: Arbitrary.array(person, { minLength: 1, maxLength: 4 }) },
  ({ people, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const { project, repository } = w;
      const asked = yield* w.propose(w.chain().commits);
      const answer = yield* w.publish(w.bindingOf(at, w.request()), asked);
      if (answer._tag !== "pushed") return yield* Effect.die(answer);
      const id = w.idOf(answer.change);
      const evidence = Effect.gen(function* () {
        const streams = yield* w.streams;
        const pushed = yield* w.looking(
          Ledger.use((log) =>
            log.transaction((tx) =>
              Publications.pushed(tx, { project, repository, change: id.number }),
            ),
          ),
        );
        const rows = yield* Effect.forEach([...streams], w.rowsOf);
        return { streams, rows, pushed, owned: yield* w.owned(id.number) };
      });
      const before = yield* evidence;
      expect(Result.getOrThrow(before.pushed).pushes.map(({ commit }) => commit)).toEqual([
        answer.commit,
      ]);
      const outside: CommitId[] = [];
      for (const { to } of people) {
        const now = yield* w.headOf(at.branch);
        const back = to === "ours" && now !== answer.commit;
        const next = back
          ? answer.commit
          : yield* w.foreign([now!], write("made", "theirs" + outside.length), "theirs");
        yield* w.point(at.branch, next);
        outside.push(next);
        const sets = yield* w.looking(ChangeHosts.use((hosts) => hosts.patchSets(id)));
        const who = { project, repository, branch: at.branch, writer: at.id };
        const judged = yield* w.looking(judgeSets(who, Option.getOrThrow(sets)));
        expect(
          Option.getOrThrow(judged)
            .filter(({ isOurs }) => !isOurs)
            .map(({ commit }) => commit),
        ).toEqual(outside);
        expect(yield* evidence).toEqual(before);
      }
    }),
  { arbitrary: { seed: 3838, runs: runsFor({ fast: 8, full: 40 }) } },
);

// O1, a commit whose text nobody can read. Plants: read each commit with no row, whether a request can have lost one or not; fail on such a
// commit; wait on it as on a host that is away; take a failed read for an outside set; judge a wrong writer's sets.
it.effect.prop(
  "O1 a person's commit that can never be read is outside, a request that meets one on its branch ends as moved, a host that is away judges nothing, and no commit is read while none of ours can be lost",
  {
    ...draws,
    /** How our second request ends: whole, moved before its first commit, or moved after a commit whose reply was lost. */
    ends: oneOf("whole", "moved", "lost"),
    unreadable: Arbitrary.array(oneOf("text", "size", "plain"), { minLength: 1, maxLength: 3 }),
  },
  ({ ends, unreadable, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const { project, repository } = w;
      const closed = new Map<CommitId, TooLarge | UnreadableCommit>();
      const git = (call: string, [id]: readonly CommitId[]) =>
        call === "readCommit" && id ? closed.get(id) : undefined;
      let theirs = 0;
      const people: CommitId[] = [];
      const pushes = Effect.fnUntraced(function* (kind: "text" | "size" | "plain") {
        const now = yield* w.headOf(at.branch);
        const id = yield* w.foreign([now!], write("made", "theirs" + ++theirs), "theirs");
        if (kind === "text") closed.set(id, new UnreadableCommit({ id, reason: "message" }));
        if (kind === "size") closed.set(id, new TooLarge({ id, most: 1 }));
        yield* w.point(at.branch, id);
        people.push(id);
      });
      const first = yield* w.publish(
        w.bindingOf(at, w.request()),
        yield* w.propose([{ message: "one", edit: write("made", "one") }]),
      );
      if (first._tag !== "pushed") return yield* Effect.die(first);
      const id = w.idOf(first.change);
      const setsOf = Effect.map(
        w.looking(ChangeHosts.use((hosts) => hosts.patchSets(id))),
        Option.getOrThrow,
      );
      const asked = yield* w.push(
        [{ message: "two", edit: write("made", "two") }],
        first.change,
        first.commit,
      );
      const b = w.bindingOf(at, w.request());
      const [head, ...rest] = unreadable;
      if (ends === "whole") expect((yield* w.publish(b, asked))._tag).toBe("pushed");
      else {
        const meets = Effect.andThen(pushes(head!), setsOf).pipe(Effect.orDie);
        w.meet({
          git,
          ...(ends === "lost" && { lose: { at: 0, how: "landed" } }),
          ...(ends === "moved" && {
            before: (name, nth) => (name === "write" && nth === 1 ? meets : Effect.void),
          }),
        });
        const exit = yield* Effect.exit(w.publish(b, asked));
        if (ends === "lost") {
          expect(pending(exit)).toBe(true);
          yield* setsOf;
          yield* meets;
          w.meet({ git });
        }
        expect(yield* w.publish(b, asked)).toMatchObject({ _tag: "moved", found: people[0] });
      }
      for (const kind of ends === "whole" ? unreadable : rest) {
        yield* pushes(kind);
        yield* setsOf;
      }
      const sets = yield* setsOf;
      const who = { project, repository, branch: at.branch, writer: at.id };
      w.meet({ git });
      const before = w.looked.length;
      const judged = Option.getOrThrow(yield* w.looking(judgeSets(who, sets)));
      expect(judged.filter(({ isOurs }) => !isOurs).map(({ commit }) => commit)).toEqual(people);
      expect(judged).toHaveLength(people.length + (ends === "moved" ? 1 : 2));
      if (ends === "whole") expect(w.looked).toHaveLength(before);
      // A host that is away has said nothing of any commit.
      const reason = { _tag: "NotStarted" } as never;
      w.meet({
        git: (call) => (call === "readCommit" ? new GitUnavailable({ reason }) : undefined),
      });
      const away = yield* Effect.exit(w.looking(judgeSets(who, sets)));
      expect(Exit.isSuccess(away)).toBe(ends === "whole");
      // A writer that asked for nothing on this branch made no set, and that is a wrong question.
      w.meet({ git });
      const other = yield* w.site();
      for (const wrong of [
        { ...who, writer: other.id },
        { ...who, branch: other.branch },
      ])
        expect(yield* Effect.flip(w.looking(judgeSets(wrong, sets)))).toMatchObject({
          _tag: "BranchRefused",
          reason: "invalid",
        });
    }),
  { arbitrary: { seed: 3838, runs: runsFor({ fast: 9, full: 40 }) } },
);
