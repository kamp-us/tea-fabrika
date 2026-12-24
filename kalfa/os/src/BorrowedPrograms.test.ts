// Which program a borrowed line is read with: the one behind the very process that job was given.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Logger, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { lend } from "./Bindings.ts";
import {
  flowIn,
  minutes,
  programs,
  roomFor,
  round,
  spoil,
  type To,
  type World,
  world,
} from "./BorrowedLines.test-support.ts";
import { accepting, answer } from "./Defaults.test-support.ts";
import { root } from "./Pack.test-support.ts";
import { lab } from "./PromptBinding.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { scriptStart } from "./Script.ts";
import { read } from "./Send.test-support.ts";
import { standingOf } from "./Send.ts";
import { LineClaim } from "./Start.ts";
import { lab as startup, stop } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
/** Its log takes a note, which only the later build of the provider says. */
const noting = `from ./tickets use note_log
use @provider
note_log as log
@provider: synced -> @log.confirm`;
/** What the log of a job was told, notes too. */
const told = (f: World, log: To, job: Pick<To, "id">) =>
  Effect.map(read(f.ledger, InboxLedger.streamOf(log.name)), (rows) =>
    rows.flatMap(({ body }) => {
      const Row = Schema.Struct({
        send: Schema.Struct({ issuer: Schema.Literal(job.id) }),
        message: Schema.Struct({
          data: Schema.Struct({ update: Schema.Int, note: Schema.optionalKey(Schema.String) }),
        }),
      });
      return Option.toArray(Schema.decodeUnknownOption(Row)(body)).map(
        ({ message }) => message.data,
      );
    }),
  );
const plain = (update: number) => ({ update });
const noted = (update: number) => ({ update, note: "note " + update });
/** A few looks of every watch. */
const looks = Effect.repeat(round, { times: 9 });

// Plants: read the lines of the loaded script; or keep one answer for every program.
it.effect.prop(
  "C1 property: two jobs of one script with different programs behind its role each read their own, also after a reopen beside a newer build of the helper",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { noting });
      // At first the host has no later build of the provider.
      f.absent.add("noted");
      yield* f.revive;
      const start = Effect.fnUntraced(function* (kind: string) {
        const board = yield* f.serve("board_" + kind, kind);
        const job = yield* f.start(`noting with { provider: @board } as job_${kind}`, { board });
        return { board: board.to, job, log: yield* f.child(job.id, 0) };
      });
      const old = yield* start("provider");
      yield* f.tell(old.board, "synced", 1);
      yield* f.still;
      f.absent.clear();
      yield* f.revive;
      const next = yield* start("noted");
      for (const [i, { board }] of (draw.order ? [old, next] : [next, old]).entries())
        yield* f.tell(board, "synced", 2 + i);
      yield* f.still;
      yield* f.revive;
      for (const { board } of [old, next]) yield* f.tell(board, "synced", 4);
      yield* f.still;
      const [a, b] = draw.order ? [2, 3] : [3, 2];
      expect(yield* told(f, old.log, old.job)).toEqual([1, a, 4].map(plain));
      expect(yield* told(f, next.log, next.job)).toEqual([b, 4].map(noted));
      for (const { job } of [old, next]) expect(yield* f.over(job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

/** What the room says of a job that is held for a process whose program this host does not have. */
const why =
  "This job waits: a process it was given has a program version that is not installed now. It goes on when that version is back, or stop it.";
const lines = (f: World, job: To) =>
  Effect.gen(function* () {
    const rows = yield* (yield* f.as(f.guest)).rows();
    return rows.flatMap((row) => (row.job.id === job.id ? [row.text] : []));
  });
/** The job is held: it is there and says why, no time ends it, and the wait has no deadline of its own. */
const staysHeld = Effect.fnUntraced(function* (f: World, job: To, says = why) {
  const saved = yield* f.deadlines(job);
  yield* looks;
  yield* TestClock.adjust(minutes(16));
  yield* looks;
  expect(yield* f.over(job)).toBe(false);
  expect(yield* lines(f, job)).toEqual([says]);
  expect(yield* f.deadlines(job)).toEqual(saved);
});

// Plants: end the job when the program is missing, at once or at a deadline; hold it and say nothing; let another build stand in for the program;
// or never end a job whose helper is over.
for (const [end, how] of [
  ["back", "waits, says why, and goes on when the program is back, however late"],
  ["over", "ends as lost when the helper is over"],
  ["stop", "waits, and a stop ends it"],
  ["kill", "waits, and a kill ends it"],
] as const)
  it.effect.prop(
    `C2 property: a job whose helper's program this host no longer has ${how}, and never reads a word with another build`,
    { ...draws, late: Arbitrary.schema(Schema.Boolean) },
    ({ late, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* world(draw, { noting });
        const board = yield* f.serve("board", "noted");
        const job = yield* f.start("noting with { provider: @board } as job", { board });
        const log = yield* f.child(job.id, 0);
        const waiting = yield* f.stopAt({ at: "send", side: "before", of: job.id + ">" + log.id });
        yield* f.tell(board.to, "synced", 1);
        yield* waiting;
        yield* f.tell(board.to, "synced", 2);
        yield* f.spoke(board.to, 2);
        if (end === "over") {
          yield* f.stop(board.to.name);
          yield* f.ended(board.to);
        }
        f.absent.add("noted");
        yield* f.revive;
        if (end === "over") {
          yield* f.ended(job);
          expect(yield* f.reasons(job)).toContain("BindingLost");
        } else if (end === "back" && !late) yield* looks;
        else yield* staysHeld(f, job);
        expect(yield* f.over(job)).toBe(end === "over");
        if (end === "stop" || end === "kill") {
          expect((yield* f.act(job, end))._tag).toBe("ending");
          yield* f.ended(job);
          expect(yield* f.reasons(job)).not.toContain("Binding");
        }
        // Only the word that was chosen before is on its way.
        expect([[], [noted(1)]]).toContainEqual(yield* told(f, log, job));
        if (end !== "back") return;
        f.absent.clear();
        yield* f.revive;
        yield* f.still;
        expect(yield* told(f, log, job)).toEqual([1, 2].map(noted));
        expect(yield* f.over(job)).toBe(false);
      }).pipe(Effect.scoped),
    times,
  );

// Plants: end a held job at the deadline it had; or forget that deadline, or start it again, when the program is back.
it.effect.prop(
  "C2 property: a job that had a deadline for a helper that was away keeps it while the helper's program is missing: nothing ends it past that time, and it ends as expired once it can be read again",
  {
    ...draws,
    spent: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 14 }))),
  },
  ({ spent, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { noting });
      const board = yield* f.serve("board", "noted");
      const job = yield* f.start("noting with { provider: @board } as job", { board });
      const log = yield* f.child(job.id, 0);
      yield* f.still;
      yield* f.crash(board.to, f.owner);
      yield* looks;
      yield* TestClock.adjust(minutes(spent));
      expect((yield* f.deadlines(job)).size).toBe(1);
      expect(yield* f.over(job)).toBe(false);
      f.absent.add("noted");
      yield* f.revive;
      yield* staysHeld(f, job);
      f.absent.clear();
      yield* f.revive;
      yield* f.ended(job);
      expect(yield* f.reasons(job)).toContain("BindingExpired");
      expect(yield* told(f, log, job)).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

// Plant: read a line only over a process that provides something.
it.effect.prop(
  "C3 property: a line on a process that cannot answer `--age` asks no more of it than its words: a start is answered as without that line, and a job that was given its `--age` runs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const said = [];
      for (const line of ["", "\n@a: told -> @p.go {}"]) {
        const f = yield* lab(draw, {
          source: `from . use pull\nuse @a\nargs --age = @a.maxAge\ninputs go p.go\npull --age $age as p${line}`,
          ages: true,
        });
        const { declaration } = yield* f.serve("one");
        const no = yield* f.serve("no", "other");
        const typed = ["named --age 45sec with { a: @no } as job", "named with { a: @no } as asks"];
        const p = yield* f.prompt({ no });
        for (const start of typed) said.push(yield* p.line(start));
        // A line that an earlier build saved, when the process could still answer.
        const old = yield* f.prompt({ no: { ...no, declaration } });
        expect(yield* old.line(typed[0]!)).toMatchObject({ _tag: "accepted" });
        expect(yield* f.asked(yield* f.job(1))).toBe("goes on");
      }
      expect(said.slice(0, 2)).toMatchObject(
        [1, 2].map(() => ({ _tag: "refused", fault: { code: "binding" } })),
      );
      expect(said.slice(2)).toEqual(said.slice(0, 2));
    }).pipe(Effect.scoped),
  times,
);

