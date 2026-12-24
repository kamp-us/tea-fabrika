// What a person is told of a commit once a job that waited for it is over, over whole histories of two jobs, held against what the code host has.
import { expect, it } from "@effect/vitest";
import { Errors } from "@kalfa/codehost";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { draws, stranger, world } from "./Deliveries.test-support.ts";
import { known } from "./Deliveries.ts";
import {
  allowed,
  closed,
  isMerged,
  mayMerge,
  over,
  type Plan,
  pushOn,
  questionOf,
  round,
  rowsOf,
} from "./DeliveryEnds.test-support.ts";
import { id } from "./Send.test-support.ts";

/** Two jobs follow one commit, `a` with three deliveries and `b` with two. A look of a job that is over goes on too, as a slow computer makes it. */
const looks = ["a ready", "a observe", "a again", "b ready", "b observe"] as const;
/** What a person, the host or the network does to the change. `out`: somebody takes out what waits. `arrive`: each late request gets there now. */
const host = ["hand", "out", "push", "return", "arrive", "merge", "close"] as const;
const ends = ["stop a", "kill a", "stop b", "kill b"] as const;
const alone = ["a ends", "b ends"] as const;
type Beside = (typeof host)[number] | (typeof ends)[number] | (typeof alone)[number];
type What = (typeof looks)[number] | "round" | Beside;
/**
 * What goes wrong with what a look or a round sends: a request to queue, a withdrawal. A number: the project dies just after that call. `lost`: it
 * lands and its reply does not. `never`: it does not even get there, and a request to queue may still arrive.
 */
type Trouble = "" | "lost" | "never" | "stuck" | number;
const troubles = {
  "": {},
  lost: { lose: "landed", loseOut: "landed" },
  never: { lose: "never", loseOut: "never" },
  stuck: { lose: "landed", loseOut: "never" },
} as const;
/** A call that a look or a round makes, by its place or as the one that sends the request, and what happens just before it. */
type At = readonly [number | "send", ...(readonly Beside[])];
type Step = readonly [What, Trouble?, ...(readonly At[])];
type History = readonly Step[];

const plain = (...all: readonly What[]): History => all.map((what) => [what]);
const one = <const T extends readonly string[]>(all: T) => Arbitrary.schema(Schema.Literals(all));
const upTo = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
/** What tends to matter only together, and any one thing. */
const together = {
  "take turns": ["out", "hand"],
  "beat it": ["hand", "merge"],
  "late and merged": ["arrive", "merge"],
  "late and replaced": ["arrive", "out", "hand"],
  "put back": ["push", "return", "hand"],
} as const;
const isTogether = Schema.is(Schema.Literals(Object.keys(together) as (keyof typeof together)[]));
const besides = Arbitrary.map(
  one([
    ...host,
    ...host,
    "a ends",
    "b ends",
    ...(Object.keys(together) as (keyof typeof together)[]),
  ]),
  (what): readonly Beside[] => (isTogether(what) ? together[what] : [what]),
);
const place = Arbitrary.map(Arbitrary.all([upTo(3), upTo(16)]), ([kind, nth]) =>
  kind === 0 ? ("send" as const) : nth,
);
const at = Arbitrary.map(Arbitrary.all([place, besides]), ([nth, all]): At => [nth, ...all]);
const trouble = Arbitrary.map(
  Arbitrary.all([one(["", "", "", "", "lost", "never", "stuck", "dies"]), upTo(16)]),
  ([what, nth]): Trouble => (what === "dies" ? nth : what),
);
const stepOf = <const T extends readonly What[]>(all: T) =>
  Arbitrary.map(
    Arbitrary.all([one(all), trouble, Arbitrary.array(at, { minLength: 0, maxLength: 2 })]),
    ([what, wrong, beside]): Step => [what, wrong, ...beside],
  );
