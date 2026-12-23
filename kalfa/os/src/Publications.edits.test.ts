// A publish names the commits of an accepted edit. Here: who may name which, what is published of them, and what happens when they are gone.
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import {
  DiffTooLarge,
  Exited,
  FileTooLarge,
  GitUnavailable,
  NoSuchCommit,
  NotStarted,
  NotUtf8,
  TimedOut,
  TooLarge,
  TooMany,
  Unreadable,
  UnreadableCommit,
} from "@kalfa/git/Repository";
import { type Mode, Path } from "@kalfa/git/Tree";
import { ProjectId } from "@kalfa/identity";
import { Arbitrary, Cause, Duration, Effect, Exit, Schema, Tracer } from "effect";
import { isReadonlyArrayNonEmpty } from "effect/Array";
import { Base64 } from "effect/encoding";

import {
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
const starts = ["propose", "push"] as const;
type World = Effect.Success<ReturnType<typeof world>>;
const texts = new TextEncoder();
const content = (bytes: Uint8Array): NewCommit["edit"][string] => Base64.encode(bytes);

/** A writer that is ready for this start: a branch nobody made yet, or an open change with the commit it is on. */
const ready = Effect.fnUntraced(function* (w: World, start: (typeof starts)[number]) {
  const at = yield* w.site();
  if (start === "propose") return { at, head: null, base: w.root, change: 0, files: undefined };
  const opened = w.chain(w.seed, [[{ slot: 1, remove: false }]]);
  w.meet({});
  yield* w.publish(w.bindingOf(at, w.request()), yield* w.propose(opened.commits));
  const head = (yield* w.headOf(at.branch))!;
  const { number } = (yield* w.changesOf(at.branch))[0]!.id;
  return { at, head, base: head, change: number, files: opened.after.at(-1) };
});
interface Ready {
  readonly at: Effect.Success<ReturnType<World["site"]>>;
  readonly head: CommitId | null;
  readonly base: CommitId;
  readonly change: number;
}
/** The request itself, naming these commits by id, with nothing made or saved for it. */
const naming = (
  { head, base, change }: Ready,
  commits: readonly string[],
  of: { readonly job: string; readonly turn: string },
  title: { readonly title?: string } = { title: "title" },
) =>
  head === null
    ? { _tag: "propose", ...of, target: "main", base, ...title, description: "", commits }
    : { _tag: "push", ...of, target: "main", change, parent: head, commits };
const answers = (w: World, request: string) =>
  Effect.map(w.rowsOf(outcomes), (rows) =>
    rows.filter(
      ({ type, body }) =>
        type === "answered" && JSON.stringify(body).includes(JSON.stringify(request)),
    ),
  );

const kinds = {
  empty: new Uint8Array(),
  binary: Uint8Array.of(0, 255, 254, 10, 0, 13, 128),
  text: texts.encode("a line\r\nand \u00e9\u{1f600} with no end"),
} as const;
const names = [
  "__proto__",
  "constructor",
  "absent",
  " a b ",
  "-dash",
  "tab\there",
  "\u00e9/*?",
  "x\ny",
];
const file = Schema.Struct({
  name: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: names.length - 1 })),
  kind: Schema.Literals(["empty", "binary", "text"]),
});

// Plant: read each commit's files against the edit's parent.
it.effect.prop(
  "N1 the published commits have the trees and messages of the accepted ones, in order, whatever the files hold",
  { ...draws, files: Arbitrary.array(Arbitrary.schema(file), { minLength: 1, maxLength: 4 }) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts) {
        const to = yield* ready(w, start);
        const { commits } = w.chain(to.files);
        // Drawn names and contents, then the last file of a folder and one that was executable already.
        const special = Object.fromEntries(
          draw.files.map(({ name, kind }) => [names[name]!, content(kinds[kind])]),
        );
        const chains: readonly (readonly NewCommit[])[] = [
          [{ message: "  \n\n special \u{1f600}\n\n body\n", edit: special }],
          [
            { message: "both", edit: { ...write("only/one", "1"), ...write("run.sh", "x") } },
            { message: "last of a folder", edit: remove("only/one") },
            { message: "executable", edit: write("run.sh", "y") },
          ],
          commits,
        ];
        let { base } = to;
        for (const [n, chain] of chains.entries()) {
          const at = start === "push" ? to : { ...to, at: yield* w.site() };
          const ids = yield* w.make(chain, base);
          const of = { job: "job", turn: "n1" + start + n };
          if (isReadonlyArrayNonEmpty(ids)) yield* w.accept(ids, base, of);
          // What the build made, read before the publish.
          const wanted = yield* Effect.forEach(ids, w.commitOf);
          w.meet({});
          const ask = naming(start === "push" ? { ...to, head: base } : at, ids, of, {});
          const answer = yield* w.publish(w.bindingOf(at.at, w.request()), ask);
          expect(answer).toMatchObject({ _tag: "pushed" });
          const found = yield* w.history(at.at.branch, base);
          const made = yield* Effect.forEach(found, ({ id }) => w.commitOf(id));
          expect(made.map(({ tree, message }) => ({ tree, message }))).toEqual(
            wanted.map(({ tree, message }) => ({ tree, message })),
          );
          if (start === "push") base = made.at(-1)!.id;
          else if (n === 0)
            // With no title asked, the change is named by the first line with words.
            expect(yield* w.changesOf(at.at.branch)).toMatchObject([
              { title: "special \u{1f600}" },
            ]);
        }
      }
    }),
  depth,
);

