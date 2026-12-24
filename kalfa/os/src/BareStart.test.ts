// Ticket 4807: in a person's connected prompt, a program's name starts it with no import. One project in memory, with its real packs, rooms
// and wire, and laptops that joined it. What a name means is written out here from the page: this prompt's imports, then `/bin`, then every
// pack the person may see (.kalfa/guidelines/programs/fabsh.md, "Bringing names in").
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { TreeRefused } from "@kalfa/kernel";
import { Arbitrary, Effect, Option, Schedule, Schema } from "effect";

import { agentRooms } from "./AgentRoom.ts";
import type { Link } from "./Connection.ts";
import { type Held, type Lab, lab, words } from "./Names.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { PackRefused } from "./Pack.ts";
import { roomName } from "./Pause.ts";
import { failed } from "./ProjectFile.ts";
import type { Outcome } from "./RoutingLedger.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const fixed = { id: 5, word: 7, order: false };
const general = "The computer cannot accept this line.";
const theirs = "The project could not accept this line.";
const refusal = (explanation: string) => ({ _tag: "refused", fault: { explanation } });
const accepted = { _tag: "accepted" };

type Op = Parameters<Link["exchange"]>[0];
type Question = Extract<Op, { _tag: "prepare" }>;
/** What a test does to the connection of a laptop. */
interface Net {
  /** This never reaches the project. */
  down: (op: Op) => boolean;
  /** The project does it, and its answer never comes back. */
  loses: (op: Op) => boolean;
  before: (op: Op) => Effect.Effect<unknown, unknown>;
  /** Another question than the laptop's own. */
  asks: (question: Question) => Question;
  /** Another answer than the project's own. */
  says: (op: Op) => Outcome | undefined;
}
const calm: Net = {
  down: () => false,
  loses: () => false,
  before: () => Effect.void,
  asks: (question) => question,
  says: () => undefined,
};
const is = (tag: Op["_tag"]) => (op: Op) => op._tag === tag;

const watched = () => {
  const net = { ...calm };
  const answers: Outcome[] = [];
  const temporary = Effect.suspend(() => Effect.fail(failed("temporary")()));
  const between = (exchange: Link["exchange"]): Link["exchange"] =>
    Effect.fnUntraced(function* (op) {
      if (net.down(op)) return yield* temporary;
      yield* Effect.orDie(net.before(op));
      const sent = op._tag === "prepare" ? net.asks(op) : op;
      const answer = net.says(sent) ?? (yield* exchange(sent));
      if (op._tag === "prepare") answers.push(answer);
      return net.loses(op) ? yield* temporary : answer;
    });
  return { net, answers, between };
};
/** A laptop whose prompt brought nothing in. `answers` is what the project said to each line it was asked about. */
const open = Effect.fnUntraced(function* (f: Lab, path = f.path) {
  const { between, ...seen } = watched();
  return { ...(yield* f.joined(f.people.noor, between, path, false)), ...seen };
});

const Source = Schema.Struct({
  source: Schema.Struct({ registration: Schema.String }),
  version: Schema.String,
});
const Start = Schema.Struct({
  _tag: Schema.Literal("start"),
  alias: Schema.optionalKey(Schema.String),
  start: Schema.Struct({ program: Source, args: Schema.JsonObject }),
});
/** The arguments of a program that was given a call of another one. */
const Inner = Schema.Struct({
  inner: Schema.Struct({ program: Source, args: Schema.JsonObject }),
});
const startOf = Schema.decodeUnknownOption(Schema.Struct({ message: Start }));
/** The starts that the project took in a room, its shared one if none is named, oldest first, but for the job that every project of `lab` has. */
const starts = (f: Lab, room = f.room) =>
  Effect.map(read(f.ledger, "inbox/" + roomName(room)), (rows) =>
    rows
      .flatMap(({ body }) => Option.toArray(startOf(body)))
      .map(({ message: { alias, start } }) => ({
        alias,
        program: start.program.source.registration,
        version: start.program.version,
        args: start.args,
      }))
      .filter(({ alias }) => alias !== "first"),
  );
const named = (f: Lab, room = f.room) =>
  Effect.map(starts(f, room), (all) => all.map(({ alias, program }) => [alias, program]));
/** The programs of a line that names one inside itself, from the outside in. */
const nest = ({
  program,
  args,
}: {
  readonly program: string;
  readonly args: Schema.JsonObject;
}) => {
  const found = [program];
  for (let at: unknown = args; Schema.is(Inner)(at);) {
    found.push(at.inner.program.source.registration);
    at = at.inner.args;
  }
  return found;
};
/** Names of one length, so that two refusals can be the same to the letter. */
const letter = (index: number) => "abcdefghijklmnopqrstuvwxyz"[index]!;
const nameOf = (index: number) => "n" + letter(index);
const upTo = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
const invalid = { _tag: "failed", reason: "invalid" };