/** Every line about a borrowed service that was refused, as the host logs it. */
const logged = () => {
  const all: Readonly<Record<string, unknown>>[] = [];
  const logger = Logger.map(Logger.formatStructured, ({ message, annotations }) => {
    if (String(message).includes("Refused a borrowed service")) all.push(annotations);
  });
  return { all, layer: Logger.layer([logger]) };
};
/** A script that shows it runs when it is told to look, with one line on its role. */
const lined = (line: string) => `from ./tickets use note_log, pending_updates
use @provider
inputs look u.look
note_log as log
pending_updates as u
@u: pending -> @log.confirm
${line}`;
const calls = (inner: string) => `from . use ${inner}
use @provider
inputs look i.look
${inner} as i`;
const words = "The declaration does not cover this use.";
/** One script asks for the note that only the later build says, itself or in a script it calls, and one does not. */
const asks = {
  needs: lined("@provider: synced -> @log.confirm { update: update, note: note }"),
  fits: lined("@provider: synced -> @log.confirm { update: update }"),
};
const below = { needs_below: calls("needs"), fits_below: calls("fits") };

// Plants: in the room, or in the job, look at the lines before the right; or ask for the rooms of the script's own lines only.
for (const [end, how] of [
  ["nothing", "lives on"],
  ["stop", "is stopped"],
  ["restarts", "runs out of restarts"],
  ["version", "runs another version"],
] as const)
  it.effect.prop(
    `C4 property: whoever may not use the room of a process that ${how} hears the same of one that a line does not fit as of one it fits, at the prompt, in the room and from the job, here and in a script it calls, and the reason only once they may`,
    draws,
    (draw) => {
      const { all, layer } = logged();
      return Effect.gen(function* () {
        const f = yield* world(draw, { ...asks, ...below }, [], end === "version");
        const there = yield* roomFor(f, "there" + draw.id, f.me, f.them);
        const here = yield* f.serve("here", "noted");
        const board = yield* f.serve("board", "provider", there.room);
        const actors = { here, board };
        const names = ["needs", "fits", "needs_below", "fits_below"] as const;
        yield* f.use(there.room);
        const first = yield* f.start("fits with { provider: @here } as first", actors);
        yield* f.child(first.id, 0);
        // The room stops at its second line, so the ones after it are decided once the right is gone.
        const waiting = yield* f.stopAt({ at: "send", side: "before", of: yield* f.room });
        yield* f.type("fits with { provider: @here } as second", actors);
        yield* waiting;
        const old = yield* f.prompt(actors, f.unchecked);
        for (const name of names)
          expect(yield* old.line(`${name} with { provider: @board } as ${name}`)).toMatchObject({
            _tag: "accepted",
          });
        yield* f.use(there.room, "Delete");
        // At the prompt.
        const before = (yield* f.sends).length;
        const said = [];
        for (const name of names)
          said.push(yield* f.type(`${name} with { provider: @board } as x`, actors));
        const spoken = said.map((one) => one._tag === "refused" && one.fault.explanation);
        expect(new Set(spoken).size).toBe(1);
        for (const one of said)
          expect(one).toMatchObject({ _tag: "refused", fault: { code: "denied" } });
        expect(yield* f.sends).toHaveLength(before);
        if (end === "version") yield* f.change(board, "later");
        if (end === "stop") {
          yield* f.stop(board.to.name);
          yield* f.ended(board.to);
        }
        if (end === "restarts") yield* f.crash(board.to, f.owner);
        // In the room, and from the jobs it starts.
        yield* f.revive;
        const decided = (yield* decisions(f.ledger, 6)) as { result: object }[];
        expect(decided.slice(2)).toMatchObject(names.map(() => ({ result: { _tag: "started" } })));
        const jobs = [];
        for (const [i] of names.entries()) jobs.push(yield* f.job(3 + i));
        yield* f.still;
        // A provider that lives sets no limit to this wait, so one that does not sets none either.
        yield* TestClock.adjust(minutes(16));
        yield* f.still;
        for (const [i, job] of jobs.entries()) {
          expect(yield* f.over(job), names[i]).toBe(false);
          expect(yield* f.children(job), names[i]).toEqual([]);
          expect(yield* f.reasons(job), names[i]).not.toContain("Binding");
        }
        expect(all).toEqual([]);
        if (end !== "nothing") return;
        yield* f.use(there.room);
        for (const job of jobs) yield* f.tell(job, "look", 3);
        for (const job of [jobs[0]!, jobs[2]!]) {
          yield* f.ended(job);
          expect(yield* f.children(job)).toEqual([]);
          expect(yield* f.reasons(job)).toContain("BindingRefused");
        }
        const refusal = { cause: "contract", explanation: words };
        expect(all).toMatchObject([refusal, refusal]);
        const inner = [jobs[1]!, yield* f.child(jobs[3]!.id, 0)];
        const logs = [];
        for (const job of inner) logs.push(yield* f.child(job.id, 0));
        yield* f.tell(board.to, "synced", 7);
        yield* f.still;
        for (const [i, job] of inner.entries())
          expect(yield* told(f, logs[i]!, job)).toEqual([3, 7].map(plain));
        for (const name of ["needs", "needs_below"])
          expect(yield* f.type(`${name} with { provider: @board } as x`, actors)).toMatchObject({
            _tag: "refused",
            fault: { code: "contract", explanation: words },
          });
      }).pipe(Effect.scoped, Effect.provide(layer));
    },
    times,
  );