// Plants: drop the check of the sender (take the first sender of the inbox). Drop `turn` or `verified` from what is asked. Take any part in
// order. Look for the commit first and answer `gone`.
it.effect.prop(
  "N3 N4 only the job's own verified edit goes out, whole or its last commits, and every other name gets one same answer, row and silence",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const job = yield* w.site();
      const step = yield* w.site(job);
      const inner = yield* w.site(step);
      const another = yield* w.site();
      const senders = {
        "the job": { id: job.id, says: "ours", may: true },
        "a step": { id: step.id, says: "ours", may: true },
        "a step of a step": { id: inner.id, says: "ours", may: true },
        "another job": { id: another.id, says: "theirs", may: false },
        "another job that names ours": { id: another.id, says: "ours", may: false },
        "the root": { id: w.issuer, says: "ours", may: false },
      };
      const seen = new Set<string>();
      const asks = new Map<string, string>();
      let skipped = 0;
      for (const start of starts) {
        const to = yield* ready(w, start);
        const commits = [1, 2, 3, 4].map((n) => ({
          message: "commit " + n,
          edit: write("made", "n3" + n),
        }));
        const ids = yield* w.make(commits, to.base);
        const [a, b, c, d] = ids as [CommitId, CommitId, CommitId, CommitId];
        // The commits of the other job stand on the same parent.
        const theirs = yield* w.make([{ message: "x", edit: write("made", "theirs") }], to.base);
        const parts = {
          whole: { ids: [a, b, c, d], may: true },
          "last ones": { ids: [c, d], may: true },
          "the last one": { ids: [d], may: true },
          "first ones": { ids: [a, b], may: false },
          middle: { ids: [b, c], may: false },
          swapped: { ids: [a, b, d, c], may: false },
          "with a hole": { ids: [b, d], may: false },
          "one twice": { ids: [a, b, c, d, d], may: false },
          "one more": { ids: [a, b, c, d, w.other], may: false },
          "one before": { ids: [w.root, a, b, c, d], may: false },
          "another job's": { ids: theirs, may: false },
          "a commit of main": { ids: [w.root], may: false },
          "an id nobody has": { ids: ["f".repeat(40)], may: false },
        };
        for (const verified of [true, false])
          for (const project of [true, false]) {
            const turn = [start, verified, project].join("-");
            const of = { owner: job.id, job: "ours", turn, verified };
            yield* w.accept([a, b, c, d], to.base, {
              ...of,
              ...(project ? {} : { project: ProjectId.make("another") }),
            });
          }
        yield* w.accept(theirs as [CommitId], to.base, {
          owner: another.id,
          job: "theirs",
          turn: "own",
        });
        // The first mail this writer ever had came from the job itself.
        yield* w.send(w.bindingOf(to.at, w.request()), job.id);
        for (const [who, sender] of Object.entries(senders))
          for (const [part, named] of Object.entries(parts))
            for (const verified of [true, false])
              for (const project of [true, false])
                for (const turn of [true, false]) {
                  const label = [start, who, part, verified, project, turn].join(", ");
                  const right = verified && project && turn;
                  const may = sender.may && named.may && right;
                  // Every pair of a sender and a part is asked with all else right, and every right pair with each thing wrong. The draw
                  // takes some of those that are wrong in more than one way.
                  if (!right && !(sender.may && named.may) && ++skipped % 8 !== draw.pick % 8)
                    continue;
                  // The last ones go on a branch that holds the first ones already. N5 has those.
                  if (may && named.ids.length < 4) continue;
                  const at = may && start === "propose" ? { ...to, at: yield* w.site() } : to;
                  const request = w.bindingOf(at.at, w.request());
                  yield* w.send(request, sender.id);
                  const ask = naming(at, named.ids, {
                    job: sender.says,
                    turn: [start, verified, project].join("-") + (turn ? "" : "-wrong"),
                  });
                  w.meet(may ? { refuse: { at: 0 } } : {});
                  const asked = w.looked.length;
                  const answer = yield* w.publish(request, ask);
                  seen.add(may ? "may " + who : "no " + who);
                  if (may) {
                    // It went as far as its first write, which this host refuses to keep the branch as it was.
                    expect(answer, label).toEqual(refused("host", to.head));
                    expect(w.sends(), label).toBe(1);
                    continue;
                  }
                  expect(answer, label).toEqual(refused("edit", to.head));
                  expect(new Set(w.calls()), label).toEqual(new Set(["ledger"]));
                  expect(w.looked.length, label).toBe(asked);
                  asks.set(request.request, label);
                }
        // Mail that was put for another process of this name, or none at all, names no sender.
        const lost = w.bindingOf(to.at, w.request());
        yield* w.send(lost, job.id, another.id);
        w.meet({});
        expect(
          yield* w.publish(
            lost,
            naming(to, [a, b, c, d], { job: "ours", turn: start + "-true-true" }),
          ),
        ).toEqual(refused("edit", to.head));
      }
      // One row for a new branch and one for a push: the reason shows in neither, and no request left another row.
      const rows = new Set<string>();
      const Row = Schema.Record(Schema.String, Schema.Json);
      let left = asks.size;
      for (const { type, body } of yield* w.rowsOf(outcomes)) {
        const { request, content: _content, ...same } = Schema.decodeUnknownSync(Row)(body);
        if (!asks.has(String(request))) continue;
        expect(type, asks.get(String(request))).toBe("answered");
        rows.add(JSON.stringify(same));
        left--;
      }
      expect(left).toBe(0);
      expect(rows.size).toBe(2);
      expect([...seen].sort()).toEqual(
        [
          "may a step",
          "may a step of a step",
          "may the job",
          ...Object.keys(senders).map((who) => "no " + who),
        ].sort(),
      );
    }),
  depth,
);

