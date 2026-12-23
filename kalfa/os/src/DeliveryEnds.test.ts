// What becomes of a delivery whose job is over: a stop takes its entry out, a kill only looks, and a merge that got there first is told.
import { expect, it } from "@effect/vitest";
import { ChangeRequest, Errors } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Option, Redacted, Schema } from "effect";

import { actions, job, line } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import { depth, draws, proof, queued, stranger, world } from "./Deliveries.test-support.ts";
import { settleEnded } from "./DeliveryEnds.ts";
import type { Action } from "./DeliveryRows.test-support.ts";
import { BranchRefused, QueueHosts } from "./index.ts";
import { counted } from "./PostCost.test-support.ts";
import { id } from "./Send.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Site = Effect.Success<ReturnType<World["site"]>>;
type Binding = ReturnType<World["bindingOf"]>;
type Plan = Parameters<World["meet"]>[0];

const upTo = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
const allowed = Effect.fnUntraced(function* (w: World) {
  const at = yield* w.site({ ["file-" + id()]: "mine\n" });
  yield* w.approve(at.change, at.c1);
  return at;
});
/** One round of the loop, over fresh hosts, as a computer that just started runs it. */
const round = (w: World) =>
  Effect.suspend(() =>
    settleEnded.pipe(
      Effect.provideService(Ledger, w.log),
      Effect.provideService(QueueHosts, w.hosts()),
    ),
  );
/** The rows of one delivery, by their kind. */
const rowsOf = (w: World, { request }: Binding) =>
  Effect.map(w.rows, (all) =>
    all
      .filter(({ body }) => Schema.is(Schema.Struct({ request: Schema.Literal(request) }))(body))
      .map(({ type }) => type),
  );
const isMerged = (w: World, commit: CommitId) =>
  Effect.gen(function* () {
    return yield* w.git.isAncestor(commit, (yield* w.headOf(w.main))!);
  }).pipe(Effect.orDie);
/** A push to the change's branch, as a person does it. */
const pushOn = Effect.fnUntraced(function* (w: World, at: Site) {
  const next = yield* w.commit([at.c1], { ["next-" + at.n]: "next\n" });
  yield* w.push(at.source, next);
  return next;
});

/** A person ends the job of a delivery. Answers what the project says of its change from then on. */
const over = Effect.fnUntraced(function* (
  w: World,
  { job: { name, id: process } }: Site,
  action: Action,
) {
  const send = (yield* controls({ project: w.project, place: w.computer }, [
    w.senders[0],
  ])).forRunner(w.runner, w.issuer);
  const ask = job({ name, id: process, room: w.room, computer: w.computer }, action, id());
  const say = Effect.map(send(line(ask), "prompt", ask), (reply) => {
    expect(reply._tag).toMatch(/^end/u);
    const all = "risks" in reply ? (reply.risks ?? []) : [];
    return all.filter((text) => /change \d/iu.test(text)).join(" / ");
  });
  yield* say;
  return Effect.orDie(say);
});
const mayMerge = "It may still merge.";
const its = ({ change, c1 }: Site) => `${change.number} (${c1.slice(0, 7)})`;
const isOut = (at: Site) => `Change ${its(at)} is out of the queue. It did not merge.`;
const mergedAs = (at: Site, commit: CommitId | undefined, first = "") =>
  `Change ${its(at)} merged${first} as ${commit?.slice(0, 7)}.`;

const asks = ["answered", "its answer is lost", "it arrives late"] as const;
/** A delivery that asked for its change to be queued, and what became of that request. */
const asked = Effect.fnUntraced(function* (w: World, how: (typeof asks)[number]) {
  const at = yield* allowed(w);
  const b = w.bindingOf(at);
  w.meet(how === "answered" ? {} : { lose: how === "it arrives late" ? "never" : "landed" });
  yield* w.look(b);
  w.meet({});
  return { at, b };
});
const merges = ["none", "before the stop", "beside", "half before", "half after", "late"] as const;