/** Says what its provider said, through a step of its own. */
const middle = `from ./tickets use relay
use @provider
relay as r
@provider: synced -> @r.pass
@r: passed -> heard`;
/** A provider that is a script: what it is told never makes it say `synced`. */
const quiet = `from ./tickets use relay, note_log
inputs synced log.confirm
inputs look r.pass
relay as r
note_log as log
@r: passed -> synced`;
/** Tells the provider what a script on that very provider said. */
const back = `from ./tickets use note_log
use @source
use @provider
note_log as log
@source: heard -> @provider.synced`;

// Plants: read a running script with the lines it was loaded with; ask this start who fills the roles of a script it was lent; or keep one
// answer for two jobs of one script.
it.effect.prop(
  "C5 property: a script that borrows a running one reads its lines with that job's own programs: the same line is a loop over one job and none over another",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { middle, quiet, back });
      const board = yield* f.serve("board", "provider");
      const still = yield* f.start("quiet as still", {});
      const on = { board: "over_board", still: "over_still" };
      const names = draw.order ? (["board", "still"] as const) : (["still", "board"] as const);
      const jobs = new Map<string, To>();
      for (const name of names)
        jobs.set(
          name,
          yield* f.start(`middle with { provider: @${name} } as ${on[name]}`, { board }),
        );
      for (const job of jobs.values()) yield* f.child(job.id, 0);
      yield* f.still;
      const line = (name: keyof typeof on) =>
        `back with { source: @${on[name]}, provider: @${name} } as back_${name}`;
      const look = Effect.gen(function* () {
        expect(yield* f.type(line("board"), { board })).toMatchObject({
          _tag: "refused",
          fault: { code: "cycle" },
        });
      });
      yield* look;
      // The same provider again, and another job behind the other role.
      const mixed = "back with { source: @over_board, provider: @still } as back_mixed";
      yield* f.child((yield* f.start(mixed, { board })).id, 0);
      const job = yield* f.start(line("still"), { board });
      yield* f.child(job.id, 0);
      yield* f.still;
      yield* look;
      yield* f.tell(still, "look", 5);
      yield* f.still;
      expect(yield* told(f, still, job)).toEqual([plain(5)]);
      expect(yield* told(f, yield* f.child(still.id, 1), still)).toEqual([plain(5)]);
      expect(yield* f.over(job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

const apply = "@u: pending -> @provider.apply";
const given = {
  notes: lined("@provider: synced -> @log.confirm"),
  fits: lined("@provider: failed -> @log.confirm"),
};
const chosen = {
  ...given,
  notes_below: calls("notes"),
  fits_below: calls("fits"),
};

/** Start a script as a start file does whose `with` chose this process for its roles, or one for each. */
const choose = Effect.fnUntraced(function* (
  f: World,
  script: string,
  kind: string,
  board: { readonly to: To } | Readonly<Record<string, To>>,
  roles: readonly string[] = ["provider"],
) {
  const program = f.programs.find((one) => Program.binding(one).name === root + "/" + script)!;
  const lent = yield* f.ledger.transaction((tx) =>
    roles.map((role) => lend(tx, role, (board as Record<string, To>)[role] ?? board.to!)),
  );
  const name = Process.Name.make(`job_${script}_${kind}`);
  const { spec } = scriptStart(program)!;
  const start = Result.getOrThrow(spec(name, "public", {}, lent, roles, true));
  const answer = yield* f.registry
    .start(start, {
      root: f.root,
      caller: { name: "root", pid: Process.Pid.make("root") },
      id: name,
    })
    .pipe(Effect.provideService(LineClaim, ProcessLedger.streamOf(name)));
  if (answer._tag !== "started") return yield* Effect.die(new Error(JSON.stringify(answer)));
  return { name, id: answer.id!, room: "public", computer: f.computer };
});

// B16. Plant: read the lines of the loaded script.
it.effect.prop(
  "B16 property: a script given another program than the one it was loaded with is read with that one, here and in a script it calls, and ends before any step starts only when a line does not fit it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, chosen);
      const boards = [
        // Its `synced` says a note too.
        ["noted", yield* f.serve("board", "noted")],
        // It has no `synced`.
        ["mute", yield* f.serve("silent", "mute")],
      ] as const;
      const all = (Object.keys(chosen) as (keyof typeof chosen)[]).flatMap((script) =>
        boards.map(([kind, board]) => ({ script, kind, board })),
      );
      for (const { script, kind, board } of draw.order ? all : all.toReversed()) {
        const on = script + " on " + kind;
        const job = yield* choose(f, script, kind, board);
        yield* f.tell(job, "look", 3);
        yield* f.still;
        if (kind === "mute" && script.startsWith("notes")) {
          expect(yield* f.over(job), on).toBe(true);
          expect(yield* f.children(job), on).toEqual([]);
          expect(yield* f.reasons(job), on).toContain("BindingRefused");
          continue;
        }
        const words = kind === "mute" ? [] : [script.startsWith("notes") ? noted(4) : plain(4)];
        for (const word of ["synced", "failed"]) yield* f.tell(board.to, word, 4);
        yield* f.still;
        const inner = script.endsWith("below") ? yield* f.child(job.id, 0) : job;
        const log = yield* f.child(inner.id, 0);
        expect(yield* told(f, log, inner), on).toEqual([plain(3), ...words]);
        expect(yield* f.over(job), on).toBe(false);
      }
    }).pipe(Effect.scoped),
  times,
);

