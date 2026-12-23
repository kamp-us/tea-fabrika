// Every way to join two ends by a line, against a small model of who hears whom.
import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result } from "effect";

import { lend } from "./Bindings.ts";
import { type To, roomFor, world } from "./BorrowedLines.test-support.ts";
import { root } from "./Pack.test-support.ts";
import { scriptStart } from "./Script.ts";
import { LineClaim } from "./Start.ts";

/** Who holds an end of the line. Each of them says `synced` once for each `synced` it is told. */
export const holders = {
  process: "a job's own process",
  one: "a step of a script",
  two: "a step of a script that a script calls",
  lent: "a script that was lent a process",
  deep: "a script that was lent a script that was lent a process",
} as const;
export type Holder = keyof typeof holders;
/** The scripts among them, around a step that says one word for each it is told. */
export const texts = (program: string, input: string, event: string) => {
  const one = `from ${program}
inputs synced r.${input}
${program.split(" ").at(-1)} as r
@r: ${event} -> synced`;
  const given = one.replace("inputs", "use @provider\ninputs");
  return {
    one,
    two: "from . use one\ninputs synced i.synced\none as i\n@i: synced -> synced",
    // It lives on when what it was lent is over.
    borrows: `${given}\n@provider: synced -> @r.${input}\n@provider: ended -> gone`,
  };
};
export const scripts = {
  ...texts("./tickets use relay", "pass", "passed"),
  // The room knows a step it can type once a script has it.
  holds:
    "from ./tickets use own_provider\nown_provider as p" +
    ["synced", "failed", "answer", "closed"].map((word) => `\n@p: ${word} -> said`).join(""),
  pass: `from ./tickets use sync_log
use @x
use @y
inputs look log.confirm
sync_log as log
@x: synced -> @y.synced
@x: ended -> gone`,
};

/** How the line came. */
const ways = {
  typed: "typed in the room",
  written: "written in a script that a person starts",
  file: "written in a script that a start file starts",
} as const;
type Way = keyof typeof ways;
/** The other end: one of its own, or one that the first end has already. */
export type Other = Holder | "itself" | "what is behind it" | "the process at the bottom";
/** What leads from the other end back to the first. */
type Back = "nothing" | "a typed line" | "a script in a room nobody else may read";
type Which = "the first end" | "the other end" | "what is behind the first end";
type Change = "nothing" | "has not begun" | `${Which} is over ${"before" | "after"}`;
interface Row {
  readonly other: Other;
  readonly back: Back;
  readonly change: Change;
}

export const kinds = Object.keys(holders) as Holder[];
const backs: readonly Back[] = [
  "nothing",
  "a typed line",
  "a script in a room nobody else may read",
];
/**
 * The rows for one first end. Left out, since nobody can write them: a line to or from a step inside a script, which only that script can
 * name; an end that has nothing behind it, with a change there; and a way back from an end that is the first end itself, or behind it.
 */
const rowsOf = (from: Holder): readonly Row[] => {
  const behind = from === "lent" || from === "deep";
  const bottom: readonly Other[] = [
    ...(behind ? (["what is behind it"] as const) : []),
    ...(from === "deep" ? (["the process at the bottom"] as const) : []),
  ];
  const which: readonly Which[] = [
    "the first end",
    "the other end",
    ...(behind ? (["what is behind the first end"] as const) : []),
  ];
  return [
    ...kinds.flatMap((other) => backs.map((back) => ({ other, back, change: "nothing" }) as const)),
    ...(["itself", ...bottom] as const).map(
      (other) => ({ other, back: "nothing", change: "nothing" }) as const,
    ),
    ...(["process", "deep", ...bottom] as const).flatMap((other) =>
      [
        ...(behind ? (["has not begun"] as const) : []),
        ...which.flatMap((one) => [`${one} is over before`, `${one} is over after`] as const),
      ].map((change) => ({ other, back: "nothing", change }) as const),
    ),
  ];
};

/** The model. A line carries a word while both of its ends live, and every end that lives says what it is told. */
interface Line {
  readonly from: string;
  readonly to: string;
  /** The script that holds the line, by what a person calls it. */
  readonly by?: string;
}
const reaches = (lines: readonly Line[], from: string, to: string) => {
  const seen = new Set([from]);
  for (const at of seen) for (const line of lines) if (line.from === at) seen.add(line.to);
  return seen.has(to);
};