// Plants: compare ids where the branch has a head already. Compare trees for a new branch. Take the last ones for a new branch. Say
// that the edit is lost when the head is nowhere.
it.effect.prop(
  "N5 the commits go only on the files their edit was made on, and a new branch starts at that very commit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { commits, after } = w.chain(w.seed, [
        [{ slot: 1, remove: false }],
        [{ slot: 2, remove: false }],
        ...draw.steps.slice(0, 2),
      ]);
      const ids = (yield* w.make(commits, w.root)) as [CommitId, CommitId, CommitId];
      const whole = { job: "job", turn: "whole" };
      yield* w.accept(ids, w.root, whole);
      const goes = Effect.fnUntraced(function* (
        at: Ready["at"],
        named: readonly CommitId[],
        base: CommitId,
        change?: number,
        of = whole,
      ) {
        w.meet({});
        const from = { at, base, change: change ?? 0, head: change ? base : null };
        const b = w.bindingOf(at, w.request());
        return { b, answer: yield* w.publish(b, naming(from, named, of)) };
      });
      const stays = Effect.fnUntraced(function* (
        label: string,
        head: CommitId | null,
        ...asked: Parameters<typeof goes>
      ) {
        const moves = w.movesOf(asked[0].branch);
        const { b, answer } = yield* goes(...asked);
        expect(answer, label).toEqual(refused("stale", head));
        expect(yield* w.causeOf(b), label).toBe(null);
        expect(w.sends(), label).toBe(0);
        expect(w.movesOf(asked[0].branch), label).toEqual(moves);
      });
      // A new branch. The commit with the same files has its own history, which nobody asked to publish.
      const twin = yield* w.foreign([w.root], {}, "same files");
      expect((yield* w.commitOf(twin)).tree).toBe((yield* w.commitOf(w.root)).tree);
      yield* stays("another commit with the same files", null, yield* w.site(), ids, twin);
      yield* stays("another commit", null, yield* w.site(), ids, w.other);
      yield* stays("a commit of the edit", null, yield* w.site(), ids, ids[0]);
      yield* stays("its last ones", null, yield* w.site(), ids.slice(1), ids[0]);
      // Its last commit starts from the same files as the whole edit, and would leave out the two before it.
      const redone = yield* w.make(
        [write("made", "x"), remove("made"), write("made", "x")].map((edit, n) => ({
          message: "redone " + n,
          edit,
        })),
        w.root,
      );
      const again = { job: "job", turn: "again" };
      if (isReadonlyArrayNonEmpty(redone)) yield* w.accept(redone, w.root, again);
      const last = redone.slice(-1);
      yield* stays("a last one", null, yield* w.site(), last, w.root, undefined, again);

      // A branch that holds the first ones: the rest go on the bot's commit, which has the same files and another id.
      const at = yield* w.site();
      w.meet({ refuse: { at: 1 } });
      const first = yield* w.publish(
        w.bindingOf(at, w.request()),
        naming({ at, base: w.root, head: null, change: 0 }, ids, whole),
      );
      const one = (yield* w.headOf(at.branch))!;
      expect(first).toEqual(refused("host", one));
      expect(one).not.toBe(ids[0]);
      yield* stays("the whole edit on its own first commit", one, at, ids, one);
      yield* stays("too few of the last ones", one, at, ids.slice(2), one);
      expect((yield* goes(at, ids.slice(1), one)).answer).toMatchObject({ _tag: "pushed" });
      yield* w.holds(at.branch, { commits, after });
      const head = (yield* w.headOf(at.branch))!;
      const { number } = (yield* w.changesOf(at.branch))[0]!.id;

      // The same edit again, or one made on other files, does not fit on the head.
      yield* stays("the same edit twice", head, at, ids, head, number);
      // A head that nobody has is the request's own mistake, so it is not told that its edit is lost.
      const nowhere = CommitId.make("d".repeat(40));
      const lost = yield* goes(at, ids, nowhere, number);
      expect(lost.answer).toEqual(refused("host", nowhere));
      expect(yield* w.causeOf(lost.b)).toEqual({ tag: "NoSuchCommit", path: null });
      expect(w.sends()).toBe(0);
      expect(yield* w.headOf(at.branch)).toBe(head);
      yield* stays("its last ones twice", head, at, ids.slice(-1), head, number);
      const others = yield* w.make([{ message: "x", edit: write("made", "x") }], w.root);
      const older = { job: "job", turn: "older" };
      yield* w.accept(others as [CommitId], w.root, older);
      yield* stays("an edit of the first files", head, at, others, head, number, older);
      // The next edit was made on the accepted commit, never on the bot's one.
      const next = w.chain(after.at(-1));
      const more = yield* w.make(next.commits, ids.at(-1)!);
      const second = { job: "job", turn: "second" };
      if (isReadonlyArrayNonEmpty(more)) yield* w.accept(more, ids.at(-1)!, second);
      expect((yield* goes(at, more, head, number, second)).answer).toMatchObject({
        _tag: "pushed",
      });
      yield* w.holds(at.branch, next, head);
    }),
  depth,
);

const cutsReached = new Set<string>();
/** The accepted edit that a saved request holds. */
const editOf = (w: World, request: string) =>
  Effect.map(
    w.rowsOf(outcomes),
    (rows) =>
      rows
        .filter(({ type }) => type === "asked")
        .map(({ body }) => Schema.decodeUnknownSync(Saved)(body))
        .find((row) => row.request === request)?.edit,
  );