/** Each start that must be refused: the kind behind its one role, and what is said about it. */
const wrong = {
  event: { kind: "mute", code: "contract" },
  input: { kind: "deaf", code: "contract" },
  below: { kind: "mute", code: "contract" },
  loop: { kind: "provider", code: "cycle" },
} as const;
const pairs = (name: string, board: string) =>
  (name === "loop" ? ["a", "b"] : ["provider"]).map((role) => `${role}: @${board}`).join(", ");
const asked = {
  event: lined("@provider: synced -> @log.confirm"),
  input: lined(apply),
  below: calls("event"),
  // A loop only when both roles are one process.
  loop: "use @a\nuse @b\n@a: synced -> @b.synced",
};

/** The same scripts and programs for a project with a start file. */
const ownOf = (scripts: Readonly<Record<string, string>>) => {
  const made = programs();
  const own = {
    "tickets/note_log": made.noting,
    "tickets/relay": made.says("relay", "pass", "passed"),
    "tickets/pending_updates": made.steps.pending_updates,
    provider: { declaration: made.provider, implementation: made.provides },
    mute: made.mute,
    deaf: made.deaf,
    hearing: made.says("hearing", "pass", "heard"),
  };
  return { scripts, programs: own };
};

// Plants: look at no line at the prompt, in the room, or in the start file.
it.effect.prop(
  "C6 property: a start whose lines its process cannot do is refused before anything runs, with the same words at the prompt and in the start file, and by the room that got its line unchecked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, asked);
      const file = yield* startup(draw.id, 0, "", draw.order, { own: ownOf(asked) });
      const p = yield* file.open;
      let nth = 0;
      for (const [name, { kind, code }] of Object.entries(wrong)) {
        const board = yield* f.serve("board_" + name, kind);
        const line = `${name} with { ${pairs(name, "board")} } as job_${name}`;
        const typed = yield* f.type(line, { board });
        expect(typed, name).toMatchObject({ _tag: "refused", fault: { code } });
        const old = yield* f.prompt({ board }, f.unchecked);
        expect(yield* old.line(line), name).toMatchObject({ _tag: "accepted" });
        const all = (yield* decisions(f.ledger, ++nth)) as { result: object }[];
        expect(all.at(-1)!.result, name).toEqual({ _tag: "refused", reason: "invalid" });
        // With no `with` at all the prompt and the room look at the same lines.
        const bare = `${name} as bare_${name}`;
        expect(yield* f.type(bare, {}), name).toMatchObject({
          _tag: "refused",
          fault: { code: "binding" },
        });
        expect(yield* old.line(bare), name).toMatchObject({ _tag: "accepted" });
        const next = (yield* decisions(f.ledger, ++nth)) as { result: object }[];
        expect(next.at(-1)!.result, name).toEqual({ _tag: "refused", reason: "invalid" });
        const text = `from /packs/fabrika use ${kind}, ${name}
summon ${kind} as board_${name}
summon ${name} with { ${pairs(name, "board_" + name)} } as job_${name}`;
        const reports = yield* p.deploy({
          request: EntryId.make(name),
          source: text,
          deploy: name,
        });
        const said = typed._tag === "refused" ? typed.fault.explanation : "";
        expect(
          reports.find((one) => one.name === "job_" + name),
          name,
        ).toMatchObject({ status: "refused", reason: said });
      }
    }).pipe(Effect.scoped),
  times,
);

// Plant: look at the lines before any look at the grant. There are two, and one alone holds this.
it.effect.prop(
  "C7 property: a start file whose project may not start the script hears the same of a line that does not fit as of one that fits, and the reason only once it may",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const scripts = { event: asked.event, fits: lined("@provider: failed -> @log.confirm") };
      const f = yield* startup(draw.id, 0, "", draw.order, {
        own: ownOf(scripts),
      });
      const p = yield* f.open;
      const names = draw.order ? (["event", "fits"] as const) : (["fits", "event"] as const);
      const start = (request: string, script: string) =>
        Effect.map(
          p.deploy({
            request: EntryId.make(request + script),
            source: `from /packs/fabrika use mute, ${script}
summon mute as board
summon ${script} with { provider: @board } as job`,
            deploy: request + script,
          }),
          (reports) =>
            reports.flatMap(({ name, status, reason }) =>
              name === "job" ? [{ status, reason }] : [],
            ),
        );
      for (const script of names) f.denied.add("/packs/fabrika/" + script);
      const said = [];
      for (const script of names) said.push(yield* start("first", script));
      expect(said[0]).toMatchObject([{ status: "refused" }]);
      expect(said[0]).toEqual(said[1]);
      f.denied.clear();
      expect(yield* start("then", "event")).toMatchObject([{ status: "refused", reason: words }]);
      expect(yield* start("then", "fits")).toMatchObject([{ status: "started" }]);
    }).pipe(Effect.scoped),
  times,
);

const loop = `from ./tickets use note_log, pending_updates
use @a
use @b
inputs look u.look
note_log as log
pending_updates as u
@u: pending -> @log.confirm
@a: synced -> @b.synced`;
const loop_below = "from . use loop\nuse @a\nuse @b\ninputs look l.look\nloop as l";