/** The packs that everybody in the project sees. */
const visible = ["first", "second"] as const;
/** Names that hold still: `dark` is hidden, and each other name says in which packs it is. */
const still = {
  packs: {
    first: { good: "native", twin: "native", sole: "script", mixt: "native", oddy: "native" },
    second: { twin: "native", mixt: "script", oddy: "unread", lone: "unread" },
    dark: { veil: "native" },
  },
  bin: ["tool"],
} as const;
const steady = Effect.fnUntraced(function* (
  world: Omit<Parameters<typeof lab>[1] & {}, "packs" | "bin"> = {},
) {
  const f = yield* lab(fixed, { ...still, ...world });
  for (const pack of visible) yield* f.show(pack);
  return f;
});

// Fixed: one file nobody can read. Plant: count it as a match.
it.live("B2a pinned: a script that nobody can read is no match", () =>
  Effect.gen(function* () {
    const f = yield* steady();
    const laptop = yield* open(f);
    // The project cannot read this one, and it reads the other script.
    expect(yield* laptop.line("from /packs/second use lone")).toMatchObject(refusal(theirs));
    expect(yield* laptop.line("from /packs/first use sole")).toEqual({ _tag: "local" });
    const other = yield* open(f);
    expect(yield* other.line("lone as a1")).toMatchObject(refusal(general));
    expect(yield* other.line("oddy as a2")).toMatchObject(accepted);
    expect(yield* named(f)).toEqual([["a2", "/packs/first/oddy"]]);
  }).pipe(Effect.scoped),
);

const troubles = [
  ...(["mismatch", "missing", "duplicate", "ambiguous"] as const).map(
    (reason) => new PackRefused({ reason }),
  ),
  ...(["unavailable", "denied", "ended", "unauthenticated", "invalid"] as const).map(
    (reason) => new TreeRefused({ reason }),
  ),
];
// Fixed: every other reason is listed. Plants: skip the pack after any failure; save a line to wait with no program known.
it.live(
  "B2b fixed list: when a pack that has the name cannot say what it is, nothing starts and nothing is saved",
  () =>
    Effect.gen(function* () {
      let trouble: PackRefused | TreeRefused | undefined;
      const f = yield* steady({
        looks: (pack, name) =>
          Effect.suspend(() =>
            trouble && pack === "second" && name === "mixt" ? Effect.fail(trouble) : Effect.void,
          ),
      });
      const laptop = yield* open(f);
      for (const [index, one] of troubles.entries()) {
        trouble = one;
        const told = one._tag + " " + one.reason;
        expect(yield* laptop.line("mixt as a" + index), told).toMatchObject(refusal(general));
        expect(yield* laptop.waiting, told).toEqual([]);
        trouble = undefined;
        yield* laptop.sync;
        expect(yield* named(f), told).toEqual([]);
      }
      // Nothing else was wrong with the line.
      expect(yield* laptop.line("mixt as a9")).toMatchObject(accepted);
      expect(yield* named(f)).toEqual([["a9", "/packs/first/mixt"]]);
    }).pipe(Effect.scoped),
);

// Fixed: one of each kind of argument. Plant: leave the arguments out of the line that is sent.
it.live(
  "B3 fixed list: a bare name starts with its arguments whole, and a wrong one starts nothing",
  () =>
    Effect.gen(function* () {
      const f = yield* steady();
      const laptop = yield* open(f);
      expect(yield* laptop.line("good --text hi as change2")).toMatchObject(accepted);
      expect(yield* laptop.line(`good --text "two words" as c3`)).toMatchObject(accepted);
      expect(yield* laptop.line("tool --text hi as c4")).toMatchObject(accepted);
      for (const line of ["good --wrong 1 as c5", "good --text hi --wrong 1 as c6"])
        expect(yield* laptop.line(line), line).toMatchObject(refusal(general));
      expect(yield* starts(f)).toMatchObject([
        { alias: "change2", program: "/packs/first/good", args: { text: "hi" } },
        { alias: "c3", program: "/packs/first/good", args: { text: "two words" } },
        { alias: "c4", program: "/bin/tool", args: { text: "hi" } },
      ]);
    }).pipe(Effect.scoped),
);