const Saved = Schema.Struct({ request: Schema.String, edit: Schema.NullOr(Schema.String) });
it.effect.prop(
  "N5 the saved request holds no edit when it names no commits, and only then",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* w.site();
      const first = w.bindingOf(at, w.request());
      const ask = yield* w.propose(w.chain().commits);
      w.meet({ before: (name) => (name === "opener" ? Effect.die("killed") : Effect.void) });
      yield* Effect.exit(w.publish(first, ask));
      // The commits landed, and the host refuses the open. Then a request with no commits opens it.
      w.meet({ refuse: { at: 0 } });
      const head = yield* w.headOf(at.branch);
      expect(yield* w.publish(first, ask)).toEqual(refused("host", head));
      expect(yield* editOf(w, first.request)).toMatch(/^edit/u);
      const second = w.bindingOf(at, w.request());
      w.meet({});
      const open = { ...ask, turn: "open", base: head, commits: [] };
      expect(yield* w.publish(second, open)).toMatchObject({ _tag: "pushed", commit: head });
      expect(yield* editOf(w, second.request)).toBe(null);
    }),
  depth,
);
// Plants: save no edit in the row. Take the last ones on any head. Judge them by the files the whole edit was made on. Judge them one commit too early.
it.effect.prop(
  "N5 after a fix the edit is the job's whole line from its first commit, and its new commits alone go on what the branch holds",
  draws,
  (draw) =>
    Effect.gen(function* () {
      // How many commits the first publish has, and how many the first fix adds.
      for (const before of [1, 2, 3]) {
        // Each publish reads every row of its project, so a few share one world.
        const w = yield* world(draw);
        for (const added of [1, 2, 3]) {
          const turnOf = (what: string | number) => ({
            job: "job",
            turn: ["line", before, added, what].join("-"),
          });
          // One propose, then two pushes, each with a line that holds all the ones before it.
          const ends = [before, before + added, before + added + 1 + (draw.pick % 2)];
          const { commits, after } = w.chain(
            w.seed,
            // Each commit changes a file, and no two leave the same files.
            Array.from({ length: ends[2]! }, (_, n) => [{ slot: (n % 3) + 1, remove: false }]),
          );
          const ids = yield* w.make(commits, w.root);
          const at = yield* w.site();
          const sends = Effect.fnUntraced(function* (
            to: Ready["at"],
            named: readonly CommitId[],
            base: CommitId,
            change: number,
            of: ReturnType<typeof turnOf>,
          ) {
            w.meet({});
            const b = w.bindingOf(to, w.request());
            const ask = naming({ at: to, base, change, head: change ? base : null }, named, of);
            return { b, answer: yield* w.publish(b, ask) };
          });
          /** A wrong cut ends before the first write. */
          const stays = Effect.fnUntraced(function* (
            what: string,
            why: "stale" | "edit",
            ...asked: Parameters<typeof sends>
          ) {
            const [{ branch }, , head] = asked;
            const label = [what, before, added, asked[4].turn].join(", ");
            const moves = w.movesOf(branch);
            const { b, answer } = yield* sends(...asked);
            expect(answer, label).toEqual(refused(why, head));
            expect(yield* w.causeOf(b), label).toBe(null);
            expect(w.sends(), label).toBe(0);
            expect(w.movesOf(branch), label).toEqual(moves);
            expect(yield* w.headOf(branch), label).toBe(head);
            cutsReached.add(what);
          });
          let head = w.root;
          let change = 0;
          let from = 0;
          for (const [round, end] of ends.entries()) {
            const of = turnOf(round);
            const line = ids.slice(0, end);
            if (!isReadonlyArrayNonEmpty(line)) continue;
            const { edit } = yield* w.accept(line, w.root, of);
            const fresh = line.slice(from);
            if (round > 0) {
              const on = [head, change, of] as const;
              yield* stays("one too many", "stale", at, line.slice(from - 1), ...on);
              yield* stays("the whole line", "stale", at, line, ...on);
              yield* stays("only what is published", "edit", at, line.slice(0, from), ...on);
              if (fresh.length > 1) {
                yield* stays("one too few at the start", "stale", at, fresh.slice(1), ...on);
                yield* stays("one too few at the end", "edit", at, fresh.slice(0, -1), ...on);
              }
            }
            const { b, answer } = yield* sends(at, fresh, head, change, of);
            expect(answer).toMatchObject({ _tag: "pushed" });
            // The saved request leads back to the edit that this turn made, and so to its ticket.
            expect(yield* editOf(w, b.request)).toBe(edit);
            yield* w.holds(
              at.branch,
              { commits: commits.slice(from, end), after: after.slice(from, end) },
              head,
            );
            if (round < 2) cutsReached.add(`published ${from}, new ${fresh.length}`);
            head = (yield* w.headOf(at.branch))!;
            expect(head).not.toBe(line.at(-1));
            change = (yield* w.changesOf(at.branch))[0]!.id.number;
            from = end;
          }

          // The right new commits, on a branch that holds only the first of the ones before them.
          if (before === 1) continue;
          const short = yield* w.site();
          const [first, ...rest] = ids.slice(0, before + added);
          yield* w.accept([first!], w.root, turnOf("first"));
          yield* sends(short, [first!], w.root, 0, turnOf("first"));
          const stopped = (yield* w.headOf(short.branch))!;
          const opened = (yield* w.changesOf(short.branch))[0]!.id.number;
          const late = turnOf("late");
          yield* w.accept([first!, ...rest], w.root, late);
          const fresh = ids.slice(before, before + added);
          yield* stays("a head too early", "stale", short, fresh, stopped, opened, late);
        }
      }
    }),
  depth,
);

it("N5 reached every wrong cut, and one to three commits on each side of the right one", () => {
  expect([...cutsReached].sort()).toEqual(
    [
      "one too many",
      "the whole line",
      "only what is published",
      "one too few at the start",
      "one too few at the end",
      "a head too early",
      ...[0, 1, 2, 3].flatMap((from) => [1, 2, 3].map((n) => `published ${from}, new ${n}`)),
    ].sort(),
  );
});

const exited = new GitUnavailable({ reason: new Exited({ code: 128, stderr: "fatal" }) });
const unreadable = new GitUnavailable({ reason: new Unreadable({ cause: new Error("short") }) });
const down = {
  "Git does not start": new GitUnavailable({ reason: new NotStarted({ cause: new Error("no") }) }),
  "Git runs out of time": new TimedOut({ after: Duration.seconds(1) }),
  "the repository is unreadable": exited,
};
/** What is lost, and how Git ends when it needs it. A file is needed only by the read of its own commit's files. */
const losses = {
  "the commit": "all",
  "its root folder": "trees",
  "a folder": "files",
  "a file": "files",
  "a file cut short": "files",
} as const;
type Loss = keyof typeof losses;
const lossOf =
  (what: Loss, id: CommitId) =>
  (call: "readCommit" | "diff" | "readFiles", asked: readonly CommitId[]) => {
    if (!asked.includes(id)) return undefined;
    if (losses[what] === "all") return new NoSuchCommit({ id });
    if (losses[what] === "trees") return call === "readCommit" ? undefined : exited;
    if (call !== "readFiles") return undefined;
    return what === "a folder" ? exited : unreadable;
  };

