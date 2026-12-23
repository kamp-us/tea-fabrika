// A script typed at a prompt gets each role nobody chose from the start file's process of that name, and a typed `@name` can mean one too.
// Every line here is typed, on a host that is given no lookup of its own, as the installed product has none.
import { expect, it } from "@effect/vitest";
import { read as parse, type Reply } from "@kalfa/fabsh";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Deferred, Effect, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { chosen, type lend } from "./Bindings.ts";
import { connect } from "./Connection.ts";
import { wire as saved } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { Script } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { lab, watch, Watch } from "./PromptBinding.test-support.ts";
import { decisions, facts, mailOf } from "./RoomFlow.test-support.ts";
import { pinOf, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { id, read } from "./Send.test-support.ts";
import { activate, summon, words } from "./ServiceCheck.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type To = Parameters<typeof lend>[2];
type Lab = Effect.Success<ReturnType<typeof lab>>;
const one = <const A extends readonly [string | boolean, ...Array<string | boolean>]>(
  ...values: A
) => Arbitrary.schema(Schema.Literals(values));
/** Each of these with each of those, so a law can name every pair: a draw may leave a kind out, and the seed is fixed. */
const pairs = <const A, const B>(these: readonly A[], those: readonly B[]) =>
  these.flatMap((a) => those.map((b) => [a, b] as const));
/** Whose `use` line has the role: the started script's, or one's that it calls. */
const scripts = ["its own use", "a called script's use"] as const;
const fault = (explanation: string) => ({ _tag: "refused", fault: { explanation } });
/** What a person reads when a script has a role that no process can be named after. */
const unnamed = (role: string) =>
  `No @${role} here. Choose a process for it: with { ${role}: @name }.`;
const refused = (code: string) => ({ _tag: "refused", fault: { code } });
/** A script whose own `use @own` its step needs. */
const direct = "use @own\nfrom . use pull\ninputs go p.go\npull with { changes: @own } as p";
/** One that only holds the role, so any program may fill it. */
const holds = "use @own\nfrom . use pull\ninputs go p.go\npull as p";
/** The same through a script it calls. */
const calls = { source: "from . use inner\ninner as i", called: { inner: direct } };
/** What a refusal says, without its place in the line, and with the name a person typed there taken out. */
const said = (reply: Reply, typed = "ghost") => {
  if (reply._tag !== "refused") throw new Error(JSON.stringify(reply));
  const { range: _, expected, explanation, ...rest } = reply.fault;
  return {
    ...rest,
    explanation: explanation.replaceAll("@" + typed, "@NAME"),
    expected: expected === typed ? "NAME" : expected,
  };
};
/** Run a line that must be refused, and see that it left nothing behind: no line for the room, and no start. */
const nothing = Effect.fnUntraced(function* <E, R>(f: Lab, line: Effect.Effect<Reply, E, R>) {
  const saved = Effect.gen(function* () {
    const starts = (yield* facts(f.ledger)).filter(({ type }) => type === "starting");
    const sent = (yield* f.sends).filter((row) => JSON.stringify(row.body).includes('"rooms/'));
    return [sent, starts, yield* read(f.ledger, "os/steps")];
  });
  const before = yield* saved;
  const reply = yield* line;
  expect(reply._tag).toBe("refused");
  expect(yield* saved).toEqual(before);
  return reply;
});
/** How many lines the room's flow holds. */
const roomMail = Effect.fnUntraced(function* (f: Lab) {
  const [first] = yield* f.run(f.p.find());
  return (yield* read(f.ledger, InboxLedger.streamOf(first!.to.name))).length;
});
/** The same for a send, whose own refusal is saved. */
const nothingButSends = Effect.fnUntraced(function* <E, R>(
  f: Lab,
  line: Effect.Effect<Reply, E, R>,
) {
  const rooms = Effect.gen(function* () {
    const jobs = yield* read(f.ledger, "os/steps");
    return [jobs, (yield* f.accepted(1)).bindings, yield* roomMail(f)];
  });
  const before = yield* rooms;
  const reply = yield* line;
  expect(yield* rooms).toEqual(before);
  return reply;
});
/** A room of its own under `/public`, where the guest who types has exactly these rights. */
const vaultWith = Effect.fnUntraced(function* (
  f: Lab,
  n: number,
  rights: "neither read nor use" | "read" | "use" | "both",
) {
  const vault = "vault" + n;
  yield* f.add("public", vault, vault, "own");
  yield* f.setup(vault);
  if (rights === "read" || rights === "both") yield* f.grant(vault, "reader");
  // Each `use` also copies what was saved so far to the ledger the project reads.
  yield* f.use(vault);
  if (rights !== "use" && rights !== "both") yield* f.use(vault, "Delete");
  return vault;
});
/** The launch the nth job got. */
const launchOf = Effect.fnUntraced(function* (f: Lab, n: number) {
  const job = yield* f.job(n);
  const [start] = yield* read(f.ledger, ProcessLedger.streamOf(job.name));
  const { args } = start!.body as { args: { borrowed: object[]; chosen?: string[] } };
  return { job, ...args };
});

/** The same line typed on a laptop that joined the project, and the project's answer to one that is older: it knows only what it says it does. */
const onLaptop = Effect.fnUntraced(function* (f: Lab) {
  const host = yield* projectHost(
    f.ledger,
    { project: f.project, place: f.computer },
    f.root,
    f.programs,
    { rooms: f.rooms, options: f.options({}) },
  );
  const a = yield* laptop(f.member);
  const prepared = yield* a.home.prepare(f.project, f.member, f.other);
  const binding = yield* host.register(prepared);
  const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
  const calls = routing({
    ledger: a.ledger,
    computer: { project: f.project, place },
    root: prepared.issuer,
    binding,
    programs: [],
    senders: [binding.sender],
  });
  const source = "named as job";
  const line = {
    id: delivery("launch"),
    entry: "prompt" as const,
    source,
    choices: [{ room: "/packs/sample", name: "named", origin: { start: 0, end: 5 } }],
  };
  const pin = yield* pinOf(host, binding, "/public");
  const typed = yield* calls.remote(link).prepare(id(), "/public", line, pin);
  const prepare = { _tag: "prepare", keep: true, prompt: id(), path: "/public" } as const;
  const ask = { ...prepare, pin, line };
  const older = (knows: object) => link.exchange({ ...ask, ...knows });
  return { typed, older };
});

// Plants: drop the binding (main); give both roles the first process; look the role up through the room's names; mark the role as chosen.
for (const [shape, decoy] of pairs(
  ["for a script's own use", "through a called script", "for two roles"],
  ["none", "before", "after"],
))
  it.effect.prop(
    `R1 property: each role nobody chose is the start file's process of that name, by its id, beside a room step with the role's name, and the job's first step starts, ${shape} (room step: ${decoy})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const names = shape === "for two roles" ? ["own", "second"] : ["own"];
        const f = yield* lab(
          draw,
          shape === "through a called script"
            ? calls
            : {
                source: names.map((name) => `use @${name}\n`).join("") + direct.slice(9),
              },
          { switches: true },
        );
        const p = yield* f.prompt({});
        if (decoy === "before") status(yield* p.line("push as own"), "accepted");
        const services = yield* summon(
          f,
          "first",
          Object.fromEntries((draw.word % 2 ? names.toReversed() : names).map((n) => [n, []])),
        );
        if (decoy === "after") status(yield* p.line("push as own"), "accepted");
        const nth = decoy === "none" ? 1 : 2;
        if (nth === 2) yield* f.job(1);
        status(yield* p.line("named as job"), "accepted");
        const { bindings } = yield* f.accepted(nth);
        expect(new Map(bindings.map((b) => [b.role, b]))).toEqual(
          new Map(names.map((role) => [role, { role, to: services[role]!.to, project: true }])),
        );
        const { job, borrowed, chosen } = yield* launchOf(f, nth);
        expect(borrowed).toHaveLength(names.length);
        for (const role of names) expect(borrowed).toContainEqual({ ...services[role]!.to, role });
        // The line has no `with`, so the job names no chosen role.
        expect(chosen).toBeUndefined();
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: ask the start file before the room; ask only the room (main); fall back to the start file when the room's step does not fit.
for (const where of ["room", "file", "both"] as const)
  it.effect.prop(
    `R2 property: a typed @name is the room's step of that name, else the start file's process, and one that does not fit never gives way to another, held in ${where}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, { source: holds }, { role: "own", switches: true });
        const p = yield* f.prompt({});
        const typed = " with { own: @x } as ";
        const unknown = yield* nothing(f, p.line("named" + typed + "job"));
        expect(unknown).toMatchObject(refused("unknown-actor"));
        const services = yield* summon(f, "first", {
          own: [],
          ...(where === "room" ? {} : { x: [] }),
          other: ["other"],
        });
        let step: object | undefined;
        if (where !== "file") {
          status(yield* p.line("push as x"), "accepted");
          step = yield* f.job(1);
        }
        status(yield* p.line("named" + typed + "job"), "accepted");
        const nth = step ? 2 : 1;
        const to = step ?? services.x!.to;
        expect((yield* f.accepted(nth)).bindings).toEqual([{ role: "own", to }]);
        const { job, borrowed, chosen } = yield* launchOf(f, nth);
        expect(borrowed).toEqual([{ ...to, role: "own" }]);
        expect(chosen).toEqual(["own"]);
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
        // `task` has a step that asks this role something, which neither of these can answer.
        const misfit = step ? "x" : "other";
        expect(yield* nothing(f, p.line(`task with { own: @${misfit} } as other`))).toMatchObject(
          fault(words.unserved("own", "other > p").replace("@own", "@" + misfit)),
        );
        expect(said(yield* p.line("task with { own: @nobody } as other"), "nobody")).toEqual(
          said(unknown, "x"),
        );
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: keep the typed and the filled processes in one map, by the name after the @.
it.effect.prop(
  "R2 property: a room step typed for one role leaves the role of its own name to the start file",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const uses = draw.order ? "use @own\nuse @second" : "use @second\nuse @own";
      const f = yield* lab(draw, { source: holds.replace("use @own", uses) }, { switches: true });
      const { second } = yield* summon(f, "first", { second: [] });
      const p = yield* f.prompt({});
      status(yield* p.line("push as second"), "accepted");
      const step = yield* f.job(1);
      status(yield* p.line("named with { own: @second } as job"), "accepted");
      const { bindings } = yield* f.accepted(2);
      expect(new Map(bindings.map((b) => [b.role, b]))).toEqual(
        new Map<string, object>([
          ["own", { role: "own", to: step }],
          ["second", { role: "second", to: second!.to, project: true }],
        ]),
      );
    }).pipe(Effect.scoped),
  depth,
);