// Plants: judge the loop on the lines of the loaded script, at the prompt, in the room, in the start file, in the job, or in a script it
// calls; or judge none there.
it.effect.prop(
  "C8 property: a loop is one of the lines the job runs: one process under two roles that never passes on what it is told starts and works however it is started, and one that does is refused",
  draws,
  (draw) => {
    const { all, layer } = logged();
    return Effect.gen(function* () {
      const scripts = { quiet, loop, loop_below };
      const f = yield* world(draw, scripts);
      const still = yield* f.start("quiet as still", {});
      const board = yield* f.serve("board", "provider");
      yield* f.still;
      const old = yield* f.prompt({ board }, f.unchecked);
      let nth = 1;
      const jobs: { readonly name: string; readonly job: To }[] = [];
      for (const name of ["loop", "loop_below"]) {
        const line = (on: string, as: string) => `${name} with { a: @${on}, b: @${on} } as ${as}`;
        const typed = yield* f.type(line("still", name + "_typed"), { board });
        expect(typed, name).toMatchObject({ _tag: "accepted" });
        jobs.push({ name, job: yield* f.job(++nth) });
        expect(yield* f.type(line("board", "x"), { board })).toMatchObject({
          _tag: "refused",
          fault: { code: "cycle" },
        });
        for (const [on, result] of [
          ["still", { _tag: "started" }],
          ["board", { _tag: "refused", reason: "invalid" }],
        ] as const) {
          expect(yield* old.line(line(on, name + "_" + on))).toMatchObject({ _tag: "accepted" });
          const said = (yield* decisions(f.ledger, ++nth)) as { result: object }[];
          expect(said.at(-1)!.result, name).toMatchObject(result);
          if (on === "still") jobs.push({ name, job: yield* f.job(nth) });
        }
        // Nobody asks before these jobs do.
        jobs.push({ name, job: yield* choose(f, name, "still", { to: still }, ["a", "b"]) });
        const over = yield* choose(f, name, "board", board, ["a", "b"]);
        yield* f.tell(over, "look", 3);
        yield* f.ended(over);
        expect(yield* f.children(over), name).toEqual([]);
        expect(yield* f.reasons(over), name).toContain("BindingRefused");
      }
      expect(all).toMatchObject([{ cause: "cycle" }, { cause: "cycle" }]);
      for (const { job } of jobs) yield* f.tell(job, "look", 3);
      for (const { job } of jobs) yield* f.child(job.id, 0);
      yield* f.still;
      yield* f.tell(still, "look", 5);
      yield* f.still;
      for (const { name, job } of jobs) {
        expect(yield* f.over(job), name).toBe(false);
        const inner = name === "loop" ? job : yield* f.child(job.id, 0);
        expect(yield* f.inbox(still, inner), name).toEqual([["synced", 5]]);
      }
      const file = yield* startup(draw.id, 0, "", draw.order, { own: ownOf(scripts) });
      const reports = yield* (yield* file.open).deploy({
        request: EntryId.make("loops"),
        source: `from /packs/fabrika use quiet, loop, loop_below
summon quiet as board
summon loop with { a: @board, b: @board } as first
summon loop_below with { a: @board, b: @board } as second`,
        deploy: "loops",
      });
      expect(reports.map(({ name, status }) => [name, status])).toEqual(
        ["board", "first", "second"].map((name) => [name, "started"]),
      );
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
  times,
);

// Plant: read a line with the version that its process runs now.
it.effect.prop(
  "C9 property: a job whose helper runs another version waits for the one it was given, and is not refused for a line that only that one fits",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { ...asks, ...below }, [], true);
      const board = yield* f.serve("board", "noted");
      const script = draw.order ? "needs" : "needs_below";
      const job = yield* f.start(`${script} with { provider: @board } as job`, { board });
      const inner = draw.order ? job : yield* f.child(job.id, 0);
      const log = yield* f.child(inner.id, 0);
      yield* f.tell(board.to, "synced", 1);
      yield* f.still;
      yield* f.select(board, "provider");
      yield* f.revive;
      yield* looks;
      expect(yield* f.over(job)).toBe(false);
      expect(yield* f.reasons(inner)).not.toContain("Binding");
      yield* TestClock.adjust(minutes(16));
      yield* f.ended(inner);
      expect(yield* f.reasons(inner)).toContain("BindingExpired");
      expect(yield* told(f, log, inner)).toEqual([noted(1)]);
    }).pipe(Effect.scoped),
  times,
);

/** Hears a running script. */
const top = `from ./tickets use note_log
use @source
note_log as log
@source: heard -> @log.confirm`;

// Plants: hold the job and say nothing; end it at a deadline while the program is missing; or wait for a script that is over.
for (const [over, how] of [
  [false, "waits and says why, past any deadline, and goes on when the program is back"],
  [true, "ends at once as lost when that script is over"],
] as const)
  for (const first of [false, true])
    it.effect.prop(
      `C10 property: a job that borrows a running script, whose own helper's program this host no longer has, ${how}, ${first ? "before its first step" : "after it has started"}`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* world(draw, { middle, top });
          const board = yield* f.serve("board", "noted");
          const mid = yield* f.start("middle with { provider: @board } as mid", { board });
          yield* f.child(mid.id, 0);
          const line = (as: string) => `top with { source: @mid } as ${as}`;
          let job: To;
          if (first) {
            yield* f.child((yield* f.start(line("other"), {})).id, 0);
            const waiting = yield* f.stopAt({ at: "send", side: "before", of: yield* f.room });
            yield* f.type(line("job"), {});
            yield* waiting;
            if (over) yield* f.end(mid);
            f.absent.add("noted");
            yield* f.revive;
            job = yield* f.last;
          } else {
            job = yield* f.start(line("job"), {});
            yield* f.child(job.id, 0);
            yield* f.still;
            if (over) {
              const held = yield* f.stopAt({ at: "send", side: "before", of: job.id });
              yield* f.tell(board.to, "synced", 1);
              yield* held;
              yield* f.end(mid);
            }
            f.absent.add("noted");
            yield* f.revive;
          }
          if (over) {
            yield* f.ended(job);
            expect(yield* f.reasons(job)).toContain("BindingLost");
            if (first) expect(yield* f.children(job)).toEqual([]);
            return;
          }
          yield* staysHeld(f, job);
          // The script it borrowed waits for that program too.
          expect(yield* lines(f, mid)).toEqual([why]);
          if (first) expect(yield* f.children(job)).toEqual([]);
          f.absent.clear();
          yield* f.revive;
          const step = yield* f.child(job.id, 0);
          yield* f.still;
          yield* f.tell(board.to, "synced", 2);
          yield* f.still;
          expect((yield* f.inbox(step, job)).length).toBeGreaterThan(0);
          expect(yield* f.over(job)).toBe(false);
        }).pipe(Effect.scoped),
      times,
    );

/** Borrows a process only for the age it leaves out, so an open reads its record to learn whether it still needs that process. */
const timed = `from ./tickets use aged
use @clock
args --age = @clock.maxAge
aged --age $age as r
@r: passed -> heard`;
/** Hears a running script and says the same. */
const passing = `from ./tickets use relay
use @source
relay as r
@source: heard -> @r.pass
@r: passed -> heard`;