/** Where in a publish something is lost. */
const points = [
  "before the request",
  "before the first commit",
  "between commits",
  "before the open",
  "before the answer",
] as const;
const reached = new Set<string>();
// Plants: wait on a lost commit. Read the files of a commit that landed. Take a lost folder for a Git that is down.
it.effect.prop(
  "N7 an edit that is lost at any point ends the publish with what landed, and a publish that needs it no more goes on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let turn = draw.pick;
      for (const start of starts)
        for (const restarts of [true, false]) {
          // Each publish reads every row of its project, so a few share one world.
          const w = yield* world(draw);
          for (const [at, name] of points.entries())
            for (const what of Object.keys(losses) as Loss[]) {
              // The draw says how many commits there are, and which one is lost.
              turn += 1;
              const n = name === "between commits" ? 2 + (turn % 3) : 1 + (turn % 4);
              const lost = (turn >> 2) % n;
              const landed = [0, 0, 1 + ((turn >> 3) % Math.max(1, n - 1)), n, n][at]!;
              const to = yield* ready(w, start);
              const chain = w.chain(
                to.files,
                Array.from({ length: n }, (_, at) => [{ slot: (at + 1) % 4, remove: false }]),
              );
              const ids = yield* w.make(chain.commits, to.base);
              const of = { job: "job", turn: "n7-" + turn };
              if (isReadonlyArrayNonEmpty(ids)) yield* w.accept(ids, to.base, of);
              const before = w.movesOf(to.at.branch).length;
              const label = [start, n, name, landed, what, lost, restarts].join(", ");
              const git = lossOf(what, ids[lost]!);
              const b = w.bindingOf(to.at, w.request());
              const ask = naming(to, ids, of);
              let gone = at === 0;
              // A host that stops at the point before the first commit has saved the request, and one that goes on is about to.
              const [side, call, nth] = (
                {
                  "before the request": ["before", "none", 0],
                  "before the first commit": restarts
                    ? ["before", "files", 1]
                    : ["after", "check", n],
                  "between commits": ["after", "write", landed],
                  "before the open": ["before", start === "push" ? "patchSet" : "opener", 1],
                  "before the answer": ["before", "change", start === "push" ? 2 : 1],
                } as const
              )[name];
              const lose = (on: typeof side) => (seen: string, count: number) =>
                Effect.suspend(() => {
                  if (on !== side || seen !== call || count !== nth) return Effect.void;
                  gone = true;
                  return restarts ? Effect.die("killed") : Effect.void;
                });
              w.meet({
                before: lose("before"),
                after: lose("after"),
                git: (...call) => (gone ? git(...call) : undefined),
              });
              const exit = yield* Effect.exit(w.publish(b, ask));
              let answer: unknown = Exit.isSuccess(exit) ? exit.value : undefined;
              expect(gone, label).toBe(true);
              expect(pending(exit), label).toBe(restarts && at > 0);
              if (Exit.isFailure(exit)) {
                w.meet({ git });
                answer = yield* w.publish(b, ask);
              }
              // By hand: a commit is read for its own step, and again as the one the next step starts from.
              const own = losses[what] === "files";
              const stops =
                at === 0
                  ? own
                    ? lost
                    : 0
                  : lost >= landed
                    ? lost
                    : lost === landed - 1 && landed < n && !own
                      ? landed
                      : undefined;
              const made = stops ?? n;
              const moves = w.movesOf(to.at.branch).slice(before);
              expect(moves, label).toHaveLength(made);
              if (stops === undefined) expect(answer, label).toMatchObject({ _tag: "pushed" });
              else {
                expect(answer, label).toEqual(refused("gone", moves.at(-1) ?? to.head));
                expect(yield* w.causeOf(b), label).toEqual({ tag: "Gone", path: null });
              }
              yield* w.holds(
                to.at.branch,
                { commits: chain.commits.slice(0, made), after: chain.after.slice(0, made) },
                to.base,
              );
              // It is over: nobody waits, and asking again changes nothing, with the edit back or not.
              expect(yield* answers(w, b.request), label).toHaveLength(1);
              expect(yield* w.settle(b, ask), label).toEqual(answer);
              reached.add([start, restarts, name, what].join());
              reached.add([what, stops === undefined].join());
              reached.add([name, stops === undefined].join());
              reached.add("commits " + n);
            }
        }
    }),
  depth,
);

it("N7 reached every loss at every point, and at each one a publish that ends or goes on", () => {
  for (const what of Object.keys(losses)) {
    for (const start of starts)
      for (const restarts of [true, false])
        for (const name of points) expect(reached).toContain([start, restarts, name, what].join());
    for (const goesOn of [true, false]) expect(reached).toContain([what, goesOn].join());
  }
  // A lost file of a commit that landed is needed no more, and nothing is once the last one landed.
  for (const name of points.slice(2)) expect(reached).toContain([name, true].join());
  for (const name of points.slice(0, 3)) expect(reached).toContain([name, false].join());
  for (const n of [1, 2, 3, 4]) expect(reached).toContain("commits " + n);
});

// Plants: end with `gone` when Git does not start or runs out of time. Ask once and end with `gone`. Skip the look at the repository itself.
it.effect.prop(
  "N7 a Git that does not answer makes the publish wait at any point, and it ends whole once Git answers",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts)
        for (const [name, failure] of Object.entries(down))
          for (const call of ["readCommit", "diff", "readFiles"] as const)
            for (const step of [0, 1]) {
              const to = yield* ready(w, start);
              const chain = w.chain(to.files, [
                [{ slot: 1, remove: false }],
                [{ slot: 2, remove: false }],
              ]);
              const ids = yield* w.make(chain.commits, to.base);
              const of = { job: "job", turn: [start, name, call, step].join() };
              if (isReadonlyArrayNonEmpty(ids)) yield* w.accept(ids, to.base, of);
              const b = w.bindingOf(to.at, w.request());
              const ask = naming(to, ids, of);
              const plan = {
                git: (at: string, commits: readonly CommitId[]) =>
                  at === call && commits.at(-1) === ids[step] ? failure : undefined,
              };
              // Two reads that fail while Git answers the third are no loss at all.
              if (name === "the repository is unreadable") {
                let fails = 2;
                const once = yield* ready(w, start);
                const again = w.bindingOf(once.at, w.request());
                const fine = yield* w.make(chain.commits, once.base);
                const other = { job: "job", turn: of.turn + "again" };
                if (isReadonlyArrayNonEmpty(fine)) yield* w.accept(fine, once.base, other);
                w.meet({
                  git: (at, commits) =>
                    at === call && commits.at(-1) === fine[step] && fails-- > 0
                      ? failure
                      : undefined,
                });
                expect(yield* w.publish(again, naming(once, fine, other))).toMatchObject({
                  _tag: "pushed",
                });
                expect(fails).toBeLessThan(0);
              }
              const label = of.turn;
              for (let tries = 0; tries < 2; tries++) {
                w.meet({ ...plan, ...(name.startsWith("the") ? { probe: exited } : {}) });
                expect(pending(yield* Effect.exit(w.publish(b, ask))), label).toBe(true);
              }
              expect(yield* answers(w, b.request), label).toEqual([]);
              expect(yield* w.settle(b, ask), label).toMatchObject({ _tag: "pushed" });
              yield* w.holds(to.at.branch, chain, to.base);
              expect(yield* answers(w, b.request), label).toHaveLength(1);
            }
    }),
  depth,
);