// Plants: take the reply of a withdrawal for the end; save `left` before the host shows it; owe nothing; forget the merge that came first.
it.effect.prop(
  "DW1 a stop against a merge, in each order and with any call killed or any reply lost: it ends as out or as merged first, once, and what was said to be out never merges",
  { ...draws, cut: upTo(30), step: upTo(30), lost: upTo(2) },
  ({ cut, step, lost, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const seen = { killed: 0, out: 0, first: 0 };
      let turn = 0;
      for (const how of asks)
        for (const merge of merges) {
          turn++;
          const name = `${how}, merge ${merge}, turn ${turn}`;
          const { at, b } = yield* asked(w, how);
          if (merge === "before the stop") yield* w.merge;
          // Only an entry that waits there can be half merged.
          const half =
            how !== "it arrives late" && (merge.startsWith("half") || merge === "late")
              ? yield* w.mergeHalf(merge === "half after")
              : undefined;
          const says = yield* over(w, at, "stop");
          expect(yield* says, name).toBe(`Taking change ${its(at)} out of the queue. ${mayMerge}`);
          const lose = ([undefined, "landed", "never"] as const)[(lost + turn) % 3];
          let calls = 0;
          const beside = (step + turn * 5) % 12;
          const plan = (kill: number): Plan => ({
            kill,
            ...(lose ? { loseOut: lose } : {}),
            before: () =>
              merge !== "none" && calls++ === beside ? Effect.asVoid(w.merge) : Effect.void,
          });
          for (const kill of [(cut + turn * 3) % 6, (cut + turn * 7) % 14]) {
            w.meet(plan(kill));
            yield* Effect.exit(round(w));
            if (w.calls().length === kill + 1) seen.killed++;
          }
          if (merge === "late") yield* half?.late ?? Effect.void;
          // A merge that is half done is settled once the target has moved on.
          else if (half)
            yield* w.push(
              w.main,
              yield* w.commit([(yield* w.headOf(w.main))!], { ["on-" + at.n]: "on\n" }),
            );
          let wasOut = false;
          for (let n = 0; n < 6; n++) {
            w.meet({});
            yield* round(w);
            const said = yield* says;
            // The words are the promise: once they are said, no merge comes any more.
            if (wasOut) expect(said, name).toBe(isOut(at));
            wasOut = said === isOut(at);
            if (wasOut) expect(yield* isMerged(w, at.c1), name).toBe(false);
            if (n === 2) yield* w.arrive;
            yield* w.merge;
          }
          const won = yield* isMerged(w, at.c1);
          const rows = yield* rowsOf(w, b);
          const tally = (type: string) => rows.filter((each) => each === type).length;
          expect([tally("landed"), tally("left")], name).toEqual(won ? [1, 0] : [0, 1]);
          expect(tally("leaving"), name).toBeLessThanOrEqual(1);
          const said = yield* says;
          if (won) expect(said, name).toMatch(/ merged first, as [0-9a-f]{7}\.$/u);
          else expect(said, name).toBe(isOut(at));
          if (won) seen.first++;
          else seen.out++;
          // It is over, so nobody asks the host for it.
          w.meet({});
          yield* round(w);
          expect(w.calls(), name).toEqual(["ledger"]);
        }
      for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(0);
    }),
  { ...depth, timeout: 60_000 },
);