// Plants: say of every held job that a version is missing; or say it of one that waits for a job which waits for that process.
it.effect.prop(
  "C10 property: a job that waits for a process whose saved record cannot be read here says that the process is held, and speaks of no version",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { timed, passing, top });
      const clock = yield* f.serve("clock", "urgent");
      yield* (yield* accepting(f))("clock", [
        { ...answer(30), program: "urgent", version: clock.version },
      ]);
      const mid = yield* f.start("timed with { clock: @clock } as mid", { clock });
      yield* f.child(mid.id, 0);
      const near = yield* f.start("passing with { source: @mid } as near", {});
      yield* f.child(near.id, 0);
      const job = yield* f.start("top with { source: @near } as job", {});
      yield* f.child(job.id, 0);
      yield* f.still;
      // An open reads those records only when a version is missing, here that of a process neither job has.
      yield* f.serve("board", "noted");
      f.absent.add("noted");
      f.garbled.add(mid.id);
      yield* f.revive;
      const says =
        "This job waits: a process it was given is held. It goes on when that process does, or stop it.";
      yield* staysHeld(f, job, says);
      expect(yield* lines(f, near)).toEqual([says]);
      f.garbled.clear();
      yield* f.revive;
      yield* f.still;
      expect(yield* f.over(job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// Plant: read a running script in a typed line's check with the lines it was loaded with.
it.effect.prop(
  "C11 property: a line typed between two processes reads a running script with that job's own programs: the same line is a loop over one job and connects over another",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const holds = `from ./tickets use own_provider
own_provider as p
${["synced", "failed", "answer", "closed"].map((word) => `@p: ${word} -> said`).join("\n")}`;
      const f = yield* world(draw, { middle, quiet, holds });
      const still = yield* f.start("quiet as still", {});
      const loud = yield* f.start("own_provider as loud", {});
      for (const name of ["still", "loud"]) {
        const job = yield* f.start(`middle with { provider: @${name} } as over_${name}`, {});
        yield* f.child(job.id, 0);
      }
      yield* f.still;
      const line = (name: string) => `@over_${name}: heard -> @${name}.synced`;
      expect(yield* f.type(line("loud"), {})).toMatchObject({ _tag: "refused" });
      expect(yield* f.type(line("still"), {})).toMatchObject({ _tag: "accepted" });
      yield* f.still;
      expect(yield* f.wires()).toMatchObject([{ _tag: "connected" }]);
      yield* f.tell(still, "look", 5);
      yield* f.still;
      expect(yield* told(f, yield* f.child(still.id, 1), still)).toEqual([plain(5)]);
      expect(yield* f.over(loud)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

/** The room knows a step it can type once a script has it. */
const holds =
  "from ./tickets use own_provider\nown_provider as p" +
  ["synced", "failed", "answer", "closed"].map((word) => `\n@p: ${word} -> said`).join("");
/** Says what a running script said, and lives on when that one ends. */
const after = `from ./tickets use relay
use @source
relay as r
@source: heard -> @r.pass
@source: ended -> gone
@r: passed -> heard`;
const near =
  after.replace("use @source", "use @source\nuse @provider") + "\n@provider: failed -> @r.pass";
/** A person can tell it something, so it has a turn that a law starts. */
const returns = back.replace("note_log as log", "inputs look log.confirm\nnote_log as log");
const refused = { _tag: "refused", fault: { code: "cycle" } };

// Plants: count a script that is over; take its absence for a fault of what stands beside it; or judge a job by what ran before its turn.
it.effect.prop(
  "C12 property: no line passes through a script that is over, and nobody else's start or line is refused for it: a script that was lent it lives on, with its other lines",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { middle, after, near, returns, holds });
      const loud = yield* f.start("own_provider as loud", {});
      const last = yield* f.start("own_provider as last", {});
      const jobs: To[] = [];
      for (const line of [
        "middle with { provider: @loud } as one",
        "after with { source: @one } as two",
        "after with { source: @two } as three",
        "near with { source: @one, provider: @loud } as four",
      ]) {
        const job = yield* f.start(line, {});
        yield* f.child(job.id, 0);
        jobs.push(job);
      }
      yield* f.still;
      const [one, two, three, four] = jobs as [To, To, To, To];
      // The script that is over is lent to this one, or to the one before it.
      const source = draw.order ? two : three;
      const at = draw.order ? "@two" : "@three";
      const line = (as: string, to = at) =>
        `returns with { source: ${to}, provider: @loud } as ${as}`;
      const wire = `${at}: heard -> @loud.synced`;
      const old = yield* f.prompt({}, f.unchecked);
      let nth = 6;
      const asked = Effect.fnUntraced(function* (as: string) {
        expect(yield* old.line(line(as))).toMatchObject({ _tag: "accepted" });
        const all = (yield* decisions(f.ledger, ++nth)) as { result: object }[];
        return all.at(-1)!.result;
      });
      const direct = (kind: string) =>
        choose(f, "returns", kind, { source, provider: loud }, ["source", "provider"]);

      // While they all run it is a loop, whoever looks.
      expect(yield* f.type(line("a"), {})).toMatchObject(refused);
      expect(yield* f.type(wire, {})).toMatchObject({ _tag: "refused" });
      expect(yield* asked("b")).toEqual({ _tag: "refused", reason: "invalid" });
      const early = yield* direct("early");
      yield* f.tell(early, "look", 3);
      yield* f.ended(early);
      expect(yield* f.reasons(early)).toContain("BindingRefused");

      // This one reads its lines while they all run, and is judged once one is over.
      const right = { at: "right", side: "after", of: "public" } as const;
      const turn = yield* f.stopAt(right);
      const late = yield* direct("late");
      yield* f.tell(late, "look", 3);
      yield* turn;
      // It asks for its own room first, then reads its lines, then asks for the room of what it was given.
      yield* yield* f.stopAt(right);
      yield* f.end(one);
      yield* f.go;
      yield* f.child(late.id, 0);
      yield* f.ended(one);
      yield* f.still;

      expect(yield* asked("c")).toMatchObject({ _tag: "started" });
      const started = [yield* f.job(nth)];
      for (const start of [line("d"), "middle with { provider: @loud } as fresh"]) {
        expect(yield* f.type(start, {}), start).toMatchObject({ _tag: "accepted" });
        started.push(yield* f.job(++nth));
      }
      for (const typed of [wire, "@four: heard -> @last.synced"])
        expect(yield* f.type(typed, {}), typed).toMatchObject({ _tag: "accepted" });
      yield* f.still;
      expect(yield* f.wires()).toMatchObject([{ _tag: "connected" }, { _tag: "connected" }]);
      for (const job of [two, three, four, late, ...started]) {
        expect(yield* f.over(job), job.name).toBe(false);
        yield* f.child(job.id, 0);
      }
      yield* f.tell(loud, "failed", 5, f.owner);
      yield* f.still;
      expect((yield* f.said(last)).map(({ event, update }) => [event, update])).toEqual([
        ["synced", 5],
      ]);
      // One that runs still makes a loop.
      expect(yield* f.type(line("e", "@fresh"), {})).toMatchObject(refused);
    }).pipe(Effect.scoped),
  times,
);

// Plant: take a script that has no life now for one that is over.
it.effect.prop(
  "C12 property: a script whose life is over but that keeps its name may come back, so a loop through it is still a loop",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { middle, after, back, holds });
      yield* f.start("own_provider as loud", {});
      const one = yield* f.start("middle with { provider: @loud } as one", {});
      yield* f.child(one.id, 0);
      const two = yield* f.start("after with { source: @one } as two", {});
      yield* f.child(two.id, 0);
      yield* f.still;
      yield* f.away(one);
      const read = f.ledger.transaction((tx) =>
        standingOf(Result.getOrThrow(ProcessLedger.registration(tx, one.name, one.id)), one.id),
      );
      expect(yield* read).toBe("held");
      const at = draw.order ? "@one" : "@two";
      const line = `back with { source: ${at}, provider: @loud } as x`;
      expect(yield* f.type(line, {})).toMatchObject(refused);
    }).pipe(Effect.scoped),
  times,
);