// Plant: do not save the refusal.
it.effect.prop(
  "N8 a refused request stays refused when its edit is verified later, also when its host starts again before anybody was told",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts)
        for (const told of [true, false]) {
          const to = yield* ready(w, start);
          const chain = w.chain(to.files);
          const ids = yield* w.make(chain.commits, to.base);
          if (!isReadonlyArrayNonEmpty(ids)) continue;
          const of = { job: "job", turn: start + told };
          yield* w.accept(ids, to.base, { ...of, verified: false });
          const b = w.bindingOf(to.at, w.request());
          const ask = naming(to, ids, of);
          // The third step on the Ledger saves the answer. The host dies right after it.
          w.meet(
            told
              ? {}
              : {
                  after: (name, nth) =>
                    name === "ledger" && nth === 4 ? Effect.die("killed") : Effect.void,
                },
          );
          const exit = yield* Effect.exit(w.publish(b, ask));
          expect(Exit.isSuccess(exit)).toBe(told);
          yield* w.accept(ids, to.base, of);
          for (let tries = 0; tries < 2; tries++) {
            w.meet({});
            expect(yield* w.publish(b, ask)).toEqual(refused("edit", to.head));
            expect(new Set(w.calls())).toEqual(new Set(["ledger"]));
          }
          expect(yield* answers(w, b.request)).toHaveLength(1);
          // A new request is a new question.
          expect(yield* w.publish(w.bindingOf(to.at, w.request()), ask)).toMatchObject({
            _tag: "pushed",
          });
          yield* w.holds(to.at.branch, chain, to.base);
        }
    }),
  depth,
);

/** Each way that Git reads a commit and cannot hand it over, by the call that says so. The first commit's files come after no write. */
const limits = {
  "a commit past the size limit": ["readCommit", (id: CommitId) => new TooLarge({ id, most: 1 })],
  "a commit it cannot read as one": [
    "readCommit",
    (id: CommitId) => new UnreadableCommit({ id, reason: "message" }),
  ],
  "text that is not UTF-8": ["diff", () => new NotUtf8({ path: Path.make("a") })],
  "too many files": ["diff", () => new TooMany({ limit: "files", most: 1 })],
  "a change past the size limit": ["diff", () => new DiffTooLarge({ most: 1 })],
  "a file past the size limit": [
    "readFiles",
    () => new FileTooLarge({ path: Path.make("a"), most: 1 }),
  ],
} as const;
// Plant: wait on each of these.
it.effect.prop(
  "N7 a commit that Git holds and cannot hand over ends the publish as `host` with what landed, wherever it stands",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts)
        for (const [name, [call, failure]] of Object.entries(limits))
          for (const n of [1, 2, 3])
            for (let bad = 0; bad < n; bad++) {
              const to = yield* ready(w, start);
              const label = [start, name, `${bad + 1} of ${n}`].join(", ");
              const chain = w.chain(
                to.files,
                Array.from({ length: n }, (_, at) => [{ slot: at + 1, remove: false }]),
              );
              const ids = yield* w.make(chain.commits, to.base);
              const of = { job: "job", turn: label };
              if (isReadonlyArrayNonEmpty(ids)) yield* w.accept(ids, to.base, of);
              const before = w.movesOf(to.at.branch).length;
              const id = ids[bad]!;
              w.meet({
                git: (asked, commits) =>
                  asked === call && commits.at(-1) === id ? failure(id) : undefined,
              });
              const b = w.bindingOf(to.at, w.request());
              const ask = naming(to, ids, of);
              const answer = yield* w.publish(b, ask);
              // Files are read for their own commit, so the ones before it have landed. All else is read before the first write.
              const landed = call === "readFiles" ? bad : 0;
              const moves = w.movesOf(to.at.branch).slice(before);
              expect(moves, label).toHaveLength(landed);
              expect(answer, label).toEqual(refused("host", moves.at(-1) ?? to.head));
              expect(yield* w.causeOf(b), label).toEqual({ tag: "HostRefused", path: null });
              expect(yield* w.settle(b, ask), label).toEqual(answer);
              yield* w.holds(
                to.at.branch,
                { commits: chain.commits.slice(0, landed), after: chain.after.slice(0, landed) },
                to.base,
              );
            }
    }),
  depth,
);

it.effect.prop(
  "N7 a real file past the limit in the second of two commits ends the publish as `host` on the first one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts) {
        const to = yield* ready(w, start);
        const first = yield* w.make([{ message: "one", edit: write("made", "1") }], to.base);
        const large = { mode: "100644" as const, content: new Uint8Array(1_000_001) };
        const ids = [...first, yield* w.plain(first[0]!, new Map([["large", large]]), "two")];
        const of = { job: "job", turn: start };
        if (isReadonlyArrayNonEmpty(ids)) yield* w.accept(ids, to.base, of);
        w.meet({});
        const answer = yield* w.publish(w.bindingOf(to.at, w.request()), naming(to, ids, of));
        const [one, ...more] = yield* w.history(to.at.branch, to.base);
        expect(one?.message).toBe("one");
        expect(more).toEqual([]);
        expect(answer).toEqual(refused("host", one!.id));
      }
    }),
  depth,
);

/** The most bytes a Ledger entry holds. */
const MOST = 2_000_000;
/** How a request fills the row that is saved for it. Each gives the messages of its commits for this many bytes, and may give a title. */
const fills: Record<
  string,
  (bytes: number) => {
    readonly messages: readonly [string, ...string[]];
    readonly title?: string;
    readonly description?: string;
  }