/** Where most of it begins: a job made an entry, or somebody did, and the other job may follow it. */
const starts = {
  "": [],
  "a asks": [["a ready"]],
  "a asks, b too": [["a ready"], ["b ready"]],
  "a asks, b watches": [["a ready"], ["b observe"]],
  "b asks, a watches": [["b ready"], ["a observe"]],
  "by hand, both watch": [["hand"], ["a observe"], ["b observe"]],
  "by hand, both ask": [["hand"], ["a ready"], ["b ready"]],
  "a is late": [["a ready", "never"]],
} as const satisfies Readonly<Record<string, History>>;
const start = Arbitrary.map(
  one(Object.keys(starts) as (keyof typeof starts)[]),
  (which): History => starts[which],
);
const before = Arbitrary.array(stepOf([...looks, ...looks, ...host, ...alone]), {
  minLength: 0,
  maxLength: 5,
});
/** The end that a person makes: by itself, or before some call of a look or a round. Things may happen right after it, before that call goes on. */
const ending = Arbitrary.map(
  Arbitrary.all([
    one(ends),
    one(["", ...looks, "round"]),
    place,
    trouble,
    Arbitrary.array(besides, { minLength: 0, maxLength: 1 }),
  ]),
  ([end, during, nth, wrong, then]): Step =>
    during === "" ? [end] : [during, wrong, [nth, end, ...then.flat()]],
);
const after = Arbitrary.array(
  stepOf(["round", "round", "round", ...looks, ...looks, ...host, ...ends, ...alone]),
  { minLength: 1, maxLength: 7 },
);
/** The end comes as a request is on its way, and the host answers what happened just after. */
const sending = Arbitrary.map(
  Arbitrary.all([one(["a", "b"]), one(["stop", "kill"]), one(["", "never"]), besides]),
  ([job, action, first, then]): History => [
    ...(first === "" ? [] : [[`${job} ready`, first] as const]),
    [`${job} ready`, "", ["send", `${action} ${job}`, ...then]],
  ],
);
/** One job made the entry and goes on. The other one followed it and is over. Then the entry goes, and the commit is queued again. */
const following = Arbitrary.map(
  Arbitrary.all([
    one(["a", "b"]),
    one(["ready", "observe"]),
    one(["stop", "kill"]),
    one(["out", "push"]),
    trouble,
    upTo(16),
    one(["hand", "beat it", "put back"]),
  ]),
  ([maker, kind, action, goes, wrong, nth, again]): History => {
    const other = maker === "a" ? "b" : "a";
    const back = isTogether(again) ? together[again] : ([again] as const);
    return [
      ...plain(`${maker} ready`, `${other} ${kind}`, `${action} ${other}`, goes),
      [`${maker} ready`, wrong, [nth, ...back]],
    ];
  },
);
const history = Arbitrary.map(
  Arbitrary.all([start, before, ending, after]),
  ([begin, first, end, then]): History => [...begin, ...first, end, ...then],
);
/** The same around the two moments that a free draw seldom hits. */
const narrow = Arbitrary.map(
  Arbitrary.all([one(["sending", "following"]), Arbitrary.all({ sending, following }), after]),
  ([which, about, then]): History => [...about[which], ...then],
);

/** The ways through that a draw may miss. */
const paths: readonly History[] = (["stop", "kill"] as const).flatMap(
  (action): readonly History[] => {
    const end = `${action} a` as const;
    const other = `${action} b` as const;
    return [
      // It followed an entry, lost its change to a push, and asked again once the push was undone.
      ...(["hand", "b ready"] as const).flatMap((maker) =>
        (["a ready", "a observe"] as const).map((look) =>
          plain(maker, look, "b ends", "push", look, "return", "a again", end, "round", "merge"),
        ),
      ),
      // Somebody's entry gets in before its request, and its job ends before it reads the reply.
      ...Array.from({ length: 8 }, (_, n): History => [
        ["a ready", "", [8 + n, "hand"], [9 + n, end]],
        ...plain("round", "merge"),
      ]),
      // One process follows the commit and then asks for it, as `finish_change` does: its entry is there, or somebody took it out, before either
      // of them looked again or after both did. Then somebody queues it by hand.
      ...[
        plain("a observe", "a ready", "a observe"),
        plain("a observe", "a ready", "a observe", "out"),
        plain("a observe", "a ready", "a observe", "out", "a ready", "a observe"),
        plain(
          "a observe",
          "a ready",
          "a observe",
          "out",
          "a ready",
          "a observe",
          "hand",
          "a observe",
        ),
      ].flatMap((first): readonly History[] => [
        [...first, ...plain(end, "round", "merge")],
        ...[1, 3, 5].map((nth): History => [
          ...first,
          ["a observe", "", [nth, end]],
          ...plain("round", "merge"),
        ]),
      ]),
      // Its end is on record and its request never came, and a look of it is slower than the job.
      ...[1, 2, 3, 4, 5, 6, 7].map((nth): History => [
        ["a ready", "never"],
        ["push"],
        ["a ready", "stuck"],
        ...plain("return", "hand"),
        ["a ready", "", [nth, end]],
        ...plain("round", "round", "merge"),
      ]),
      // Its request is on its way as the job ends, and the host refuses it: somebody's entry merged first, or waits.
      [["a ready", "", ["send", end, "hand", "merge"]], ["round"]],
      [["a ready", "never"], ["a ready", "", ["send", end, "arrive", "out", "hand"]], ["round"]],
      // Its first request is still on its way when the host refuses the second one. The refusal leaves no trace there, so the first is judged anew.
      ...[[end, "push"] as const, ["push"] as const].map((all): History => [
        ["a ready", "never"],
        ["a ready", "", ["send", ...all]],
        ...plain(end, "round", "round", "return", "arrive", "round", "merge"),
      ]),
      // The job that made the entry goes on and saves that it is out, while somebody queues the commit again. The other one only watched.
      ...[2, 4, 6, 8, 10].map((nth): History => [
        ...plain("a ready", "b observe", other, "out"),
        ["a ready", "", [nth, "hand"]],
        ...plain("round", "round", "merge"),
      ]),
      [
        ...plain("a ready", "b observe", other, "push", "a ready", "return", "hand"),
        ...plain("round", "round", "merge"),
      ],
    ];
  },
);