const fates = ["merged", "taken out", "nobody known", "closed", "another commit"] as const;
// Plants: treat a kill as a stop; save an end that no reading showed.
it.effect.prop(
  "DW2 after a kill nothing is taken out and nothing is sent: a later merge is saved once, and so is what somebody else did to the entry",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const how of asks)
        for (const fate of fates) {
          const name = `${how}, ${fate}`;
          const { at, b } = yield* asked(w, how);
          const says = yield* over(w, at, "kill");
          const open = yield* says;
          expect(open, name).toContain(mayMerge);
          for (const _again of [1, 2]) {
            w.meet({});
            yield* round(w);
            expect(yield* says, name).toBe(open);
          }
          const waits = yield* w.requestOf(at.change);
          expect(waits === undefined, name).toBe(how === "it arrives late");
          yield* w.arrive;
          const entry = (yield* w.requestOf(at.change))!;
          let last = "";
          let plan: Plan = {};
          if (fate === "merged") last = mergedAs(at, yield* w.merge);
          else if (fate === "closed") {
            yield* w.takeOut(at.change, at.c1, entry, stranger);
            plan = { over: closed };
            last = `Change ${its(at)} did not merge.`;
          } else if (fate === "another commit") {
            yield* w.takeOut(at.change, at.c1, entry, stranger);
            const next = yield* pushOn(w, at);
            yield* w.check(next);
            yield* w.approve(at.change, next);
            yield* w.enqueue(at.change, next);
            expect(yield* w.merge, name).toBeDefined();
            last = `Change ${its(at)} did not merge.`;
          } else {
            yield* w.takeOut(at.change, at.c1, entry, stranger);
            if (fate === "nobody known") w.forget(entry);
            const who = fate === "nobody known" ? "Someone" : "stranger";
            last = `${who} took change ${its(at)} out of the queue.`;
          }
          for (const _again of [1, 2]) {
            w.meet(plan);
            yield* round(w);
            expect(yield* says, name).toBe(last);
            expect([w.sends(), w.outs()], name).toEqual([0, 0]);
          }
          const rows = yield* rowsOf(w, b);
          expect(
            rows.filter((type) => type === "landed" || type === "left"),
            name,
          ).toEqual([fate === "merged" ? "landed" : "left"]);
        }
    }),
  { ...depth, timeout: 60_000 },
);
/** The local host cannot close a change yet, so its answer is changed. */
const closed: NonNullable<Plan["over"]> = (hosts) => ({
  place: (change) =>
    Effect.map(
      hosts.place(change),
      Option.map((place) => {
        if (!Schema.is(ChangeRequest.Open)(place.change)) return place;
        const { _tag, ...fields } = place.change;
        return { ...place, change: new ChangeRequest.Closed(fields) };
      }),
    ),
});

// Plant: wait for a request that the host refused.
it.effect.prop(
  "DW2 a job whose every request was refused ends with nothing in the queue, and its delivery is over at the first round",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions) {
        const at = yield* allowed(w);
        const b = w.bindingOf(at);
        w.meet({ say: new Errors.NotReady({ missing: [{ _tag: "commit" }] }) });
        yield* w.look(b);
        const says = yield* over(w, at, action);
        w.meet({});
        yield* round(w);
        expect((yield* rowsOf(w, b)).slice(-2), action).toEqual(["leaving", "left"]);
        expect([yield* says, w.sends(), w.outs()], action).toEqual(["", 0, 0]);
        yield* round(w);
        expect(w.calls().at(-1), action).toBe("ledger");
      }
    }),
  depth,
);

// Plants: end the round at the first error; catch only typed errors.
it.effect.prop(
  "DW4 a delivery whose host cannot be read, or whose look breaks, saves nothing and holds up no other, and goes on once it can be read",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions)
        for (const breaks of [
          new Errors.HostUnavailable({ cause: Redacted.make("private") }),
          "defect",
        ])
          for (const bad of [0, 1]) {
            const both = [yield* asked(w, "answered"), yield* asked(w, "answered")];
            const lines = [];
            for (const { at } of both) lines.push(yield* over(w, at, action));
            const before = yield* rowsOf(w, both[bad]!.b);
            // A kill has something to tell only once they merged.
            if (action === "kill") for (const _each of both) yield* w.merge;
            const broken = both[bad]!.at.change.number;
            w.meet({
              over: (hosts) => ({
                place: (change) =>
                  change.number !== broken
                    ? hosts.place(change)
                    : breaks === "defect"
                      ? Effect.die(breaks)
                      : Effect.fail(breaks as Errors.HostUnavailable),
              }),
            });
            yield* round(w);
            // Its end may be on record, but nothing says what became of it.
            const after = yield* rowsOf(w, both[bad]!.b);
            expect(after.filter((type) => type !== "leaving")).toEqual(before);
            expect(yield* lines[bad]!).toContain(mayMerge);
            expect(yield* lines[1 - bad]!).not.toContain(mayMerge);
            w.meet({});
            yield* round(w);
            expect(yield* lines[bad]!).not.toContain(mayMerge);
          }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: read `held` as `gone`.