// Plants: go on to the start file when nobody can reach the agent; fill a role with the asker's agent; ask the start file before the agent.
it.effect.prop(
  "R2 property: a typed @name is the asker's own agent before the start file's process, also when nobody can reach it, and a role nobody chose is never that agent",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { source: holds }, { role: "own", switches: true });
      const { own, x } = yield* summon(f, "first", { own: [], x: [] });
      const mine = yield* f.serve("mine");
      const p = yield* f.prompt({});
      f.held.agents = { own: mine, x: mine };
      status(yield* p.line("named with { own: @x } as typed"), "accepted");
      expect((yield* f.accepted(1)).bindings).toEqual([{ role: "own", to: mine.to }]);
      for (const [i, agent] of ([mine, "missing"] as const).entries()) {
        f.held.agents = { own: agent };
        status(yield* p.line("named as filled" + i), "accepted");
        expect((yield* f.accepted(2 + i)).bindings).toEqual([
          { role: "own", to: own!.to, project: true },
        ]);
      }
      // Every job has started its step, so that only the lines below could write.
      for (const n of [1, 2, 3]) {
        const { job } = yield* launchOf(f, n);
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
      }
      f.held.agents = { x: "missing" };
      for (const line of [
        (name: string) => `named with { own: @${name} } as job`,
        (name: string) => `@${name} go`,
        (name: string) => `@typed: ended -> @${name}.go`,
      ])
        expect(said(yield* nothing(f, p.line(line("x"))), "x")).toEqual(
          said(yield* p.line(line("ghost"))),
        );
      expect(yield* read(f.ledger, InboxLedger.streamOf(x!.to.name))).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

/** The answer for `--age` that the project accepted for its own listener. */
const listens = (seconds: number) => ({
  program: "listener",
  operation: "maxAge",
  version: version(7),
  answer: saved(seconds),
  source: "project file" as const,
});
/** A script that asks the role for the argument its line leaves out. */
const asks = "use @own\nfrom . use pull\nargs --age = @own.maxAge\npull --age $age as p";