/** What was seen, so that a law can say that its histories reach what they are about. */
type Seen = Set<string>;
/**
 * Plays one history on the real local host. Holds the line of each job that a person ended against the host after each saved row and each step.
 *
 * Who can change the host: a person by hand, each job while it goes on, a job that is over (the rounds, for what a stop owes), a request that
 * comes late, a push and its return, the host's merge, and a close. Who can save a row: each delivery of either job, and a round. Each of
 * them can come before the end, between it and the first round, inside a look or a round, and between two rounds.
 *
 * What stays outside, and why:
 * - What is queued after a round read the host for the last time and before it saves the last row, or after that row. Nobody follows the change
 *   any more, and no reading closes that gap. It is drawn, and a line that was right at that reading may stay.
 * - A request of the other job that is still on its way when the last row is saved: the same, once it arrives.
 * - A newer commit of the change that merges (DW2), a change that is opened again (the local host cannot), a merge that is cut off (DW1), a job
 *   that is down for a while (DW5), rows that do not read (HL6, HL7, HL12), and steps of a job (HL4).
 */
const play = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  steps: History,
  seen: Seen,
) {
  const w = yield* world(draw);
  const site = yield* allowed(w);
  const job = yield* w.start(Process.Name.make(`b${site.n}-${id()}`), w.entry);
  const sites = { a: site, b: { ...site, job } };
  const ask = (name: string) => ({ request: EntryId.make(name + site.n) });
  const bindings = {
    "a ready": w.bindingOf(sites.a),
    "a observe": w.bindingOf(sites.a, "observe"),
    "a again": w.bindingOf(sites.a, "ready", ask("again")),
    "b ready": w.bindingOf(sites.b, "ready", ask("b-ready")),
    "b observe": w.bindingOf(sites.b, "observe", ask("b-observe")),
  };
  type Job = keyof typeof sites;
  const owns = { a: new Set<string>(), b: new Set<string>() };
  const jobOf = (what: What) => (/\bb\b/u.test(what) ? "b" : "a");
  const isLook = Schema.is(Schema.Literals(looks));
  const isEnd = Schema.is(Schema.Literals(ends));
  const isAlone = Schema.is(Schema.Literals(alone));
  const name = JSON.stringify(steps);
  for (const each of looks) owns[jobOf(each)].add((yield* known(bindings[each], site.c1)).own);

  let isClosed = false;
  /** The entry that merged, by its request. */
  let merged: string | undefined;
  const isGone = { a: false, b: false };
  /** The requests of each job that never got an answer, also when it died before it sent one. `adrift`: those that may still get to the host. */
  const unanswered = { a: new Set<string>(), b: new Set<string>() };
  const adrift = new Set<string>();
  const isUnknown = (request: string) => w.stateOf(request) === undefined;
  /** By the host alone, the requests through which the commit merged or can still merge: what waits, and what this job sent. */
  const able = (job: Job) =>
    Effect.gen(function* () {
      if (merged) return [merged];
      const entry = w.waits(site.change, site.c1) ? yield* w.requestOf(site.change) : undefined;
      const late = [...unanswered[job]].filter((own) => adrift.has(own) && isUnknown(own));
      return isClosed ? [] : [...(entry ? [entry] : []), ...late];
    });

  interface Line {
    readonly job: Job;
    readonly text: Effect.Effect<string>;
    final?: string;
  }
  const lines: Line[] = [];
  /** What `able` said at the last reading of the queue in this round. A last row can say no more than that. */
  let reading: Readonly<Record<Job, readonly string[]>> | undefined;
  const hold = Effect.fnUntraced(function* (where: string, isQuiet = false) {
    for (const line of lines) {
      const text = yield* line.text;
      const label = `${name} ${line.job} ${where}: ${text}`;
      if (line.final !== undefined && text === line.final) continue;
      expect(line.final, label).not.toBe("");
      if (text.includes(" merged")) {
        expect(merged, label).toBeDefined();
        seen.add(line.final === undefined ? "merged" : "merged after all");
      } else {
        // What was once final stays as it is, unless a merge came after all.
        expect(line.final, label).toBeUndefined();
        expect(text, label).not.toBe("");
        const can = yield* able(line.job);
        if (text.includes(mayMerge)) {
          // The host keeps nothing of a request that it refused, so nobody can tell that one from one still on its way.
          const isUnsure = !isClosed && [...unanswered[line.job]].some(isUnknown);
          if (isQuiet) expect(!merged && (can.length > 0 || isUnsure), label).toBe(true);
          seen.add("may merge");
          continue;
        }
        const before = reading?.[line.job];
        expect(before ? can.filter((each) => before.includes(each)) : can, label).toEqual([]);
        seen.add("over");
      }
      line.final = text;
    }
  });

  /** The entry that waited when a look of a delivery last said that its commit is queued. */
  const shown = new Map<What, string | undefined>();
  /** How many rows are held against the host. */
  let rows = 0;
  /** What happens beside the jobs. One that cannot be done now changes nothing. */
  const happen = (what: Beside): Effect.Effect<void> =>
    Effect.gen(function* () {
      const job = jobOf(what);
      if (isAlone(what)) {
        if (!isGone[job]) yield* sites[job].job.stop;
        isGone[job] = true;
      } else if (isEnd(what)) {
        if (isGone[job]) return;
        isGone[job] = true;
        const action = what.startsWith("stop") ? "stop" : "kill";
        const question = yield* questionOf(w, sites[job], action);
        const entry = yield* w.requestOf(site.change);
        // What a live job was just shown and still waits, a person is asked about.
        if (
          entry &&
          w.waits(site.change, site.c1) &&
          looks.some((each) => jobOf(each) === job && shown.get(each) === entry)
        )
          expect(question, name).toContain(mayMerge);
        const text = yield* over(w, sites[job], action);
        const isSilent = (yield* text) === "";
        if (isSilent) {
          // Of its own request that may still merge a person is always asked.
          const can = merged ? [] : yield* able(job);
          expect(
            can.filter((each) => owns[job].has(each)),
            name,
          ).toEqual([]);
          seen.add("nothing to tell");
        }
        // Where there was nothing to tell, there never is.
        lines.push({ job, text, ...(isSilent ? { final: "" } : {}) });
        rows = (yield* w.rows).length;
        yield* hold("at its end");
      } else if (what === "push") {
        if (!isClosed && (yield* w.headOf(site.source)) === site.c1) yield* pushOn(w, site);
      } else if (what === "return") yield* w.push(site.source, site.c1);
      else if (what === "out" || what === "close") {
        const entry = yield* w.requestOf(site.change);
        if (entry) yield* w.takeOut(site.change, site.c1, entry, stranger);
        isClosed ||= what === "close" && !merged;
      } else if (isClosed) adrift.clear();
      else if (what === "hand") yield* Effect.exit(w.enqueue(site.change, site.c1));
      else if (what === "arrive") {
        yield* w.arrive;
        adrift.clear();
      } else if (what === "merge") {
        const entry = yield* w.requestOf(site.change);
        yield* w.merge;
        if (yield* isMerged(w, site.c1)) merged ??= entry;
      }
    }).pipe(Effect.scoped, Effect.orDie);

  const run = Effect.fnUntraced(function* ([what, wrong = "", ...beside]: Step, where: string) {
    reading = undefined;
    if (what !== "round" && !isLook(what)) {
      yield* happen(what);
      return yield* hold(where);
    }
    let calls = 0;
    let isDead = false;
    const plan: Plan = {
      ...(typeof wrong === "number" ? {} : troubles[wrong]),
      get say() {
        return isClosed ? new Errors.ChangeRequestEnded({ id: site.change }) : undefined;
      },
      over: (hosts) => ({
        place: (change) =>
          Effect.suspend(() => (isClosed ? closed(hosts).place! : hosts.place)(change)),
        holding: (...asked) =>
          Effect.map(hosts.holding(...asked), (found) => (isClosed ? [] : found)),
      }),
      before: (call) =>
        Effect.gen(function* () {
          if (isDead) return yield* Effect.die("killed");
          const nth = calls++;
          for (const [place, ...all] of beside)
            if (place === nth || (place === call && w.sends() === 0))
              for (const each of all) yield* happen(each);
        }),
      after: (call) =>
        Effect.gen(function* () {
          if (what === "round" && call === "entry")
            reading = { a: yield* able("a"), b: yield* able("b") };
          if (call === "ledger" && lines.length > 0) {
            const all = yield* w.rows;
            if (all.length > rows) {
              rows = all.length;
              const row = all.at(-1)!;
              const said = Schema.is(Schema.Struct({ said: Schema.String }))(row.body)
                ? " " + row.body.said
                : "";
              const by =
                what === "round"
                  ? what
                  : isGone[jobOf(what)]
                    ? "a slow look"
                    : "a look of the other job";
              seen.add(`${by} saved ${row.type}${said}`);
              yield* hold(`${where} after ${all.at(-1)?.type}`);
            }
          }
          if (wrong === calls - 1) {
            isDead = true;
            return yield* Effect.die("killed");
          }
        }).pipe(Effect.orDie),
    };
    w.meet(plan);
    if (what === "round") yield* Effect.exit(round(w));
    else {
      const b = bindings[what];
      const exit = yield* Effect.exit(w.look(b));
      const isQueued =
        exit._tag === "Success" && exit.value._tag === "queued" && !exit.value.missing.length;
      shown.set(what, isQueued ? yield* w.requestOf(site.change) : undefined);
      const { own } = yield* known(b, site.c1);
      if ((yield* rowsOf(w, b)).at(-1) === "asked") unanswered[jobOf(what)].add(own);
      if (w.sends() > 0 && wrong === "never" && !isClosed) adrift.add(own);
    }
    yield* hold(where);
  });

  for (const [n, step] of steps.entries()) yield* run(step, `${n}`);
  for (const where of ["quiet", "arrive", "merge"] as const) {
    if (where !== "quiet") yield* run([where], where);
    // Of two requests of one job the first is only told as over once the second is out, and that takes one more round.
    for (const again of [1, 2]) yield* run(["round"], `${where} ${again}`);
    yield* hold(where, true);
  }
}, Effect.scoped);