const drops: Readonly<Record<string, Partial<Net>>> = {
  "there is no connection": { down: () => true },
  "the question never arrives": { down: is("prepare") },
  "the answer never comes back": { loses: is("prepare") },
};
// Fixed: every way to have no answer is listed. Plant: leave out the refusal of a bare start with no answer.
it.live(
  "B4 fixed list: with no answer from the project a bare start is refused at once and never starts, and an imported one still waits",
  () =>
    Effect.gen(function* () {
      const f = yield* steady();
      const laptop = yield* open(f);
      yield* laptop.line("from /packs/first use mixt");
      const want: [string, string][] = [];
      for (const [index, [told, drop]] of Object.entries(drops).entries()) {
        Object.assign(laptop.net, drop);
        const saved = (yield* laptop.waiting).length;
        const id = delivery("bare" + index);
        const bare = yield* laptop.line("good as b" + index, id);
        expect(bare, told).toMatchObject(refusal(general));
        expect(yield* laptop.waiting, told).toHaveLength(saved);
        expect((yield* laptop.line("mixt as i" + index))._tag, told).toBe("pending");
        expect((yield* laptop.waiting).length, told).toBeGreaterThan(saved);
        Object.assign(laptop.net, calm);
        yield* laptop.sync;
        want.push(["i" + index, "/packs/first/mixt"]);
        expect(yield* named(f), told).toEqual(want);
        // The line that was refused stays refused. Typed again, it is a new line.
        expect(yield* laptop.line("good as b" + index, id), told).toEqual(bare);
        expect(yield* laptop.line("good as n" + index), told).toMatchObject(accepted);
        want.push(["n" + index, "/packs/first/good"]);
        expect(yield* named(f), told).toEqual(want);
      }
    }).pipe(Effect.scoped),
);

const stops = [
  "the commit is on its way",
  "the commit never arrives",
  "the answer to the commit is lost",
  "the room is not ready",
] as const;
const changes = [
  "nothing changes",
  "a second pack gets the name",
  "the pack is hidden",
  "the name moves to another pack",
  "the program gets a new version",
] as const;

// Plants: look the name up again at the commit; accept any version after a wait; accept a program that was not saved.
for (const stop of stops)
  it.live.prop(
    `B5 property: when ${stop}, whatever changes in the packs meanwhile, the line starts the program it was checked for, once, or nothing`,
    {
      ...draws,
      places: Arbitrary.array(upTo(999), { minLength: changes.length, maxLength: changes.length }),
      again: upTo(2),
    },
    ({ places, again, ...draw }) =>
      Effect.gen(function* () {
        let ready = true;
        const f = yield* lab(draw, {
          packs: { one: { late: "native" }, two: { late: "native" } },
          ready: () => ready,
        });
        yield* f.show("one");
        const laptop = yield* open(f);
        let current = version(1);
        const change = {
          "nothing changes": Effect.void,
          "a second pack gets the name": f.show("two"),
          "the pack is hidden": f.hide("one"),
          "the name moves to another pack": Effect.andThen(f.hide("one"), f.show("two")),
          "the program gets a new version": Effect.map(f.upgrade("one", "late"), (next) => {
            current = next;
          }),
        };
        // Every change, in a drawn order, since each one leaves its rows behind for the next.
        const all = changes
          .map((what, index) => ({ what, index, place: places[index]! }))
          .toSorted((a, b) => a.place - b.place);
        for (const { what, index } of all) {
          const before = (yield* starts(f)).length;
          const since = Effect.map(starts(f), (found) =>
            found.slice(before).map(({ alias, program, version }) => [alias, program, version]),
          );
          const checked = ["l" + index, "/packs/one/late", current];
          let changed = false;
          if (stop === "the commit is on its way")
            laptop.net.before = (op) =>
              Effect.suspend(() => {
                if (op._tag !== "commit" || changed) return Effect.void;
                changed = true;
                return change[what];
              });
          if (stop === "the commit never arrives") laptop.net.down = is("commit");
          if (stop === "the answer to the commit is lost") laptop.net.loses = is("commit");
          ready = stop !== "the room is not ready";
          const line = "late as l" + index;
          const id = delivery("line" + index);
          const reply = yield* laptop.line(line, id);
          if (stop !== "the commit is on its way") {
            expect(reply._tag, what).toBe("pending");
            yield* change[what];
          }
          Object.assign(laptop.net, calm);
          ready = true;
          for (let n = 0; n <= again; n++) yield* laptop.sync;
          const kept =
            stop === "the answer to the commit is lost" ||
            what === "nothing changes" ||
            (what === "a second pack gets the name" && stop !== "the room is not ready");
          expect(yield* since, what).toEqual(kept ? [checked] : []);
          // The same Enter says what came of it, and starts nothing more.
          expect((yield* laptop.line(line, id))._tag, what).toBe(kept ? "accepted" : "refused");
          expect(yield* since, what).toEqual(kept ? [checked] : []);
          // A new Enter is a new line, and means what the packs say now.
          const next = {
            "nothing changes": "one",
            "a second pack gets the name": undefined,
            "the pack is hidden": undefined,
            "the name moves to another pack": "two",
            "the program gets a new version": "one",
          }[what];
          expect((yield* laptop.line("late as m" + index))._tag, what).toBe(
            next ? "accepted" : "refused",
          );
          expect((yield* since).slice(kept ? 1 : 0), what).toEqual(
            next
              ? [["m" + index, `/packs/${next}/late`, next === "one" ? current : version(1)]]
              : [],
          );
          yield* f.show("one");
          yield* f.hide("two");
        }
      }).pipe(Effect.scoped),
    depth,
  );