// Plants: refuse another program, version or room; save the version of the start file's line and not the one that runs.
for (const [differs, use] of pairs(
  ["program", "version", "version since its start", "room"],
  scripts,
))
  it.effect.prop(
    `R3 property: a start file's process with another ${differs} that fits is accepted, and the job saves its id and the version it was checked with, for ${use}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, use === scripts[1] ? calls : { source: direct }, {
          switches: true,
        });
        const room = yield* vaultWith(f, draw.id, "both");
        const kinds = { program: ["rival"], version: ["newer"], room: ["listener", room] } as const;
        const { own: first } = yield* summon(f, "first", {
          own: differs === "version since its start" ? [] : kinds[differs],
        });
        const own =
          differs === "version since its start" ? yield* f.change(first!, "newer") : first!;
        status(yield* (yield* f.prompt({})).line("named as job"), "accepted");
        expect((yield* f.accepted(1)).bindings).toEqual([
          { role: "own", to: own.to, project: true },
        ]);
        const { job, borrowed } = yield* launchOf(f, 1);
        expect(borrowed).toMatchObject([{ ...own.to, role: "own" }]);
        const { role: _, change, ...to } = borrowed[0] as To & { role: string; change?: string };
        const role = {
          path: [],
          role: "own",
          requirement: { _tag: "actor", role: "own" },
          choice: { _tag: "outstanding" },
        } as const;
        const { requirement } = yield* f.ledger.transaction((tx) =>
          chosen(tx, { _tag: "process", role: "own", to, ...(change && { change }) }, role),
        );
        expect(requirement).toMatchObject({ program: own.registration, version: own.version });
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: skip what the steps need; compare the operation's name alone; ask nothing of a left-out argument.
for (const [[lacks, kind, more], use] of pairs(
  [
    ["the operation", "other", {}],
    ["the input of its operation", "input", {}],
    ["the answer of its operation", "answer", {}],
    ["updates that go on", "events", { wants: "updates" }],
    ["the answer to an argument the line leaves out", "other", { ages: true }],
  ],
  scripts,
))
  it.effect.prop(
    `R3 property: a start file's process without ${lacks} is refused with that reason and saves nothing, and the same line starts with one that has it, for ${use}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const called = use === scripts[1];
        const source = "ages" in more ? asks : direct;
        const f = yield* lab(
          draw,
          { ...(called ? { ...calls, called: { inner: source } } : { source }), ...more },
          { switches: true },
        );
        const answers = "ages" in more ? [listens(30)] : undefined;
        const { own } = yield* summon(f, "first", { own: [kind] }, answers);
        const p = yield* f.prompt({});
        expect(yield* nothing(f, p.line("named as job"))).toMatchObject(
          fault(
            "ages" in more
              ? "@own does not answer maxAge, so --age cannot ask for it."
              : words.unserved("own", called ? "i > p" : "p", kind === "other" ? undefined : kind),
          ),
        );
        yield* f.stop(own!.to.name);
        const { own: fits } = yield* summon(f, "again", { own: [] }, answers);
        status(yield* p.line("named as job"), "accepted");
        expect((yield* f.accepted(1)).bindings).toMatchObject([{ to: fits!.to }]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: take the age as met by any program that serves the operation.
it.effect.prop(
  "R3 property: how often a start file's process checks is read from its own start, by whichever program, and a job it is too slow for ends before any step",
  { ...draws, rival: one(true, false), quick: one(true, false) },
  ({ rival, quick, ...draw }) =>
    Effect.gen(function* () {
      const source = "use @own\nfrom . use pull\npull --every 30sec with { changes: @own } as p";
      const f = yield* lab(draw, { source, wants: "freshness" }, { switches: true });
      const shortest = quick ? 30 : 31;
      yield* summon(f, "first", { own: [rival ? "rival" : "listener", "public", shortest] });
      status(yield* (yield* f.prompt({})).line("named as job"), "accepted");
      const { job } = yield* launchOf(f, 1);
      const step = ProcessLedger.streamOf(Script.childName(job.id, 0));
      const over = f.appended(ProcessLedger.streamOf(job.name), ({ type }) => type === "released");
      const first = yield* Effect.raceFirst(
        Effect.as(f.appended(step), "a step"),
        Effect.as(over, "the end"),
      );
      expect(first).toBe(quick ? "a step" : "the end");
      if (!quick) expect(yield* read(f.ledger, step)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: hold a job once the start file names another program for its role; hold it once its process ended, whatever has the name now; let
// only the same program take over; let a program that does not serve the step take over.
const taking = {
  "still runs":
    "a job typed at the prompt goes on with the process it saved while that runs, when the start file later names",
  "has ended":
    "once the process a typed job saved has ended, the job's next call goes to the one that took its name and fits,",
  "gave way to a misfit":
    "once the process a typed job saved has ended and one that does not fit took its name, the job calls neither, goes on waiting and keeps its input for one that fits, after",
} as const;
for (const [[was, kind, name], when] of pairs(
  [
    ["still runs", "rival", "another program for the role"],
    ["has ended", "listener", "of the same program"],
    ["has ended", "newer", "of a newer version"],
    ["has ended", "rival", "of another program"],
    ["gave way to a misfit", "other", "one without the operation"],
    ["gave way to a misfit", "input", "one whose operation takes something else"],
    ["gave way to a misfit", "answer", "one whose operation answers something else"],
  ],
  ["with no reopen", "also after a reopen"],
))
  it.effect.prop(
    `R3 property: ${taking[was]} ${name}, ${when}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const bound: string[] = [];
        const f = yield* lab(draw, { source: direct }, { switches: true, bound });
        const { own } = yield* summon(f, "first", { own: [] });
        status(yield* (yield* f.prompt({})).line("named as job"), "accepted");
        const { job, borrowed } = yield* launchOf(f, 1);
        // The job uses the process before anything changes.
        expect(yield* f.asked(job)).toBe("goes on");
        yield* Effect.repeat(
          Effect.andThen(
            Effect.yieldNow,
            Effect.sync(() => bound.length),
          ),
          { until: (n) => n > 0 },
        );
        bound.length = 0;
        let to = own!.to.id;
        if (was === "still runs") {
          const at = { project: f.project, root: f.root, place: f.computer };
          yield* activate(f.ledger, at, "second", `from . use ${kind}\nsummon ${kind} as own`);
        } else {
          yield* f.stop(own!.to.name);
          to = (yield* summon(f, "second", { own: [kind] })).own!.to.id;
          expect(to).not.toBe(own!.to.id);
        }
        if (when === "also after a reopen") yield* f.reopen();
        status(yield* (yield* f.prompt({})).line("@job go"), "accepted");
        // The call leaves, or the job saves until when it waits.
        const waits = Effect.map(f.deadlines(job), ({ size }) => size > 0);
        yield* Effect.repeat(
          Effect.andThen(
            Effect.yieldNow,
            Effect.map(waits, (waiting) => waiting || bound.length > 0),
          ),
          { until: (settled) => settled },
        );
        expect(yield* waits, "the job waits").toBe(was === "gave way to a misfit");
        if (was === "gave way to a misfit") {
          const journal = `journal/${job.name}#${job.id}`;
          yield* f.appended(journal, ({ body }) =>
            JSON.stringify(body).includes('"binding-wait":{"waiting":true'),
          );
          // It looks again and again, and the misfit stays one.
          yield* TestClock.adjust("1 minute");
          expect(bound, "called").toEqual([]);
          yield* f.stop(own!.to.name);
          to = (yield* summon(f, "third", { own: ["rival"] })).own!.to.id;
          yield* TestClock.adjust("1 minute");
          const called = Effect.repeat(
            Effect.andThen(
              Effect.yieldNow,
              Effect.sync(() => bound.length),
            ),
            { until: (n) => n > 0 },
          );
          const ended = f.appended(
            ProcessLedger.streamOf(job.name),
            ({ type }) => type === "released",
          );
          // Real time, for a call that should have come and did not. A passing run never waits for it.
          const late = Effect.promise(() => new Promise((done) => setTimeout(done, 10_000)));
          const kept = yield* Effect.raceFirst(
            Effect.as(called, "called"),
            Effect.raceFirst(Effect.as(ended, "ended"), Effect.as(late, "nothing")),
          );
          expect(kept, "the kept input").toBe("called");
        }
        expect(new Set(bound)).toEqual(new Set([to]));
        expect((yield* launchOf(f, 1)).borrowed).toEqual(borrowed);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: say `denied` for a hidden process; say `unknown-actor` to somebody who may read its room; leave the check of its room out; tell
// everybody that a stopped one is not running.
for (const rights of ["neither read nor use", "read", "use", "both"] as const)
  it.effect.prop(
    `R4 property: use of the process's own room decides, read alone is denied, and without both the answer is the one for a name that does not exist, with ${rights}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, { source: direct }, { switches: true });
        const vault = yield* vaultWith(f, draw.id, rights);
        const { own } = yield* summon(f, "first", { own: ["listener", vault] });
        const p = yield* f.prompt({});
        const filled = p.line("named as job");
        const typed = p.line("named with { own: @own } as job");
        const ghost = said(yield* p.line("named with { own: @ghost } as job"));
        const plain = {
          code: "unknown-actor",
          explanation: "The computer cannot accept this line.",
          related: [],
          expected: undefined,
        };
        const lines = draw.order ? [filled, typed] : [typed, filled];
        const may = rights === "use" || rights === "both";
        for (const [i, line] of lines.entries())
          if (may) {
            status(yield* line, "accepted");
            expect((yield* f.accepted(i + 1)).bindings).toMatchObject([
              { role: "own", to: own!.to },
            ]);
          } else if (rights === "read")
            expect(yield* nothing(f, line)).toMatchObject(refused("denied"));
          else {
            const reply = yield* nothing(f, line);
            if (line === typed) expect(said(reply, "own")).toEqual(ghost);
            else {
              // Nobody typed this name, so the plain answer gives none away.
              expect(said(reply)).toEqual(plain);
              expect(JSON.stringify(reply)).not.toContain("@own");
            }
          }
        // The room settles its jobs first, so that only the lines below could write.
        if (may) yield* f.job(2);
        yield* f.stop(own!.to.name);
        expect(said(yield* typed, "own")).toEqual(ghost);
        const reply = yield* filled;
        if (rights === "neither read nor use") expect(said(reply)).toEqual(plain);
        else expect(reply).toMatchObject(fault(words.down("own")));
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: ask `use` of the room it is typed in when the process cannot be had; ask `run` of the process's room; leave either check out.
for (const how of ["typed", "filled"] as const)
  it.effect.prop(
    `R4 property: a start asks the right to start jobs in the room it is typed in, and only use of the room of a ${how} process`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, { source: direct }, { switches: true });
        const shut = yield* vaultWith(f, draw.id, "read");
        // Every member may use what runs in /packs, and start nothing there.
        const { own } = yield* summon(f, "first", {
          own: ["listener", "packs"],
          shut: ["listener", shut],
        });
        const at = Effect.fnUntraced(function* (path: string) {
          const { line } = yield* f.run(f.p.fabsh(f.options({})).prompt(path));
          status(yield* f.run(line("from /packs/sample use named")), "local");
          return (source: string) => f.run(line(source));
        });
        const [open, packs] = [yield* at("/public"), yield* at("/packs")];
        const start = `named${how === "typed" ? " with { own: @own }" : ""} as job`;
        expect(yield* nothing(f, packs(start))).toMatchObject(refused("denied"));
        status(yield* open(start), "accepted");
        expect((yield* f.accepted(1)).bindings).toMatchObject([{ role: "own", to: own!.to }]);
        const { job } = yield* launchOf(f, 1);
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
        // Here the sender may start jobs, and may not use the process.
        expect(yield* nothing(f, open("named with { own: @shut } as other"))).toMatchObject(
          refused("denied"),
        );
        if (how === "typed") return;
        // What is wrong with the process is no business of a person who may not start the job.
        yield* f.stop(own!.to.name);
        expect(yield* nothing(f, packs(start))).toMatchObject(refused("denied"));
        yield* f.use("packs");
        expect(yield* nothing(f, packs(start))).toMatchObject(fault(words.down("own")));
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: check the use of the process's room at the prompt alone.
for (const how of ["typed", "filled"] as const)
  it.effect.prop(
    `R4 property: a use taken away between the prompt's answer and the send refuses the line, and nothing starts, for a ${how} name`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, { source: direct }, { switches: true });
        const vault = yield* vaultWith(f, draw.id, "both");
        yield* summon(f, "first", { own: ["listener", vault] });
        const host = yield* f.host({});
        const send = Effect.fnUntraced(function* (key: string, between: Effect.Effect<unknown>) {
          const source = `named${how === "typed" ? " with { own: @own }" : ""} as ${key}`;
          const local = delivery(key);
          const node = parse(source, "prompt").nodes[0]!;
          const line = { id: local, source, entry: "prompt" as const, choices: [] };
          const ready = yield* host.prepare(line, node);
          if (ready._tag !== "dispatch") return expect.fail(JSON.stringify(ready));
          yield* between;
          return yield* host.admit(local, ready.request);
        });
        status(yield* send("one", Effect.void), "accepted");
        yield* f.job(1);
        expect(
          yield* nothingButSends(f, send("two", Effect.orDie(f.use(vault, "Delete")))),
        ).toMatchObject(refused("denied"));
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: remember the first answer; keep the version the line started with; count a process that is gone.
it.effect.prop(
  "R5 property: after a reopen, a version change or a new start the next line gets the id and the version of now",
  {
    ...draws,
    events: Arbitrary.schema(
      Schema.Array(Schema.Literals(["reopen", "change", "again"])).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(3),
      ),
    ),
    typed: one(true, false),
  },
  ({ events, typed, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { source: direct }, { switches: true });
      let { own } = yield* summon(f, "first", { own: [] });
      let kind: "listener" | "newer" = "listener";
      let changed = false;
      for (const [i, event] of [undefined, ...events].entries()) {
        if (event === "reopen") yield* f.reopen();
        else if (event === "change") {
          kind = kind === "listener" ? "newer" : "listener";
          own = yield* f.change(own!, kind);
          changed = true;
        } else if (event === "again") {
          yield* f.stop(own!.to.name);
          ({ own } = yield* summon(f, "again" + i, { own: [kind] }));
          changed = false;
        }
        const prompt = yield* f.prompt({});
        const line = `named${typed === i % 2 > 0 ? " with { own: @own }" : ""} as job${i}`;
        status(yield* prompt.line(line), "accepted");
        const { bindings, metadata } = yield* f.accepted(i + 1);
        expect(bindings).toMatchObject([{ role: "own", to: own!.to }]);
        // The version the process ran then is saved beside the line, as for a typed service.
        expect("changes" in metadata).toBe(changed);
        const { job } = yield* launchOf(f, i + 1);
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: count only a process that is live now.
for (const how of ["typed", "filled"] as const)
  it.effect.prop(
    `R5 property: a process that is down and will start again counts, by the same id, for a ${how} name`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, { source: direct }, { switches: true });
        const { own } = yield* summon(f, "first", { own: ["frail"] });
        const p = yield* f.prompt({});
        status(yield* p.line("@own go"), "accepted");
        const stream = ProcessLedger.streamOf(own!.to.name);
        const life = Effect.map(read(f.ledger, stream), (rows) => rows.map(({ type }) => type));
        yield* Effect.repeat(life, { until: (rows) => rows.includes("exited") });
        status(
          yield* p.line(`named${how === "typed" ? " with { own: @own }" : ""} as job`),
          "accepted",
        );
        expect((yield* launchOf(f, 1)).borrowed).toEqual([{ ...own!.to, role: "own" }]);
        // Nothing moved the clock, so it was down all the time.
        expect((yield* life).filter((type) => type === "started")).toHaveLength(1);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: treat the line as enough.
for (const [was, use] of pairs(["never started", "was stopped"], scripts))
  it.effect.prop(
    `R6 property: a line whose process ${was} is refused in its own words and saves nothing, and the script starts once the process runs, for ${use}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, use === scripts[1] ? calls : { source: direct }, {
          switches: true,
        });
        const at = { project: f.project, root: f.root, place: f.computer };
        if (was === "never started")
          yield* activate(f.ledger, at, "first", "from . use config\nsummon config as own");
        else yield* f.stop((yield* summon(f, "first", { own: [] })).own!.to.name);
        const p = yield* f.prompt({});
        const reply = yield* nothing(f, p.line("named as job"));
        expect(reply).toMatchObject(fault(words.down("own")));
        const { own } = yield* summon(f, "again", { own: [] });
        status(yield* p.line("named as job"), "accepted");
        expect((yield* f.accepted(1)).bindings).toMatchObject([{ to: own!.to }]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: stop the filled process with the job.
it.effect.prop(
  "R7 property: the borrowed process stays up when the job ends",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { source: direct }, { switches: true });
      const { own } = yield* summon(f, "first", { own: [] });
      const p = yield* f.prompt({});
      status(yield* p.line("named as one"), "accepted");
      const { job } = yield* launchOf(f, 1);
      yield* f.end(job.name);
      const lives = (name: typeof Process.Name.Type) =>
        f.ledger.transaction((tx) => {
          const { holder, life } = Result.getOrThrow(ProcessLedger.registration(tx, name));
          return holder && life.fate._tag === "live" && holder.id;
        });
      expect(yield* lives(job.name)).toBeFalsy();
      expect(yield* lives(own!.to.name)).toBe(own!.to.id);
      status(yield* p.line("named as two"), "accepted");
      expect((yield* f.accepted(2)).bindings).toMatchObject([{ to: own!.to }]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: fill the argument in from somewhere else, or leave the role empty (main).
for (const by of ["typed in the line", "left out", "left out of a called script"] as const)
  it.effect.prop(
    `R8 property: a step whose argument is ${by} gets the typed value or else the one the project accepted`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const seconds = 30 + draw.word;
        const called = by === "left out of a called script";
        const typed = by === "typed in the line";
        const f = yield* lab(
          draw,
          {
            ...(called ? { ...calls, called: { inner: asks } } : { source: asks }),
            ages: true,
          },
          { switches: true },
        );
        const { own } = yield* summon(f, "first", { own: [] }, [listens(seconds)]);
        const p = yield* f.prompt({});
        status(yield* p.line(`named${typed ? " --age 7sec" : ""} as job`), "accepted");
        expect((yield* f.accepted(1)).bindings).toMatchObject([{ to: own!.to }]);
        const { job } = yield* launchOf(f, 1);
        const childOf = Effect.fnUntraced(function* (of: typeof Process.Id.Type) {
          const stream = ProcessLedger.streamOf(Script.childName(of, 0));
          yield* f.appended(stream);
          const [start] = yield* read(f.ledger, stream);
          return start!.body as { id: typeof Process.Id.Type; args: { age: unknown } };
        });
        const first = yield* childOf(job.id);
        const step = called ? yield* childOf(first.id) : first;
        expect(step.args.age).toEqual(typed ? saved(7) : saved(seconds));
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: ask only the processes that the line itself lends.
it.effect.prop(
  "R8 property: a line that leaves out an argument whose filled process has no accepted answer is refused, says so and saves nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(
        draw,
        {
          source: "use @second\nfrom . use inner\ninner with { own: @second } as i",
          called: {
            inner: "use @own\nfrom . use pull\nargs --age = @own.maxAge\npull --age $age as p",
          },
          ages: true,
        },
        { switches: true },
      );
      yield* summon(f, "first", { second: [] });
      const p = yield* f.prompt({});
      expect(yield* nothing(f, p.line("named as job"))).toMatchObject(
        fault("@second has no accepted answer for maxAge, so --age of i cannot ask it."),
      );
    }).pipe(Effect.scoped),
  depth,
);

// Plants: answer the step with the project's own service; skip a role that no script names (main); accept one that nobody supplies; skip what the step asks of it; fill it although the project's own service answers the step.
for (const [which, step] of pairs(
  [
    "serves it",
    "does not serve it",
    "does not run",
    "has no line",
    "is not asked, as the project itself answers",
  ],
  ["its own step", "a called script's step"],
))
  it.effect.prop(
    `R9 property: a role that only a step's operation needs, and nobody chose, where the start file's process ${which}, for ${step}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const called = step === "a called script's step";
        const inner = "from . use pull\ninputs go p.go\npull as p";
        const outer = calls.source + "\ninputs go i.go";
        const bound: string[] = [];
        const f = yield* lab(
          draw,
          called ? { source: outer, called: { inner } } : { source: inner },
          { switches: true, supplies: which.startsWith("is not asked"), bound },
        );
        const { changes } =
          which === "has no line"
            ? {}
            : yield* summon(f, "first", {
                changes: [
                  which === "does not serve it" || which.startsWith("is not asked")
                    ? "other"
                    : "listener",
                ],
              });
        if (which === "does not run") yield* f.stop(changes!.to.name);
        const p = yield* f.prompt({});
        const line = p.line("named as job");
        if (which === "does not serve it" || which === "does not run" || which === "has no line") {
          const why = {
            "does not serve it": words.unserved("changes", called ? "i > p" : "p"),
            "does not run": words.down("changes"),
            "has no line": words.missing("changes"),
          }[which];
          expect(yield* nothing(f, line)).toMatchObject(fault(why));
          return;
        }
        status(yield* line, "accepted");
        const to = { role: "changes", to: changes?.to, project: true };
        expect((yield* f.accepted(1)).bindings).toEqual(which === "serves it" ? [to] : []);
        const { job } = yield* launchOf(f, 1);
        yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
        expect(yield* f.asked(job)).toBe("goes on");
        // Both calls were answered: by the process the step was lent, or else by the project itself, and by no other.
        yield* p.line("@job go");
        yield* Effect.repeat(
          Effect.andThen(
            Effect.yieldNow,
            Effect.sync(() => bound.length),
          ),
          { until: (n) => n >= 2 },
        );
        const heard = which === "serves it" ? changes!.to.id : "project";
        expect(new Set(bound)).toEqual(new Set([heard]));
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: ask only whether the project has the service, and not its parts; ask the start file's process when the project's own service has
// such a part (main); send a name that no process can have to a laptop that would end its connection over it.
for (const which of [
  "serves it",
  "does not serve it",
  "does not run",
  "has no line",
  "cannot be, by its name",
] as const)
  it.effect.prop(
    `R15 property: a role that only a step's operation needs is the project's own to answer, and a service of its own with a part nobody here knows is refused in the start file's words, the same on a laptop, where the start file's process ${which}`,
    { ...draws, called: one(true, false) },
    ({ called, ...draw }) =>
      Effect.gen(function* () {
        const inner = "from . use pull\npull as p";
        const role = which.startsWith("cannot") ? "Odd" : "changes";
        const contract = { ...watch, role: role as typeof watch.role };
        const own = { contract, call: Effect.succeed<number> };
        const f = yield* lab(draw, called ? { ...calls, called: { inner } } : { source: inner }, {
          switches: true,
          asks: role,
          // Without the part, the project answers the step itself and nobody is asked.
          services: Context.make(Watch, { ...own, ...(draw.order && { more: { ...own } }) }),
        });
        const { changes } =
          which === "has no line" || role === "Odd"
            ? {}
            : yield* summon(f, "first", {
                changes: [which === "does not serve it" ? "other" : "listener"],
              });
        if (which === "does not run") yield* f.stop(changes!.to.name);
        const p = yield* f.prompt({});
        const line = p.line("named as job");
        if (!draw.order) {
          status(yield* line, "accepted");
          expect((yield* f.accepted(1)).bindings).toEqual([]);
          return;
        }
        const says = words.parted(role);
        expect(yield* nothing(f, line)).toMatchObject(fault(says));
        const { typed, older } = yield* onLaptop(f);
        expect(typed).toMatchObject(fault(says));
        const plain = { _tag: "launchRefused", reason: "invalid" };
        expect(yield* older({ reasons: true, waits: true, names: true })).toEqual(plain);
        // One that knows this reason still reads no name but a process's.
        expect(yield* older({ reasons: true, waits: true, names: true, services: true })).toEqual(
          role === "Odd"
            ? plain
            : { _tag: "launchRefused", lacking: { name: role, why: "unfit", says } },
        );
        expect(yield* older({ reasons: true, waits: true })).toEqual(plain);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: refuse another version than the one first installed; drop the process or the reason on the way; send a new reason to a laptop that does not
// know it; look the role up on the laptop.
for (const which of [
  "serving",
  "misfit",
  "of a newer version that fits",
  "down",
  "hidden",
  "denied",
  "that cannot be, by its name",
] as const)
  it.effect.prop(
    `R10 property: a laptop reads the project's own words and gets the same process, and an older laptop gets the plain refusal it knows, for a process ${which}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(
          draw,
          {
            source: which.startsWith("that") ? direct.replaceAll("@own", "@Own") : direct,
          },
          { switches: true },
        );
        const room =
          which === "hidden" || which === "denied"
            ? yield* vaultWith(f, draw.id, which === "denied" ? "read" : "neither read nor use")
            : "public";
        const kind = { misfit: "other", "of a newer version that fits": "newer" } as const;
        const { own } = yield* summon(f, "first", {
          own: [kind[which as "misfit"] ?? "listener", room],
        });
        if (which === "down") yield* f.stop(own!.to.name);
        const { typed, older: exchange } = yield* onLaptop(f);
        const older = yield* exchange({ reasons: true, waits: true });
        if (which === "serving" || which === "of a newer version that fits") {
          const call = {
            message: { start: { bindings: [{ role: "own", to: own!.to, project: true }] } },
          };
          expect(typed).toMatchObject({ _tag: "dispatch", request: { routed: { call } } });
          expect(older).toMatchObject({ _tag: "prepared", call });
          return;
        }
        const plain = "The project could not accept this line.";
        const why = {
          misfit: words.unserved("own"),
          down: words.down("own"),
          hidden: plain,
          denied: plain,
          "that cannot be, by its name": unnamed("Own"),
        }[which as "misfit"];
        expect(typed).toMatchObject({
          _tag: "refused",
          fault: { explanation: why },
        });
        expect(older).toEqual({
          _tag: "launchRefused",
          reason: which === "denied" ? "denied" : "invalid",
        });
        // One that knows unknown names, and none of our newer reasons, hears what it heard before them.
        expect(yield* exchange({ reasons: true, waits: true, names: true })).toEqual(
          which.startsWith("that")
            ? { _tag: "launchRefused", lacking: { name: "Own", why: "unknown-actor" } }
            : older,
        );
        // One that knows every reason but the newest hears of such a role what it heard before, and nothing it could not read.
        if (which.startsWith("that"))
          expect(
            yield* exchange({
              reasons: true,
              waits: true,
              names: true,
              services: true,
            }),
          ).toEqual({ _tag: "launchRefused", lacking: { name: "Own", why: "unknown-actor" } });
        // The connection still answers.
        expect(yield* exchange({ reasons: true, waits: true })).toEqual(older);
        expect(yield* read(f.ledger, "os/prepared")).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: name a start line in both cases (main); say in both that this project does not supply it; compare the operation's name alone; drop
// the reason on the way; send it to a laptop that does not know it; give a `with` that does not parse.
for (const which of [
  "that an installed program serves",
  "that none serves",
  "that an installed program serves, for a name no process can have",
  "that none serves, for a name no process can have",
  "that an installed program serves, for a name nobody can type",
  "that no step needs, only the script",
] as const)
  it.effect.prop(
    `R16 property: a role nobody supplies is refused with the start line or the binding only if that can help, else with what the script needs, the same on the project and on a laptop, and an older laptop gets the plain refusal it knows, for a role ${which}`,
    { ...draws, own: one(true, false), called: one(true, false) },
    ({ own, called, ...draw }) =>
      Effect.gen(function* () {
        const served = which.startsWith("that an");
        const untyped = which.endsWith("type");
        const lone = which.startsWith("that no step");
        // Only a script's own name for the role can be one that no process can have.
        const odd = which.endsWith("have");
        const role = untyped ? "own watch" : odd ? "Own" : own || lone ? "own" : "changes";
        const source = lone
          ? holds
          : role === "changes" || untyped
            ? "from . use pull\npull as p"
            : direct.replaceAll("@own", "@" + role);
        const f = yield* lab(draw, called ? { ...calls, called: { inner: source } } : { source }, {
          switches: true,
          supplies: lone,
          served,
          ...(untyped && { asks: role }),
        });
        const helps = (served && !untyped) || lone;
        const why = !helps
          ? words.nobody("named", role)
          : odd
            ? unnamed(role)
            : words.missing(role);
        const p = yield* f.prompt({});
        expect(yield* nothing(f, p.line("named as job"))).toMatchObject(fault(why));
        const { typed, older } = yield* onLaptop(f);
        expect(typed).toMatchObject(fault(why));
        // One that knows no reason at all, and one that knows every reason but the newest.
        expect(yield* older({ waits: true })).toEqual({ _tag: "launchRefused", reason: "invalid" });
        const before = yield* older({ reasons: true, waits: true, names: true, services: true });
        expect(before).toEqual(
          helps
            ? {
                _tag: "launchRefused",
                lacking: { name: role, why: odd ? "unknown-actor" : "no-line" },
              }
            : { _tag: "launchRefused", reason: "invalid" },
        );
        expect(yield* older({ waits: true })).toEqual({ _tag: "launchRefused", reason: "invalid" });
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: answer in the code of a role that only a step needs; leave out what to add; send a laptop the plain refusal.
for (const use of scripts)
  it.effect.prop(
    `R17 property: a role that a line needs and nobody supplies is refused as a binding that is not there, says what to add, saves nothing, and a laptop hears the same words, for ${use}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const inner = direct + "\n@own: told -> @p.go {}";
        const f = yield* lab(
          draw,
          use === scripts[1] ? { ...calls, called: { inner } } : { source: inner },
          { switches: true },
        );
        const p = yield* f.prompt({});
        const says = words.missing("own");
        expect(yield* nothing(f, p.line("named as job"))).toMatchObject({
          _tag: "refused",
          fault: { code: "binding", explanation: says },
        });
        const { typed, older } = yield* onLaptop(f);
        expect(typed).toMatchObject(fault(says));
        expect(yield* older({ reasons: true, waits: true })).toEqual({
          _tag: "launchRefused",
          lacking: { name: "own", why: "no-line" },
        });
        yield* summon(f, "first", { own: [] });
        status(yield* p.line("named as job"), "accepted");
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: do not look for a waiting start; let a start that was refused hold its name; let one that was set aside hold it.
for (const form of ["a binding", "an input", "a connection"] as const)
  it.effect.prop(
    `R13 property: a name in ${form} is the room's from the moment its start is accepted, and no longer once that start was refused`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        // `named` is a script that the room refuses, as it cannot connect two processes that are lent.
        const source = `${holds.replace("\n", "\nuse @second\n")}\n@own: told -> @second.go {}`;
        const f = yield* lab(draw, { source }, { role: "own", switches: true });
        const room = yield* vaultWith(f, draw.id, "both");
        const prompt = (actors: Parameters<typeof f.options>[0], host = f.p) =>
          f.run(host.fabsh(f.options(actors)).prompt("/public/" + room));
        const names = ["x", "set-aside", "invalid"];
        const files = yield* summon(f, "first", {
          own: [],
          second: [],
          ...Object.fromEntries(names.map((name) => [name, []])),
        });
        const p = yield* prompt({});
        let n = 0;
        const of = (name: string) =>
          p.line(
            {
              "a binding": `task with { own: @${name} } as job${n++}`,
              "an input": `@${name} go`,
              "a connection": `@first: ended -> @${name}.go`,
            }[form],
          );
        /** What this form answers for the start file's process: a connection joins the room's own steps alone. */
        const file = (reply: Reply) =>
          form === "a connection"
            ? expect(reply).toMatchObject(refused("unsupported"))
            : status(reply, "accepted");
        const wrong = "named with { own: @own, second: @own } as invalid";
        status(yield* p.line("push as first"), "accepted");
        yield* f.job(1);
        const ghost = said(yield* of("ghost"));
        expect(ghost.code).toBe("unknown-actor");

        f.held.starts = yield* Deferred.make<void>();
        status(yield* p.line("push as slow"), "accepted");
        status(yield* p.line("push as x"), "accepted");
        expect(said(yield* nothing(f, of("x")), "x")).toEqual(ghost);
        const older = yield* prompt({ own: files["own"]! }, f.unchecked);
        status(yield* older.line(wrong), "accepted");
        expect(said(yield* nothing(f, of("invalid")), "invalid")).toEqual(ghost);
        yield* Deferred.succeed(f.held.starts, undefined);
        const step = yield* f.job(3);
        const reply = yield* of("x");
        // The step cannot serve the script, which the start file's process could.
        if (form === "a binding") expect(reply).toMatchObject(refused("binding"));
        else status(reply, "accepted");
        const invalid = (yield* decisions(f.ledger, 4))[3];
        expect(invalid).toMatchObject({ result: { _tag: "refused" } });
        file(yield* of("invalid"));

        // A line whose sender lost the room before its turn is set aside, so it is over too.
        f.held.starts = yield* Deferred.make<void>();
        status(yield* p.line("push as second"), "accepted");
        const aside = yield* p.line("push as set-aside");
        if (aside._tag !== "accepted") return yield* Effect.die(aside);
        expect(said(yield* nothing(f, of("set-aside")), "set-aside")).toEqual(ghost);
        yield* f.use(room, "Delete");
        yield* Deferred.succeed(f.held.starts, undefined);
        yield* f.appended("os/refusals", (row) => JSON.stringify(row.body).includes(aside.entry));
        yield* f.use(room);
        file(yield* of("set-aside"));

        const rows = [...(yield* f.sends), ...(yield* read(f.ledger, aside.stream))];
        const heard = JSON.stringify(rows.map(({ body }) => body));
        if (form !== "a binding") expect(heard).toContain(step.id);
        for (const name of ["invalid", "set-aside"])
          expect(heard.includes(files[name]!.to.id)).toBe(form !== "a connection");
        expect(heard).not.toContain(files["x"]!.to.id);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: look for a waiting start only, and not for the step it became.
it.effect.prop(
  "R13 property: a step that starts while a line is read never gives its name to the start file",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      yield* summon(f, "first", { own: [], x: [] });
      const p = yield* f.prompt({});
      const starts = yield* Deferred.make<void>();
      f.held.starts = starts;
      status(yield* p.line("push as x"), "accepted");
      f.held.looked = Effect.andThen(Deferred.succeed(starts, undefined), Effect.orDie(f.job(1)));
      expect(yield* p.line("task with { own: @x } as job")).toMatchObject(refused("unknown-actor"));
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read a room whose flow cannot run now as one that never started a step.
for (const form of ["a binding", "an input"] as const)
  it.effect.prop(
    `R13 property: a name in ${form} stays the room's while the room cannot run, as a program of a waiting line is not here`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, { source: holds }, { role: "own", switches: true });
        const { x } = yield* summon(f, "first", { own: [], x: [] });
        const first = yield* f.prompt({});
        status(yield* first.line("push as x"), "accepted");
        yield* f.job(1);
        f.held.starts = yield* Deferred.make<void>();
        status(yield* first.line("named as waits"), "accepted");
        yield* f.reopen("named");
        const p = yield* f.prompt({});
        const of = form === "a binding" ? "task with { own: @x } as job" : "@x go";
        expect(yield* nothing(f, p.line(of))).toMatchObject(refused("unknown-actor"));
        expect(yield* read(f.ledger, InboxLedger.streamOf(x!.to.name))).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: ask the start file before the room's own past.
it.effect.prop(
  "R13 property: a connection from a step that ended says so, whether or not the start file has its name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { switches: true });
      yield* summon(f, "first", { x: [] });
      const p = yield* f.prompt({});
      const answers: object[] = [];
      for (const [i, name] of ["x", "y"].entries()) {
        status(yield* p.line("push as " + name), "accepted");
        yield* f.end((yield* f.job(i + 1)).name);
        const { explanation, code } = said(
          yield* nothing(f, p.line(`@${name}: ended -> @${name}.go`)),
        );
        answers.push({ code, explanation: explanation.replaceAll("@" + name, "@NAME") });
      }
      expect(answers[0]).toEqual(answers[1]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: make a process name of whatever is typed; answer in the words that name nobody.
for (const name of ["Own", "_own", "OWN_1"] as const)
  it.effect.prop(
    `R14 property: a name that no process can have (${name}) is refused like any other unknown name, one that a room's step has is that step, and a role with one can be supplied by a binding`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(
          draw,
          { source: (draw.order ? holds : direct).replaceAll("@own", "@" + name) },
          { role: "own", switches: true },
        );
        yield* summon(f, "first", { own: [], x: [] });
        const p = yield* f.prompt({});
        expect(yield* nothing(f, p.line("named as job"))).toMatchObject({
          _tag: "refused",
          fault: { code: "unknown-actor", explanation: unnamed(name) },
        });
        status(yield* p.line(`named with { ${name}: @x } as job`), "accepted");
        status(yield* p.line("push as step"), "accepted");
        yield* f.job(2);
        for (const line of [
          (of: string) => `task with { own: @${of} } as job`,
          (of: string) => `@${of} go`,
          (of: string) => `@step: ended -> @${of}.go`,
        ]) {
          const typed = said(yield* nothing(f, p.line(line(name))), name);
          expect(typed).toMatchObject({ code: "unknown-actor" });
          expect(typed).toEqual(said(yield* p.line(line("ghost"))));
        }
        status(yield* p.line("push as " + name), "accepted");
        yield* f.job(3);
        status(yield* p.line(`@${name} go`), "accepted");
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: look only in the room (main); send to a process whose room the sender may not use.
for (const form of ["an input", "a connection"] as const)
  it.effect.prop(
    `R12 property: ${form === "an input" ? "an input reaches the start file's process" : "a connection to the start file's process hears that it joins the room's steps alone"}, and one in a room the sender may neither read nor use is no such name`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, undefined, { switches: true });
        const room = yield* vaultWith(f, draw.id, "neither read nor use");
        const { own } = yield* summon(f, "first", { own: [], closed: ["listener", room] });
        const p = yield* f.prompt({});
        status(yield* p.line("push as step"), "accepted");
        yield* f.job(1);
        const of = (name: string) =>
          p.line(form === "an input" ? `@${name} go` : `@${name}: told -> @step.go`);
        const ghost = yield* of("ghost");
        expect(ghost).toMatchObject(refused("unknown-actor"));
        expect(said(yield* of("closed"), "closed")).toEqual(said(ghost));
        if (form === "a connection") {
          expect(yield* nothing(f, of("own"))).toMatchObject(refused("unsupported"));
          return;
        }
        status(yield* of("own"), "accepted");
        const last = (yield* read(f.ledger, InboxLedger.streamOf(own!.to.name))).at(-1)!;
        expect(mailOf(last).message).toMatchObject({ _tag: "go", data: {} });
      }).pipe(Effect.scoped),
    depth,
  );