it.effect.prop(
  "DW5 the entry of a job that is live, or only down for now, is not looked at, and one of a job that ended by itself is looked at and left there",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { at, b } = yield* asked(w, "answered");
      const rows = yield* rowsOf(w, b);
      const quiet = Effect.gen(function* () {
        w.meet({});
        yield* round(w);
        expect(w.calls()).toEqual(["ledger"]);
        expect(yield* rowsOf(w, b)).toEqual(rows);
      });
      yield* quiet;
      yield* at.job.fall;
      yield* quiet;
      yield* at.job.rise;
      yield* quiet;
      yield* at.job.fall;
      yield* at.job.release;
      w.meet({});
      yield* round(w);
      expect(w.calls()).toContain("entry");
      expect([w.sends(), w.outs()]).toEqual([0, 0]);
      expect(yield* w.requestOf(at.change)).toBeDefined();
      yield* w.merge;
      yield* round(w);
      expect(yield* rowsOf(w, b)).toEqual([...rows, "landed"]);
    }),
  depth,
);

// Plants: finish only what a stop owes; take nothing out after a kill, also what was decided before it.
it.effect.prop(
  "DW1 an end that a live job had decided is carried out after the job is over, however it ended, and the push that caused it may be undone by then",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const how of ["stop", "kill", "by itself"] as const) {
        const { at, b } = yield* asked(w, "answered");
        yield* pushOn(w, at);
        w.meet({ loseOut: "never" });
        expect(yield* w.look(b), how).toEqual({ ...queued(at.c1), missing: [proof] });
        expect(yield* w.requestOf(at.change), how).toBeDefined();
        if (how === "by itself") yield* at.job.stop;
        const says = how === "by itself" ? undefined : yield* over(w, at, how);
        yield* w.push(at.source, at.c1);
        w.meet({});
        yield* round(w);
        expect(w.outs(), how).toBe(1);
        expect(yield* w.requestOf(at.change), how).toBeUndefined();
        expect((yield* rowsOf(w, b)).slice(-2), how).toEqual(["leaving", "left"]);
        if (says) expect(yield* says, how).toBe(isOut(at));
        expect(yield* w.merge, how).toBeUndefined();
      }
    }),
  depth,
);

// Plants: owe every fact of the question; end the maker's delivery and forget the one that was stopped.
it.effect.prop(
  "DW1 a stop of a job that only follows an entry leaves the one of a live job and one made by hand, and takes out the one that an ended job left behind",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const maker of ["live", "held", "gone", "by hand"] as const) {
        const at = yield* allowed(w);
        const b = w.bindingOf(at);
        w.meet({});
        if (maker === "by hand") yield* w.enqueue(at.change, at.c1);
        else yield* w.look(b);
        const other = { ...at, job: yield* w.start(Process.Name.make("watch" + at.n), w.entry) };
        const watch = w.bindingOf(other, "observe");
        expect(yield* w.look(watch), maker).toEqual(queued(at.c1));
        if (maker === "held") yield* at.job.fall;
        if (maker === "gone") yield* at.job.stop;
        const says = yield* over(w, other, "stop");
        const leaves = maker !== "gone";
        expect(yield* says, maker).toBe(
          leaves
            ? `Change ${its(at)} is queued. Stop leaves it there. ${mayMerge}`
            : `Taking change ${its(at)} out of the queue. ${mayMerge}`,
        );
        for (const _again of [1, 2]) {
          w.meet({});
          yield* round(w);
        }
        expect((yield* w.requestOf(at.change)) !== undefined, maker).toBe(leaves);
        const merged = yield* w.merge;
        expect(merged !== undefined, maker).toBe(leaves);
        w.meet({});
        yield* round(w);
        expect(yield* says, maker).toBe(leaves ? mergedAs(at, merged) : isOut(at));
        expect((yield* rowsOf(w, watch)).at(-1), maker).toBe(leaves ? "landed" : "left");
        if (maker === "gone") expect((yield* rowsOf(w, b)).at(-1)).toBe("left");
      }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: tell the end while an entry of the same commit that somebody else made still waits.