const reached = [
  "a look of the other job saved left",
  "a slow look saved answered ChangeRequestEnded",
  "a slow look saved answered EntryWithdrawn",
  "a slow look saved answered NotReady",
  "may merge",
  "merged",
  "nothing to tell",
  "over",
  "round saved landed",
  "round saved left",
];
// Plants: let the last row of another job, or one saved while its job went on, end the line; let a refused request end it, or settle an earlier one
// that has no answer; let a look that is slower than its job save the last row; keep telling of the entry that was asked about when it turned
// out to be another.
it.effect(
  "HL1 scenario: after each step of each written history of two jobs, and after each row, no line tells an end that the host does not hold, and once it is quiet a line says that a change may still merge exactly while it can",
  () =>
    Effect.gen(function* () {
      const seen: Seen = new Set();
      for (const each of paths) yield* play(plainly, each, seen);
      for (const what of reached) expect([...seen]).toContain(what);
    }),
  60_000,
);
/** Names and bytes for the written histories. They play once each: the drawn law varies the rest. */
const plainly = {
  id: 0,
  word: 0,
  order: false,
  left: "a",
  right: "b",
  parts: ["a", "b"],
  bytes: [0],
};
const drawn = {
  arbitrary: { seed: 3846, runs: runsFor({ fast: 40, full: 100 }) },
  timeout: 60_000,
};
it.effect.prop(
  "HL1 the same over drawn histories: looks of both jobs that go on or are over, lost and late requests, a person by hand, a push and its return, a merge, a close, and either end at any call, with the project dying at any call",
  { ...draws, drawn: history },
  ({ drawn, ...draw }) => play(draw, drawn, new Set()),
  drawn,
);
it.effect.prop(
  "HL1 the same over drawn histories that begin as a request is on its way at the end, or as the job that made an entry goes on after the end of the one that followed it",
  { ...draws, drawn: narrow },
  ({ drawn, ...draw }) => play(draw, drawn, new Set()),
  drawn,
);