> = {
  "a few long messages": (bytes) => ({
    messages: [
      "one " + "a".repeat(700_000),
      "two " + "b".repeat(700_000),
      "c".repeat(bytes - 1_400_008),
    ],
  }),
  "many short messages": (bytes) => ({
    messages: [
      "first",
      ...Array.from({ length: 12 }, () => "d".repeat(Math.floor((bytes - 5) / 12))),
    ],
  }),
  "messages of four bytes a letter": (bytes) => ({
    messages: [
      "\u{1f600}".repeat(200_000),
      "\u{1f600}".repeat(200_000),
      "e".repeat(bytes - 1_600_000),
    ],
  }),
  "messages that JSON writes longer": (bytes) => ({
    messages: ['"'.repeat(800_000), "\n" + "f".repeat(bytes - 1_600_002)],
  }),
  // The title is saved beside the message it comes from.
  "a first line that is the title too": (bytes) => ({
    messages: ["g".repeat(600_000), "h".repeat(bytes - 1_200_000)],
  }),
  "a long title": (bytes) => ({
    title: "t".repeat(400_000),
    messages: ["i".repeat(800_000), "j".repeat(bytes - 1_200_000)],
  }),
  // A description goes to the host and is not saved, so it takes no room.
  "a long description": (bytes) => ({
    description: "k".repeat(1_500_000),
    messages: ["l".repeat(900_000), "m".repeat(900_000), "n".repeat(bytes - 1_800_000)],
  }),
};
const rowStarts = ["propose", "push", "last ones"] as const;
const stops = ["no", "before", "after"] as const;
const rowsReached = new Set<string>();
let turns = 0;
// Plant: take a row that is too big for one the Ledger could not save yet.
it.effect.prop(
  "N8 a request whose saved row would not fit is refused as `host` before the first write, once and for good, and the next one goes on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      // These rows are big, so the ways to start and to stop take turns: three runs reach each way to start with each fill.
      turns += 1;
      for (const [n, [name, fill]] of Object.entries(fills).entries()) {
        const own = name.includes("title") || name.includes("description");
        const start = own ? "propose" : rowStarts[(turns + n) % 3]!;
        const stop = stops[(turns + (n >> 1)) % 3]!;
        for (const over of [false, true]) {
          // Each publish reads every row of its project, so each big one has its own.
          const w = yield* world(draw);
          const first = { job: "job", turn: "first" };
          const small = yield* w.make([{ message: "small", edit: write("made", "0") }], w.root);
          if (!isReadonlyArrayNonEmpty(small)) continue;
          const at = yield* w.site();
          let to: Ready = { at, head: null, base: w.root, change: 0 };
          if (start !== "propose") {
            yield* w.accept(small, w.root, first);
            w.meet({});
            yield* w.publish(w.bindingOf(at, w.request()), naming(to, small, first));
            const head = (yield* w.headOf(at.branch))!;
            to = { at, head, base: head, change: (yield* w.changesOf(at.branch))[0]!.id.number };
          }
          const label = [name, start, over, stop].join(", ");
          /** Makes the commits for this many bytes and gives the request that names them. */
          const asks = Effect.fnUntraced(function* (bytes: number, of: typeof first) {
            const { messages, title, description = "" } = fill(bytes);
            const line = start === "last ones" ? small : [];
            const on = line.at(-1) ?? to.base;
            const ids = yield* w.make(
              messages.map((message, n) => ({ message, edit: write("made", of.turn + n) })),
              on,
            );
            const all = [...line, ...ids];
            if (isReadonlyArrayNonEmpty(all)) yield* w.accept(all, line.length ? w.root : on, of);
            const titled = title ? { title } : name.includes("first line") ? {} : undefined;
            const ask = {
              ...naming(to, ids, of, titled),
              ...(start === "propose" ? { description } : {}),
            };
            return { ask, messages, ids };
          });
          // Everything in the row but the text is a few hundred bytes. It is measured on a row the project saved.
          const probe = yield* w.site();
          const little = yield* w.propose(
            fill(1_990_000).messages.map((_, n) => ({
              message: "p",
              edit: write("made", "probe" + n),
            })),
            w.root,
            { title: "p" },
          );
          w.meet({ refuse: { at: 0 } });
          yield* w.publish(w.bindingOf(probe, w.request()), little);
          rowsReached.add(over ? `${name}, ${start}` : "fits, " + name);
          if (over) rowsReached.add("stops " + stop);
          const saved = (yield* w.rowsOf(outcomes)).findLast(({ type }) => type === "asked");
          const rest = JSON.stringify(saved).length;
          const { ask, messages } = yield* asks(MOST - rest + (over ? 1000 : -1000), {
            job: "job",
            turn: "big",
          });
          const b = w.bindingOf(at, w.request());
          // The fourth step on the Ledger saves the request, and the fifth the answer. The host can die after each.
          const nth = { no: 0, before: 4, after: 5 }[stop];
          w.meet({
            after: (seen, count) =>
              over && seen === "ledger" && count === nth ? Effect.die("killed") : Effect.void,
          });
          const exit = yield* Effect.exit(w.publish(b, ask));
          expect(Exit.isSuccess(exit), label).toBe(!over || nth === 0);
          if (over) {
            for (let tries = 0; tries < 2; tries++) {
              w.meet({});
              expect(yield* w.publish(b, ask), label).toEqual(refused("host", to.head));
              expect(w.sends(), label).toBe(0);
            }
            expect(yield* w.causeOf(b), label).toEqual({ tag: "TooBig", path: null });
            expect(yield* answers(w, b.request), label).toHaveLength(1);
            expect(yield* editOf(w, b.request), label).toBe(undefined);
            expect(yield* w.headOf(at.branch), label).toBe(to.head ?? undefined);
          } else {
            expect(Exit.isSuccess(exit) && exit.value, label).toMatchObject({ _tag: "pushed" });
            const found = yield* w.history(at.branch, to.base);
            expect(
              found.map(({ message }) => message.length),
              label,
            ).toEqual(messages.map((message) => message.length));
          }
          const head = (yield* w.headOf(at.branch)) ?? null;
          const change = (yield* w.changesOf(at.branch))[0]?.id.number ?? 0;
          const next = { at, head, base: head ?? w.root, change };
          const more = yield* w.make([{ message: "next", edit: write("a", "next") }], next.base);
          const of = { job: "job", turn: "next" };
          if (isReadonlyArrayNonEmpty(more)) yield* w.accept(more, next.base, of);
          w.meet({});
          expect(
            yield* w.publish(w.bindingOf(at, w.request()), naming(next, more, of)),
            label,
          ).toMatchObject({ _tag: "pushed" });
        }
      }
    }),
  depth,
);

it("N8 reached every way to fill the row, with each way to start, and each point where the host died", () => {
  const all = Object.keys(fills);
  const own = all.filter((name) => name.includes("title") || name.includes("description"));
  const shared = all.filter((name) => !own.includes(name));
  expect([...rowsReached].toSorted()).toEqual(
    [
      ...all.map((name) => "fits, " + name),
      ...own.map((name) => name + ", propose"),
      ...shared.flatMap((name) => rowStarts.map((start) => name + ", " + start)),
      ...stops.map((stop) => "stops " + stop),
    ].toSorted(),
  );
});

const plain = (mode: Mode, text: string) => ({ mode, content: texts.encode(text) });
/** What an edit of ours cannot write. Each is a file of the commit before, and the same path in the bad commit. The last has a folder there. */
const modes = {
  "a new executable": [undefined, plain("100755", "x")],
  "made executable": [plain("100644", "x"), plain("100755", "x")],
  "made executable with new text": [plain("100644", "x"), plain("100755", "y")],
  "not executable any more": [plain("100755", "x"), plain("100644", "x")],
  "a new link": [undefined, plain("120000", "plain")],
  "a file made a link": [plain("100644", "x"), plain("120000", "plain")],
  "a link made a file": [plain("120000", "plain"), plain("100644", "x")],
  "a link changed": [plain("120000", "plain"), plain("120000", "a")],
  "a link removed": [plain("120000", "plain"), undefined],
  "a submodule": [undefined, plain("100644", "x")],
  "a file where a folder was": [plain("100644", "x"), plain("100644", "x")],
} as const;