interface End {
  readonly to: To;
  readonly name: string;
  readonly behind?: End;
}
const table = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  way: Way,
  from: Holder,
  rows: readonly Row[],
) {
  const roles = { provider: "provider", x: "provider", y: "provider" };
  const f = yield* world(draw, scripts, [], roles);
  const shut = yield* roomFor(f, "shut" + draw.id, f.me);
  let count = 0;
  const name = (what: string) => {
    const n = count++;
    return (
      what + "abcdefghijklmnopqrstuvwxyz"[Math.floor(n / 26)] + "abcdefghijklmnopqrstuvwxyz"[n % 26]
    );
  };
  const make = (kind: Holder, waits: boolean): Effect.Effect<End, unknown, never> =>
    Effect.gen(function* () {
      const as = name(kind);
      if (kind !== "lent" && kind !== "deep") {
        const to = yield* f.start(`${kind === "process" ? "own_provider" : kind} as ${as}`, {});
        return { to, name: as };
      }
      const behind = yield* make(kind === "lent" ? "process" : "lent", waits);
      const to = yield* f.start(`borrows with { provider: @${behind.name} } as ${as}`, {});
      if (!waits) yield* f.child(to.id, 0);
      return { to, name: as, behind };
    }) as never;
  /** Start `pass` as a start file does, in this room. */
  const summon = Effect.fnUntraced(function* (x: To, y: To, room: string, as: string) {
    const program = f.programs.find((p) => Program.binding(p).name === root + "/pass")!;
    const lent = yield* f.ledger.transaction((tx) => [lend(tx, "x", x), lend(tx, "y", y)]);
    const job = Process.Name.make(as);
    const start = scriptStart(program)!.spec(job, room, {}, lent, ["x", "y"], true);
    const caller = { name: "root", pid: Process.Pid.make("root") };
    const answer = yield* f.registry
      .start(Result.getOrThrow(start), { root: f.root, caller, id: job })
      .pipe(Effect.provideService(LineClaim, ProcessLedger.streamOf(job)));
    if (answer._tag !== "started") return yield* Effect.die(new Error(JSON.stringify(answer)));
    const to = { name: job, id: answer.id!, room, computer: f.computer };
    // Its first message starts it, as the start file's own does.
    yield* f.tell(to, "look", 0, f.owner);
    return to;
  });
  const heard = (to: To, update: number) =>
    Effect.map(
      f.said(to),
      (all) => all.filter((word) => word.event === "synced" && word.update === update).length,
    );
  const still = yield* make("process", false);
  const next = yield* make("process", false);
  const events = ["synced", "failed", "answer"];

  for (const [nth, row] of rows.entries()) {
    const at = JSON.stringify(row);
    const waits = row.change === "has not begun";
    const right = { at: "right", side: "after", of: "public" } as const;
    const stopped = waits ? yield* f.stopAt(right) : undefined;
    const first = yield* make(from, waits);
    if (stopped) yield* stopped;
    const { other: kind } = row;
    const other =
      kind === "itself"
        ? first
        : kind === "what is behind it"
          ? first.behind!
          : kind === "the process at the bottom"
            ? first.behind!.behind!
            : yield* make(kind, waits);
    const lines: Line[] = [];
    for (const end of new Set([first, other]))
      for (let at: End | undefined = end; at?.behind; at = at.behind)
        lines.push({ from: at.behind.name, to: at.name, by: at.name });
    if (row.back === "a typed line") {
      const line = `@${other.name}: synced -> @${first.name}.synced`;
      expect(yield* f.type(line, {}), at).toMatchObject({ _tag: "accepted" });
      lines.push({ from: other.name, to: first.name });
    }
    const secret = name("payroll");
    if (row.back === "a script in a room nobody else may read") {
      const job = yield* summon(other.to, first.to, shut.room, secret);
      yield* f.child(job.id, 0, shut.room);
      lines.push({ from: other.name, to: first.name, by: secret });
    }
    if (!waits && lines.length) yield* f.still;
    const over = new Set<string>();
    const change = Effect.fnUntraced(function* (when: "before" | "after") {
      const which: Partial<Record<Change, End | undefined>> = {
        [`the first end is over ${when}`]: first,
        [`the other end is over ${when}`]: other,
        [`what is behind the first end is over ${when}`]: first.behind,
      };
      const end = which[row.change];
      if (!end) return;
      yield* f.end(end.to);
      yield* f.ended(end.to);
      yield* f.still;
      over.add(end.name);
    });
    yield* change("before");
    const alive = () =>
      lines.filter((line) => ![line.from, line.to, line.by].some((one) => over.has(one ?? "")));
    const here = !over.has(first.name) && !over.has(other.name);
    const loop = here && reaches(alive(), other.name, first.name);
    const taken = here && !loop;

    const as = name("line");
    const reply =
      way === "file"
        ? undefined
        : yield* f.type(
            way === "typed"
              ? `@${first.name}: synced -> @${other.name}.synced`
              : `pass with { x: @${first.name}, y: @${other.name} } as ${as}`,
            {},
          );
    const job =
      way === "file"
        ? yield* summon(first.to, other.to, "public", as)
        : way === "written" && taken && reply?._tag === "accepted"
          ? yield* f.last
          : undefined;
    if (reply) {
      const said = JSON.stringify(reply);
      expect(reply, at).toMatchObject(
        taken
          ? { _tag: "accepted" }
          : { _tag: "refused", ...(loop ? { fault: { code: "cycle" } } : {}) },
      );
      for (const word of ["payroll", shut.room]) expect(said, at).not.toContain(word);
      // Only a loop that needs no other script is told as one through typed lines.
      if (loop && way === "written") {
        const typed = lines.length > 0 && from === "process" && kind === "process" && !lines[0]!.by;
        expect(said.includes("A line typed in a room is part of it"), at + said).toBe(typed);
      }
      // Whoever it blames is needed for the loop.
      const blamed = /: @(\w+) in \/public\./u.exec(said)?.[1];
      if (blamed !== undefined && blamed !== first.name && blamed !== other.name)
        expect(
          reaches(
            alive().filter(({ from, to, by }) => ![from, to, by].includes(blamed)),
            other.name,
            first.name,
          ),
          at + said,
        ).toBe(false);
    }
    // The room takes the next line, which has nothing to do with these.
    const event = events[nth]!;
    const unrelated = `@${still.name}: ${event} -> @${next.name}.${event}`;
    expect(yield* f.type(unrelated, {}), at).toMatchObject({ _tag: "accepted" });
    if (waits) yield* f.go;
    yield* f.still;
    if (job) {
      // It hears the last word of its first end and lives on. It has nobody to tell once the other end is over.
      const ends = loop || over.has(other.name);
      expect(yield* f.over(job), at).toBe(ends);
      if (loop) expect(yield* f.reasons(job), at).toContain("BindingRefused");
      if (ends) expect(yield* f.children(job), at).toEqual([]);
    }
    yield* change("after");
    const word = draw.word + 1000 + nth;
    const spoken = !over.has(first.name);
    if (spoken) yield* f.tell(first.to, "synced", word, f.owner);
    yield* f.tell(still.to, event, word, f.owner);
    yield* f.still;
    if (kind !== "itself") {
      expect(yield* heard(first.to, word), at).toBe(spoken ? 1 : 0);
      const carried = taken && spoken && !over.has(other.name);
      expect(yield* heard(other.to, word), at).toBe(carried ? 1 : 0);
    }
    const after = (yield* f.said(next.to)).filter(({ update }) => update === word);
    expect(
      after.some((one) => one.event === event),
      at,
    ).toBe(true);
  }
});

/** A ledger that grows makes each look slower, so a world has only this many rows. */
const SIZE = 3;
/** The rows in worlds of their own. The table is fixed, so each run has every row. The place of a world gives its ids, words and order. */
export const worlds = <A>(rows: readonly A[], seed: number) => {
  const parts = Math.ceil(rows.length / SIZE);
  return Array.from({ length: parts }, (_, part) => {
    const id = 100 * seed + part;
    const own = rows.slice(part * SIZE, (part + 1) * SIZE);
    const draw = { id, word: 7 * id, order: id % 2 === 0 };
    return { which: `${part + 1} of ${parts}`, draw, rows: draw.order ? own : own.toReversed() };
  });
};
/** One law for each world of one way. */
export const laws = (way: Way) => {
  for (const [seed, from] of kinds.entries())
    for (const { which, draw, rows } of worlds(rowsOf(from), seed))
      it.effect(
        `C16 a line ${ways[way]}, from ${holders[from]} to each other end, is refused only for a loop that is there or an end that is over, and carries its word once (${which})`,
        () => table(draw, way, from, rows).pipe(Effect.scoped),
        120_000,
      );
};