it.effect.prop(
  "DW1 while another entry of the same commit waits, the stopped job's change is not said to be out, and it ends with that entry",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const merges of [true, false]) {
        const { at } = yield* asked(w, "it arrives late");
        const entry = "by hand " + at.n;
        yield* w.enqueue(at.change, at.c1, entry);
        const says = yield* over(w, at, "stop");
        for (const _again of [1, 2]) {
          w.meet({});
          yield* round(w);
          expect(yield* says).toContain(mayMerge);
        }
        // It has its answer too late, and makes no entry.
        yield* w.arrive;
        expect(yield* w.requestOf(at.change)).toBe(entry);
        let last = isOut(at);
        if (merges) last = mergedAs(at, yield* w.merge, " first,");
        else yield* w.takeOut(at.change, at.c1, entry, stranger);
        w.meet({});
        yield* round(w);
        expect(yield* says).toBe(last);
        yield* w.merge;
        expect(yield* isMerged(w, at.c1)).toBe(merges);
      }
    }),
  depth,
);

// Plant: let `leave` save an end for a process that is gone.
it.effect.prop(
  "DW2 a look that began before the kill and is slower than it saves no end that takes the entry out",
  { ...draws, nth: upTo(8) },
  ({ nth, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let early = 0;
      for (const at of [nth, 3, 5, 7]) {
        const { at: site, b } = yield* asked(w, "answered");
        const next = yield* pushOn(w, site);
        let calls = 0;
        let isLeaving = false;
        w.meet({
          before: () =>
            calls++ === at
              ? Effect.gen(function* () {
                  isLeaving = (yield* rowsOf(w, b)).includes("leaving");
                  yield* Effect.asVoid(over(w, site, "kill"));
                }).pipe(Effect.orDie)
              : Effect.void,
        });
        const exit = yield* Effect.result(w.look(b));
        if (calls <= at || isLeaving) continue;
        early++;
        expect(exit).toMatchObject({ failure: { _tag: "BranchRefused", reason: "denied" } });
        expect(w.outs()).toBe(0);
        w.meet({});
        yield* round(w);
        expect(w.outs()).toBe(0);
        expect(yield* rowsOf(w, b)).not.toContain("leaving");
        // The entry of the old commit is there, and the push may be undone.
        yield* w.push(site.source, site.c1);
        expect(yield* w.merge, String(next)).toBeDefined();
      }
      expect(early).toBeGreaterThan(0);
    }),
  depth,
);

// Plant: answer the look with the end that only the rows know.
it.effect.prop(
  "DW1 a look of the stopped job that comes after its end is refused, as any look of a job that is gone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { at, b } = yield* asked(w, "answered");
      yield* Effect.asVoid(over(w, at, "stop"));
      for (const loseOut of ["never", undefined] as const) {
        w.meet(loseOut ? { loseOut } : {});
        yield* round(w);
        const refused = yield* Effect.flip(w.look(b));
        expect(Schema.is(BranchRefused)(refused)).toBe(true);
        expect(refused).toMatchObject({ reason: "denied" });
      }
    }),
  depth,
);

// Plant: read the whole stream each round.
it.effect.prop(
  "a round with no new rows reads only the last row of what it holds, however long the history is",
  {
    ...draws,
    more: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 30 }))),
  },
  ({ more, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { cost, ledger } = counted(w.runner);
      const hosts = w.hosts();
      const go = Effect.gen(function* () {
        [cost.rows, cost.bytes] = [0, 0];
        w.meet({});
        yield* settleEnded.pipe(
          Effect.provideService(Ledger, ledger),
          Effect.provideService(QueueHosts, hosts),
        );
        return cost.rows;
      });
      const live = yield* asked(w, "answered");
      const killed = yield* asked(w, "answered");
      yield* Effect.asVoid(over(w, killed.at, "kill"));
      yield* go;
      // The last row of the deliveries, of the endings, and of each process whose delivery is open.
      expect(yield* go).toBeLessThanOrEqual(4);
      for (let n = 1; n <= more; n++)
        yield* w.runner.append("os/deliveries", EntryId.make(`more-${draw.id}-${n}`), {
          type: "answered",
          body: {
            _tag: "answered",
            project: w.project,
            repository: w.repository,
            name: live.b.name,
            id: live.b.id,
            request: live.b.request,
            try: n + 1,
            said: "NotReady",
            earlier: false,
          },
        });
      expect(yield* go).toBeGreaterThan(more);
      expect(yield* go).toBeLessThanOrEqual(4);
      expect(w.calls()).toContain("entry");
    }),
  depth,
);