// Plant: check each commit just before its own write.
it.effect.prop(
  "N9 a commit an edit cannot make is refused before the first write, wherever it stands and whatever is beside it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts) {
        const to = yield* ready(w, start);
        for (const [name, [was, is]] of Object.entries(modes))
          for (const place of [0, 1, 2])
            for (const beside of [true, false]) {
              const folder = name === "a file where a folder was";
              const stood = folder ? "odd/below" : "odd";
              const base = yield* w.plain(to.base, new Map([[stood, was]]), "base");
              const ids: [CommitId, ...CommitId[]] = [
                yield* w.plain(base, new Map([["good0", plain("100644", "0")]]), "good"),
              ];
              if (place === 0) ids.pop();
              for (let at = Math.min(place, 1); at < 3; at++)
                ids.push(
                  yield* w.plain(
                    ids.at(-1) ?? base,
                    new Map([
                      ...(at === place && folder ? [[stood, undefined] as const] : []),
                      ...(at === place ? [["odd", is] as const] : []),
                      ...(at !== place || beside
                        ? [["good" + at, plain("100644", start + place)] as const]
                        : []),
                    ]),
                    "commit " + at,
                  ),
                );
              const of = { job: "job", turn: [start, name, place, beside].join() };
              // The base has its own files, so the branch must stand on it before the edit goes on it.
              let from: Ready = { ...to, at: yield* w.site(), base };
              if (start === "push") {
                yield* w.point(from.at.branch, base);
                const { id } = yield* w.openBy(from.at.branch, {});
                from = { ...from, head: base, change: id.number };
              }
              yield* w.accept(ids, base, of);
              w.meet({ submodule: name === "a submodule" ? ids[place] : undefined });
              const b = w.bindingOf(from.at, w.request());
              expect(yield* w.publish(b, naming(from, ids, of)), of.turn).toEqual(
                refused(folder ? "path" : "mode", from.head),
              );
              expect(yield* w.causeOf(b), of.turn).toEqual(
                folder ? { tag: "NotAFile", path: "odd" } : { tag: "NeedsMode", path: null },
              );
              expect(w.sends(), of.turn).toBe(0);
              expect(w.calls(), of.turn).not.toContain("files");
            }
      }
    }),
  depth,
);

// Plant: save the path of a refusal whatever its length.
it.effect.prop(
  "N9 a refusal keeps the path it is about, and leaves out one that no file can have, so its answer always fits",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const start of starts)
        for (const [long, kept] of [
          [4096, true],
          [4097, false],
          [2_000_001, false],
        ] as const) {
          const to = yield* ready(w, start);
          const path = "p".repeat(long);
          const base = yield* w.plain(to.base, new Map([[path + "/x", plain("100644", "x")]]), "a");
          const bad = yield* w.plain(
            base,
            new Map([
              [path + "/x", undefined],
              [path, plain("100644", "x")],
            ]),
            "b",
          );
          const of = { job: "job", turn: start + long };
          yield* w.accept([base, bad], to.base, of);
          w.meet({});
          const b = w.bindingOf(to.at, w.request());
          const answer = yield* w.publish(b, naming(to, [base, bad], of));
          expect(answer, `${start} ${long}`).toEqual(refused("path", to.head));
          expect(w.sends()).toBe(0);
          expect(yield* w.causeOf(b)).toEqual({ tag: "NotAFile", path: kept ? path : null });
        }
    }),
  depth,
);

// Plant: save the edit's files in `asked`.
it.effect.prop(
  "N10 no saved row and no span holds a file's content, whether the publish lands, waits, is refused or loses its edit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const spans: Tracer.Span[] = [];
      const delegate = yield* Tracer.Tracer;
      const tracer = Tracer.make({
        span: (options) => {
          const span = delegate.span(options);
          spans.push(span);
          return span;
        },
      });
      const w = yield* world(draw);
      const mark = "content-mark-" + draw.word;
      const marked = [
        { message: "one", edit: write("made", mark + "one") },
        { message: "two", edit: { ...write("made", mark + "two"), ...write("b", "x" + mark) } },
      ];
      for (const start of starts)
        for (const ends of ["lands", "waits", "refused", "gone", "mode"] as const) {
          const to = yield* ready(w, start);
          const ids = yield* w.make(marked, to.base);
          if (!isReadonlyArrayNonEmpty(ids)) continue;
          if (ends === "mode")
            ids.push(yield* w.plain(ids.at(-1)!, new Map([["odd", plain("100755", mark)]]), "odd"));
          const of = { job: "job", turn: start + ends };
          yield* w.accept(ids, to.base, of);
          const b = w.bindingOf(to.at, w.request());
          const ask = naming(to, ids, of);
          expect(JSON.stringify(ask).length).toBeLessThan(1000);
          w.meet({
            ...(ends === "waits" ? { lose: { at: 1, how: "landed" as const } } : {}),
            ...(ends === "refused" ? { refuse: { at: 1 } } : {}),
            ...(ends === "gone" ? { git: lossOf("a file", ids.at(-1)!) } : {}),
          });
          const exit = yield* Effect.exit(w.publish(b, ask)).pipe(Effect.withTracer(tracer));
          expect(Exit.isSuccess(exit)).toBe(ends !== "waits");
          yield* w.settle(b, ask).pipe(Effect.withTracer(tracer));
        }
      const kept: string[] = [];
      for (const stream of yield* w.streams) kept.push(JSON.stringify(yield* w.rowsOf(stream)));
      expect(kept.some((rows) => rows.includes(w.root))).toBe(true);
      expect(spans.length).toBeGreaterThan(0);
      const shown = spans.map((span) =>
        JSON.stringify([
          span.name,
          [...span.attributes],
          // What a span that failed shows of why. Nobody exports what one that worked returned.
          span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
            ? [span.status.exit.cause, Cause.pretty(span.status.exit.cause)]
            : [],
        ]),
      );
      // Base64 of the same bytes shifts by where they start, so each start is looked for.
      const forms = [mark, ...["", "x", "xx"].map((pad) => Base64.encode(pad + mark).slice(4, -4))];
      for (const text of [...kept, ...shown])
        for (const form of forms) expect(text).not.toContain(form);
    }),
  depth,
);