const waits = stops.slice(1);
// Fixed: every way to have to wait is listed, each with and without the same Enter before the reconnect. The laptop is the installed one, with
// its person's profile. Plants: let the same Enter ask again after a question with no id; send what the profile chose under the old id.
it.live(
  "B13 fixed list: after the person's profile chose another program for the name, the same Enter still means the program it was checked for, once, and a new Enter means the profile's",
  () =>
    Effect.gen(function* () {
      let ready = true;
      const all = waits.flatMap((stop) => [true, false].map((early) => ({ stop, early })));
      const names = all.map((_, index) => nameOf(index));
      // `/bin` comes before the pack, and a profile comes before `/bin`.
      const f = yield* lab(fixed, {
        packs: { two: Object.fromEntries(names.map((name) => [name, "native"] as const)) },
        bin: names,
        ready: () => ready,
      });
      yield* f.show("two");
      const { between, net } = watched();
      const laptop = yield* f.atHome(f.people.noor, between);
      const want: [string, string][] = [];
      for (const [index, { stop, early }] of all.entries()) {
        const told = stop + (early ? ", typed again before the reconnect" : "");
        const name = names[index]!;
        const id = delivery("line" + index);
        const same = laptop.line(`${name} as l${index}`, id);
        if (stop === "the commit never arrives") net.down = is("commit");
        if (stop === "the answer to the commit is lost") net.loses = is("commit");
        ready = stop !== "the room is not ready";
        expect((yield* same)._tag, told).toBe("pending");
        yield* laptop.profile(`from /packs/two use ${names.slice(0, index + 1).join(", ")}`);
        want.push(["l" + index, "/bin/" + name]);
        // The laptop asks about a line that waits for its room. That question has no id, so the same Enter cannot answer it.
        const asks = stop === "the room is not ready";
        if (early)
          for (const _ of [1, 2]) {
            expect((yield* same)._tag, told).toBe(asks ? "confirmationRequired" : "pending");
            expect(want, told).toEqual(expect.arrayContaining(yield* named(f)));
          }
        Object.assign(net, calm);
        ready = true;
        yield* laptop.sync;
        expect(yield* named(f), told).toEqual(want);
        for (const _ of [1, 2, 3]) {
          expect((yield* same)._tag, told).toBe(asks ? "confirmationRequired" : "accepted");
          yield* laptop.sync;
          expect(yield* named(f), told).toEqual(want);
        }
        expect(yield* laptop.line(`${name} as m${index}`), told).toMatchObject(accepted);
        want.push(["m" + index, "/packs/two/" + name]);
        expect(yield* named(f), told).toEqual(want);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const listed = ["good", "gone", "veil", "twin", "sole", "lone", "tool"];
// Fixed: every kind of name is listed. Plant: look the name up before the right to start.
it.live(
  "B6 fixed list: a person who may not start here hears the same for every name, on the screen and on the wire, and the project saves nothing",
  () =>
    Effect.gen(function* () {
      const f = yield* steady();
      yield* f.add("public", "closed", "closed", "own");
      yield* f.grant("closed", "reader");
      yield* f.add("public", "shut", "shut", "own");
      for (const room of ["closed", "shut", "nowhere"]) {
        const laptop = yield* open(f, "/public/" + room);
        const before = yield* f.rows;
        const replies = [];
        for (const name of listed) replies.push(yield* laptop.line(name + " as a1"));
        expect(replies[0], room).toMatchObject(refusal(general));
        for (const [index, name] of listed.entries()) {
          expect(replies[index], room + ", " + name).toEqual(replies[0]);
          expect(laptop.answers[index], room + ", " + name).toEqual(laptop.answers[0]);
        }
        expect(yield* f.rows, room).toEqual(before);
      }
      // The right is what is missing: where the same person may start, the same line does.
      const laptop = yield* open(f);
      expect(yield* laptop.line("good as a1")).toMatchObject(accepted);
    }).pipe(Effect.scoped),
);

/** The places below `/users` where a person can have a prompt, by whether the project hears a bare name typed there and takes it. */
const places = [
  { at: "own folder", asks: false, starts: false },
  { at: "own agents", asks: false, starts: false },
  { at: "own computer", asks: false, starts: false },
  { at: "own agent", asks: true, starts: true },
  { at: "own agent, no right to start", asks: true, starts: false },
] as const;
// Plants: ask the project from every joined room; leave out the rooms of agents; count the folder of agents as one of them.
it.live.prop(
  "B14 property: below /users a bare name is the project's in the room of the person's own agent alone, starts there once if they may start jobs, and is refused everywhere else with no question to the project",
  {
    ...draws,
    keys: Arbitrary.array(upTo(999), { minLength: places.length, maxLength: places.length }),
    names: Arbitrary.all([upTo(25), upTo(25)]),
  },
  ({ keys, names, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, still);
      yield* f.show("first");
      const { noor } = f.people;
      const me = "human:" + noor.human;
      const home = "/users/" + noor.human;
      const roomOf = agentRooms(f.ledger, { project: f.project, sender: f.host });
      const [mine, shut] = names.map((index, n) => "agent-" + letter(index) + n);
      const rooms = [];
      for (const name of [mine!, shut!]) rooms.push(yield* roomOf((yield* f.join(noor, name)).id));
      const [own, closed] = rooms;
      yield* f.grant(closed!, "user", me, "Delete", noor.command);
      const paths = {
        "own folder": home,
        "own agents": home + "/agents",
        "own computer": home + "/computers/laptop",
        "own agent": home + "/agents/" + mine,
        "own agent, no right to start": home + "/agents/" + shut,
      };
      const sorted = places
        .map((place, index) => ({ ...place, key: keys[index]! }))
        .toSorted((a, b) => a.key - b.key);
      const want: [string, string][] = [];
      for (const { at, asks, starts: takes } of sorted) {
        const laptop = yield* open(f, paths[at]);
        const lines = [
          ["good", "/packs/first/good"],
          ["tool", "/bin/tool"],
          ["gone", undefined],
        ] as const;
        for (const [index, [name, means]] of lines.entries()) {
          const told = at + ", " + name;
          const starting = takes && means;
          const reply = yield* laptop.line(`${name} as a${index}`);
          expect(laptop.answers.length, told).toBe(asks ? index + 1 : 0);
          expect(reply, told).toMatchObject(starting ? accepted : refusal(general));
          if (starting) want.push(["a" + index, means]);
          expect(yield* named(f, own), told).toEqual(want);
          for (const room of [closed, f.room]) expect(yield* named(f, room), told).toEqual([]);
        }
        expect(yield* laptop.waiting, at).toEqual([]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Fixed: every reason for a refusal is listed. Plant: show the project's own words.
it.live("B7 fixed list: a refused bare start keeps today's words, and the next line works", () =>
  Effect.gen(function* () {
    const f = yield* steady();
    const laptop = yield* open(f);
    for (const line of [
      "gone as a1",
      "veil as a1",
      "twin as a1",
      "sole as a1",
      "lone as a1",
      "good --wrong 1 as a1",
      "good --inner (gone) as a1",
      "good with { a: @ghost } as a1",
    ])
      expect(yield* laptop.line(line), line).toMatchObject(refusal(general));
    expect(yield* named(f)).toEqual([]);
    expect(yield* laptop.line("good as a1")).toMatchObject(accepted);
  }).pipe(Effect.scoped),
);

// Fixed: the two others who type lines. Plants: drop either check.
it.live(
  "B8 fixed list: the project takes a bare start from a person's own prompt alone, and not from exec, an agent or a summon",
  () =>
    Effect.gen(function* () {
      const looked: string[] = [];
      const f = yield* steady({
        looks: (pack) => Effect.sync(() => void looked.push(pack)),
      });
      const mate = yield* f.join(f.people.noor, "mate");
      const laptop = yield* open(f);
      const others: Readonly<Record<string, Net["asks"]>> = {
        exec: (question) => ({ ...question, line: { ...question.line, entry: "exec" } }),
        "an agent": (question) => ({ ...question, agent: mate }),
      };
      for (const [who, asks] of Object.entries(others)) {
        laptop.net.asks = asks;
        expect(yield* laptop.line("good as a1"), who).toMatchObject(refusal(general));
        expect(laptop.answers.at(-1), who).toEqual(invalid);
      }
      Object.assign(laptop.net, calm);
      const asked = laptop.answers.length;
      // A laptop does not even ask for these.
      expect(yield* laptop.exec("good as a1")).toMatchObject(refusal(general));
      expect(yield* laptop.line("summon good as a1")).toMatchObject(refusal(general));
      expect(laptop.answers).toHaveLength(asked);
      expect(looked).toEqual([]);
      expect(yield* named(f)).toEqual([]);
      // The same question from the person's own prompt starts it.
      expect(yield* laptop.line("good as a1")).toMatchObject(accepted);
    }).pipe(Effect.scoped),
);

// Fixed: every form of a source that means something only on the laptop. Plant: take a name with such a source for a bare one.
it.live(
  "B9 fixed list: a first word whose source is not a full path is refused before anything is looked up",
  () =>
    Effect.gen(function* () {
      const looked: string[] = [];
      const f = yield* steady({
        looks: (pack) => Effect.sync(() => void looked.push(pack)),
      });
      const laptop = yield* open(f);
      for (const room of [".", "./x", "../x", "~/x", "packs/first"]) {
        const choices = [{ name: "good", room, origin: { start: 0, end: 4 } }];
        laptop.net.asks = (question) => ({ ...question, line: { ...question.line, choices } });
        expect(yield* laptop.line("good as a1"), room).toMatchObject(refusal(general));
        expect(laptop.answers.at(-1), room).toEqual(invalid);
      }
      expect(looked).toEqual([]);
      expect(yield* named(f)).toEqual([]);
      Object.assign(laptop.net, calm);
      expect(yield* laptop.line("good as a1")).toMatchObject(accepted);
    }).pipe(Effect.scoped),
);

// Fixed: one line. Plant: give a line to a job the words of a bare start.
it.live(
  "B10 fixed: a line to a job that is not there keeps its words, and one that runs still answers",
  () =>
    Effect.gen(function* () {
      const f = yield* steady();
      const laptop = yield* open(f);
      for (const line of ["@ci2 check --commit x", "@good note"])
        expect(yield* laptop.line(line), line).toMatchObject(refusal(words.job));
      expect(yield* laptop.line("@first note")).toMatchObject(accepted);
    }).pipe(Effect.scoped),
);

// Fixed: the two ways to a confirmation. Plant: show the question.
it.live(
  "B11 fixed list: a bare start is never offered for confirmation, so no Enter can confirm another program, and an imported one still is",
  () =>
    Effect.gen(function* () {
      let asks = false;
      const f = yield* steady({
        confirm: () => Effect.sync(() => (asks ? "required" : "ready")),
      });
      const laptop = yield* open(f);
      yield* laptop.line("from /packs/first use mixt");
      const ways: Readonly<Record<string, () => void>> = {
        "the project asks": () => {
          asks = true;
        },
        "the project says that something changed": () => {
          laptop.net.says = (op) =>
            op._tag === "prepare" ? { _tag: "launchRefused", reason: "changed" } : undefined;
        },
      };
      const want: [string, string][] = [];
      for (const [index, [way, set]] of Object.entries(ways).entries()) {
        set();
        const id = delivery("asked" + index);
        const reply = yield* laptop.line("good as b" + index, id);
        expect(reply, way).toMatchObject(refusal(general));
        expect(yield* laptop.line("mixt as i" + index), way).toEqual({
          _tag: "confirmationRequired",
        });
        asks = false;
        Object.assign(laptop.net, calm);
        // The same Enter again confirms nothing, also when the line could start now.
        expect(yield* laptop.line("good as b" + index, id), way).toEqual(reply);
        yield* laptop.sync;
        expect(yield* named(f), way).toEqual(want);
        expect(yield* laptop.line("good as n" + index), way).toMatchObject(accepted);
        want.push(["n" + index, "/packs/first/good"]);
        expect(yield* named(f), way).toEqual(want);
      }
    }).pipe(Effect.scoped),
);

/** Nobody but the owner sees these. */
const hidden = ["dark", "deep"] as const;
type Pack = (typeof visible)[number] | (typeof hidden)[number];
const held = ["no", "native", "script", "unread"] as const;
/** Who has one name, and the pack that this prompt brings it in from. */
interface Row extends Readonly<Record<Pack, (typeof held)[number]>> {
  readonly bin: boolean;
  readonly brings: "nothing" | "first" | "second" | "dark";
}
/** Every way that a name can stand. */
const ways: readonly Row[] = [false, true].flatMap((bin) =>
  held.flatMap((first) =>
    held.flatMap((second) =>
      held.flatMap((dark) =>
        held.flatMap((deep) =>
          (["nothing", "first", "second", "dark"] as const).map((brings) => ({
            bin,
            first,
            second,
            dark,
            deep,
            brings,
          })),
        ),
      ),
    ),
  ),
);
/** A project with these names in `/bin` and its packs, beside programs and scripts that hold still. */
const project = (draw: typeof fixed, table: readonly Row[], looks: (pack: string) => void) =>
  Effect.gen(function* () {
    const held = (pack: Pack) =>
      Object.fromEntries(
        table.flatMap((one, index): [string, Held][] => {
          const kind = one[pack];
          return kind === "no" ? [] : [[nameOf(index), kind]];
        }),
      );
    const f = yield* lab(draw, {
      packs: {
        first: { ...held("first"), outer: "native" },
        second: held("second"),
        dark: held("dark"),
        deep: held("deep"),
      },
      bin: table.flatMap(({ bin }, index) => (bin ? [nameOf(index)] : [])),
      looks: (pack) => Effect.sync(() => looks(pack)),
    });
    for (const pack of visible) yield* f.show(pack);
    return f;
  });
const at = (packs: readonly string[], name: string) =>
  packs.length === 1 ? `/packs/${packs[0]}/${name}` : undefined;
/** What the page says that a first word is: exactly one program, or nothing. A bare name never finds a script. */
const meaning = (one: Row, name: string) => {
  const { brings } = one;
  if (brings !== "nothing")
    return at(
      brings === "dark" || !["native", "script"].includes(one[brings]) ? [] : [brings],
      name,
    );
  if (one.bin) return "/bin/" + name;
  return at(
    visible.filter((pack) => one[pack] === "native"),
    name,
  );
};
/** What a name inside a line is, as before this ticket: a script counts too, and one that nobody can read stops the line. */
const inside = (one: Row, name: string) => {
  if (one.bin) return "/bin/" + name;
  const found = visible.filter((pack) => one[pack] !== "no");
  return found.some((pack) => one[pack] === "unread") ? undefined : at(found, name);
};
const count = (one: Row, packs: readonly Pack[], ...kinds: readonly Row[Pack][]) =>
  packs.filter((pack) => kinds.includes(one[pack])).length;
const natives = (one: Row) => count(one, visible, "native");
const others = (one: Row) => count(one, visible, "script", "unread");
const veiled = (one: Row) => count(one, hidden, "native", "script", "unread");
const seen = (one: Row) => natives(one) + others(one);
/** The classes a drawn name can be in. A name that was brought in counts for its import alone. */
const classes: Readonly<Record<string, (one: Row) => boolean>> = {
  "in /bin alone": (one) => one.bin && !seen(one),
  "in /bin and in a visible pack": (one) => one.bin && seen(one) > 0,
  nowhere: (one) => !one.bin && !seen(one) && !veiled(one),
  "in a hidden pack alone": (one) => !one.bin && !seen(one) && veiled(one) > 0,
  "one program": (one) => !one.bin && natives(one) === 1 && seen(one) === 1 && !veiled(one),
  "one program and a hidden match": (one) => !one.bin && natives(one) === 1 && veiled(one) > 0,
  "two programs": (one) => !one.bin && natives(one) === 2,
  "a program beside a script": (one) =>
    !one.bin && natives(one) === 1 && count(one, visible, "script") === 1,
  "a program beside a script nobody can read": (one) =>
    !one.bin && natives(one) === 1 && count(one, visible, "unread") === 1,
  "one script": (one) => !one.bin && seen(one) === 1 && count(one, visible, "script") === 1,
  "one script nobody can read": (one) =>
    !one.bin && seen(one) === 1 && count(one, visible, "unread") === 1,
};
const imports: Readonly<Record<string, (one: Row) => boolean>> = {
  "an import of a program": (one) =>
    one.brings !== "nothing" && meaning(one, "") !== undefined && one[one.brings] === "native",
  "an import of a script": (one) =>
    one.brings !== "nothing" && meaning(one, "") !== undefined && one[one.brings] === "script",
  "an import of a name from a pack that lacks it": (one) =>
    one.brings !== "nothing" && one.brings !== "dark" && one[one.brings] === "no",
  "an import from a hidden pack that has it": (one) => one.brings === "dark" && one.dark !== "no",
  "a refused import of a name that would start bare": (one) =>
    one.brings !== "nothing" &&
    !meaning(one, "") &&
    meaning({ ...one, brings: "nothing" }, "") !== undefined,
};
type Classes = typeof classes;
/** One drawn name of each class, so that every run has them all. */
const oneOfEach = (all: Classes, from = ways) =>
  Arbitrary.all(
    Object.values(all).map((has) => {
      const found = from.filter(has);
      return Arbitrary.map(upTo(found.length - 1), (index) => found[index]!);
    }),
  );
/** The classes that no drawn name is in. */
const never = (all: Classes, table: readonly Row[]) =>
  Object.keys(all).filter((name) => !table.some(all[name]!));
const everyBare = oneOfEach(
  classes,
  ways.filter(({ brings }) => brings === "nothing"),
);

// Plants: take the first of two matches; count a script as a match; look into a hidden pack.
it.live.prop(
  "B1 property: a bare name starts exactly the program that the page's order gives, or nothing, and a hidden pack changes neither the start nor the answer",
  {
    ...draws,
    table: Arbitrary.all([everyBare, oneOfEach(imports)]).pipe(Arbitrary.map((all) => all.flat())),
  },
  ({ table, ...draw }) =>
    Effect.gen(function* () {
      expect(never({ ...classes, ...imports }, table)).toEqual([]);
      const looked: string[] = [];
      const f = yield* project(draw, table, (pack) => looked.push(pack));
      const laptop = yield* open(f);
      const nobody = yield* laptop.line("zz as az");
      expect(nobody).toMatchObject(refusal(general));
      const [unknown] = laptop.answers;
      const want: [string, string][] = [];
      for (const [index, one] of table.entries()) {
        const name = nameOf(index);
        const told = JSON.stringify({ name, ...one });
        const means = meaning(one, name);
        const brought = one.brings !== "nothing";
        if (brought)
          expect(yield* laptop.line(`from /packs/${one.brings} use ${name}`), told).toMatchObject(
            means ? { _tag: "local" } : refusal(theirs),
          );
        const reply = yield* laptop.line(name + " as a" + letter(index));
        if (means) {
          expect(reply, told).toMatchObject(accepted);
          want.push(["a" + letter(index), means]);
        } else if (brought) expect(reply, told).toMatchObject(refusal(theirs));
        else {
          // It says exactly what a name says that nobody has, on the screen and on the wire.
          expect(reply, told).toEqual(nobody);
          expect(laptop.answers.at(-1), told).toEqual(unknown);
        }
        expect(yield* named(f), told).toEqual(want);
      }
      expect(looked.filter((pack) => !visible.some((one) => one === pack))).toEqual([]);
      // And the jobs that then ran are those programs.
      const ran = Effect.map(f.jobs, (jobs) =>
        jobs.flatMap(({ process, program }) => {
          const alias = Buffer.from(process.split("/").at(-1)!, "hex").toString();
          return process.startsWith("steps/") && alias !== "first" ? [[alias, program]] : [];
        }),
      );
      const all = yield* Effect.repeat(ran, {
        until: (jobs) => jobs.length >= want.length,
        schedule: Schedule.spaced("5 millis"),
      });
      expect(all).toEqual(want);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: skip scripts for every name of a bare line.
it.live.prop(
  "B2 property: a name inside a line is looked up as before, and means the same whether the first word was brought in or not",
  { ...draws, table: everyBare },
  ({ table, ...draw }) =>
    Effect.gen(function* () {
      expect(never(classes, table)).toEqual([]);
      const f = yield* project(draw, table, () => {});
      const bare = yield* open(f);
      const brought = yield* open(f);
      yield* brought.line("from /packs/first use outer");
      for (const [index, one] of table.entries()) {
        const name = nameOf(index);
        const told = JSON.stringify({ name, ...one });
        const means = inside(one, name);
        const before = (yield* starts(f)).length;
        const line = (alias: string) => `outer --inner (${name}) as ${alias}${index}`;
        const replies = [yield* bare.line(line("b")), yield* brought.line(line("i"))];
        const got = (yield* starts(f)).slice(before).map(nest);
        expect(replies, told).toMatchObject(
          means ? [accepted, accepted] : [refusal(general), refusal(theirs)],
        );
        const pair = ["/packs/first/outer", means];
        expect(got, told).toEqual(means ? [pair, pair] : []);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: look a name up again, with scripts, when the line has it twice.
it.live.prop(
  "B12 property: the first word's own name inside its line is the same program at any depth, as when that program was brought in",
  { ...draws, table: everyBare },
  ({ table, ...draw }) =>
    Effect.gen(function* () {
      expect(never(classes, table)).toEqual([]);
      const f = yield* project(draw, table, () => {});
      const typed = yield* open(f);
      const brought = yield* open(f);
      for (const [index, one] of table.entries()) {
        const name = nameOf(index);
        const told = JSON.stringify({ name, ...one });
        const means = meaning(one, name);
        const before = (yield* starts(f)).length;
        if (means) yield* brought.line(`from ${means.slice(0, -name.length - 1)} use ${name}`);
        const lines = [`${name} --inner (${name})`, `${name} --inner (${name} --inner (${name}))`];
        for (const line of lines) {
          expect(yield* typed.line(line), told).toMatchObject(means ? accepted : refusal(general));
          if (means) expect(yield* brought.line(line), told).toMatchObject(accepted);
        }
        const got = (yield* starts(f)).slice(before).map(nest);
        const [two, three] = [Array(2).fill(means), Array(3).fill(means)];
        expect(got, told).toEqual(means ? [two, two, three, three] : []);
      }
    }).pipe(Effect.scoped),
  depth,
);