// Plant: count a script that is over.
it.effect.prop(
  "C12 property: a start file gives a script one that was lent a script: it is refused for a loop while they all run, and started when that one is over",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const scripts = { middle, after, back };
      const f = yield* startup(draw.id, 0, "", draw.order, { own: ownOf(scripts) });
      const p = yield* f.open;
      const source = `from /packs/fabrika use provider, middle, after, back
summon provider as board
summon middle with { provider: @board } as one
summon after with { source: @one } as two`;
      const deploy = (request: string, more = "") =>
        p.deploy({ request: EntryId.make(request), source: source + more, deploy: "all" });
      const first = yield* deploy("first");
      expect(first.map(({ status }) => status)).toEqual(["started", "started", "started"]);
      const line = "\nsummon back with { source: @two, provider: @board } as x";
      const last = Effect.fnUntraced(function* (request: string) {
        const all = yield* deploy(request, line);
        return all.find(({ name }) => name === "x");
      });
      expect(yield* last("alive")).toMatchObject({ status: "refused" });
      const one = yield* f.ledger.transaction(
        (tx) => Result.getOrThrow(ProcessLedger.registration(tx, Process.Name.make("one"))).holder!,
      );
      yield* stop(p, f.root, { name: one.process, id: one.id });
      expect(yield* last("over")).toMatchObject({ status: "started" });
    }).pipe(Effect.scoped),
  times,
);

/** Listens to a script and to a process, and passes on only what the process says. */
const mixed = `from ./tickets use relay
use @source
use @provider
relay as r
@source: ended -> gone
@provider: synced -> @r.pass
@r: passed -> heard`;
const pass = `from ./tickets use sync_log
use @x
use @y
sync_log as log
@x: synced -> @y.synced`;
/** Processes in the room, and a line typed from a script that was lent a running script, which can have been lent one itself. */
const reached = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  deep: boolean,
  under: string,
) {
  const f = yield* world(draw, { middle, mixed, pass, returns, holds });
  const board = yield* f.serve("board", under);
  const start = (as: string) => f.start("own_provider as " + as, {});
  const pa = yield* start("pa");
  const pb = yield* start("pb");
  yield* start("pc");
  const pd = yield* start("pd");
  const pe = yield* start("pe");
  const go = Effect.fnUntraced(function* (line: string) {
    const job = yield* f.start(line, { board });
    yield* f.child(job.id, 0);
    yield* f.still;
    return job;
  });
  const one = yield* go("middle with { provider: @board } as one");
  if (deep) yield* go("mixed with { source: @one, provider: @pc } as mid");
  const two = yield* go(`mixed with { source: ${deep ? "@mid" : "@one"}, provider: @pb } as two`);
  expect(yield* f.type("@two: heard -> @pa.synced", {})).toMatchObject({ _tag: "accepted" });
  yield* f.still;
  const room = yield* flowIn(f, two);
  const words = (to: To) =>
    Effect.map(f.said(to), (all) => all.map(({ event, update }) => [event, update]));
  /** The room still takes a line that has nothing to do with the others, and a start. */
  const goesOn = Effect.fnUntraced(function* (rest: typeof f.still | typeof looks = f.still) {
    expect(yield* f.type("@pd: synced -> @pe.synced", {})).toMatchObject({ _tag: "accepted" });
    yield* rest;
    yield* f.tell(pd, "synced", 90, f.owner);
    yield* rest;
    expect(yield* words(pe)).toEqual([["synced", 90]]);
    expect(yield* f.type("own_provider as more", {})).toMatchObject({ _tag: "accepted" });
  });
  return { f, one, two, pa, pb, room, words, goesOn };
});

for (const deep of [false, true]) {
  const how = deep ? "a script that was lent another one" : "a running script";
  // Plants: hand a script to a check without the ones behind it; or let the room's turn throw when a line fails its check.
  it.effect.prop(
    `C13 property: a typed line from a script that was lent ${how} carries its word once, and the room takes the next line`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, pa, pb, words, goesOn } = yield* reached(draw, deep, "provider");
        yield* f.tell(pb, "synced", draw.word, f.owner);
        yield* f.still;
        expect(yield* words(pa)).toEqual([["synced", draw.word]]);
        yield* goesOn();
      }).pipe(Effect.scoped),
    times,
  );
  // Plant: hand a script to a check without the ones behind it.
  it.effect.prop(
    `C13 property: a start that closes a loop through a typed line from a script that was lent ${how} is refused at the prompt with the name of that script, and again before its first step`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f } = yield* reached(draw, deep, "provider");
        const old = yield* f.prompt({}, f.unchecked);
        const line = "pass with { x: @pa, y: @pb } as x";
        const words = /shares @[xy]: @two in \/public\.$/u;
        expect(yield* f.type(line, {})).toMatchObject({
          _tag: "refused",
          fault: { code: "cycle", explanation: expect.stringMatching(words) },
        });
        expect(yield* old.line(line)).toMatchObject({ _tag: "accepted" });
        const job = yield* f.job(deep ? 9 : 8);
        yield* f.ended(job);
        expect(yield* f.reasons(job)).toContain("BindingRefused");
      }).pipe(Effect.scoped),
    times,
  );
  // Plant: hand a script to a check without the ones behind it.
  for (const change of ["ended", "without a life", "without its program", "over itself"] as const)
    it.effect.prop(
      `C13 property: the room goes on when what stands behind a typed line changed before its word is taken, and the word comes once it can: ${how}, ${change}`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const { f, one, two, pa, pb, words, goesOn } = yield* reached(draw, deep, "noted");
          yield* f.sleep;
          yield* f.tell(pb, "synced", draw.word, f.owner);
          yield* f.still;
          expect(yield* words(two)).toEqual([["heard", draw.word]]);
          expect(yield* words(pa)).toEqual([]);
          if (change === "ended") yield* f.end(one);
          if (change === "over itself") yield* f.end(two);
          if (change === "without a life") yield* f.away(one);
          if (change === "without its program") f.absent.add("noted");
          yield* f.revive;
          // A job that waits for what it was given saves each look, so nothing comes to rest.
          const rest = change.startsWith("without") ? looks : f.still;
          yield* rest;
          yield* goesOn(rest);
          if (change === "without its program") {
            expect(yield* words(pa)).toEqual([]);
            f.absent.clear();
            yield* f.revive;
            yield* f.still;
          }
          expect(yield* words(pa)).toEqual([["synced", draw.word]]);
        }).pipe(Effect.scoped),
      times,
    );
}

// Plants: let the room's turn throw when a line fails its check; count such a line as none; or let it hide the lines beside it.
it.effect.prop(
  "C13 property: a typed line that is a loop by itself holds back only itself: the room goes on, a start that shares its process is refused in words of its own, and one that does not is started",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, pa, pb, room, words, goesOn } = yield* reached(draw, false, "provider");
      yield* spoil(f, room);
      yield* f.still;
      const line = (x: string, y: string, as: string) =>
        `pass with { x: @${x}, y: @${y} } as ${as}`;
      expect(yield* f.type(line("pa", "pc", "x"), {})).toMatchObject({
        _tag: "refused",
        fault: { code: "unread", explanation: "A" + uncheckable.slice(1) },
      });
      // What is a loop without it is told as one.
      expect(yield* f.type(line("pa", "pb", "x"), {})).toMatchObject(refused);
      expect(yield* f.type(line("pd", "pc", "x"), {})).toMatchObject({ _tag: "accepted" });
      yield* f.still;
      yield* f.tell(pb, "synced", draw.word, f.owner);
      yield* f.still;
      expect(yield* words(pa)).toEqual([["synced", draw.word]]);
      yield* goesOn();
      expect(yield* words(pa)).toEqual([["synced", draw.word]]);
    }).pipe(Effect.scoped),
  times,
);

const uncheckable =
  "a line typed in a room does not pass its own check, so nobody can say whether this makes a loop with it. In that room, disconnect takes it out.";

// Plants: name the step that starts the line; or tell a person to type the line again.
it.effect.prop(
  "C14 property: whoever is refused for a line of a room they may not read hears that there is one and what helps, and no name of that room, for a typed line and for a start, at the prompt and from the room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { middle, holds });
      const { room: name, path } = yield* roomFor(f, "shut" + draw.id, f.me);
      const board = yield* f.serve("board", "provider");
      const go = Effect.fnUntraced(function* (line: string, options: Parameters<World["type"]>[2]) {
        const job = yield* f.start(line, { board }, options);
        if (line.startsWith("middle")) yield* f.child(job.id, 0);
        yield* f.still;
        return job;
      });
      const inside = { by: f.owner, path };
      yield* go("own_provider as other", {});
      yield* go("middle with { provider: @board } as open_script", {});
      const hidden = [
        yield* go("middle with { provider: @board } as payroll_script", inside),
        yield* go("own_provider as payroll_step", inside),
      ];
      const typed = yield* f.type("@payroll_script: heard -> @payroll_step.synced", {}, inside);
      expect(typed).toMatchObject({ _tag: "accepted" });
      yield* f.still;
      const line = "@open_script: heard -> @other.synced";
      const start = "middle with { provider: @board } as more";
      const by = { by: f.guest };
      // The prompt takes this one, and the room answers it after the other line went bad.
      yield* f.sleep;
      expect(yield* f.type(line, {}, by)).toMatchObject({ _tag: "accepted" });
      yield* spoil(f, yield* flowIn(f, hidden[0]!));
      yield* f.revive;
      yield* f.still;
      const said = [yield* f.type(line, {}, by), yield* f.type(start, { board }, by)];
      const words = ["not connected · " + uncheckable, "A" + uncheckable.slice(1)];
      expect(said).toMatchObject(
        words.map((explanation) => ({ _tag: "refused", fault: { code: "unread", explanation } })),
      );
      const answers = yield* f.wires();
      expect(answers).toMatchObject([{ _tag: "refused", reason: "unread" }]);
      for (const text of ["payroll", name, ...hidden.map(({ id }) => id)])
        expect(JSON.stringify([said, answers]), text).not.toContain(text);
      // Once it is taken out, both are taken.
      yield* f.unwire((yield* f.wires(name)).at(-1)!.number, name);
      yield* f.still;
      expect(yield* f.type(line, {}, by)).toMatchObject({ _tag: "accepted" });
    }).pipe(Effect.scoped),
  times,
);

// Plant: count a line that does not pass its own check as none.
it.effect.prop(
  "C15 property: a job that was accepted before a line beside it went bad ends before its first step, and the log says why",
  draws,
  (draw) => {
    const { all, layer } = logged();
    return Effect.gen(function* () {
      const { f, pa, room } = yield* reached(draw, false, "provider");
      const other = yield* f.last;
      const job = yield* choose(f, "returns", "early", { source: other, provider: pa }, [
        "source",
        "provider",
      ]);
      yield* f.still;
      yield* spoil(f, room);
      yield* f.tell(job, "look", 3);
      yield* f.ended(job);
      expect(yield* f.children(job)).toEqual([]);
      expect(yield* f.reasons(job)).toContain("BindingRefused");
      expect(all).toMatchObject([{ cause: "unread", explanation: "A" + uncheckable.slice(1) }]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
  times,
);
