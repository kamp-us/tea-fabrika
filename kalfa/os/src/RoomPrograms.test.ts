// A program typed by its name in a project room: what the room asks before it starts one that needs a service of the project. One project in
// memory, with its real rooms, guard and start file.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { native, root, version } from "./Pack.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { lab, nameOf, statuses } from "./ProjectStart.test-support.ts";
import { pinOf, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import type { Picked } from "./RoutingLedger.ts";
import { id } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { words } from "./Waiting.test-support.ts";

/** What a project has for a need of a program. */
const states = ["supplied", "missing", "another version", "a part nobody knows"] as const;
type State = (typeof states)[number];
interface Asked {
  readonly has: State;
  /** The program calls the service with its first message, and not as it starts. */
  readonly later: boolean;
}
interface Services {
  readonly Services: unique symbol;
}
const contractOf = (role: string) => ({
  role,
  operation: "ask",
  path: [],
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
});
type Provided = Program.Provider<ReturnType<typeof contractOf>>;
/** The same need of a program, with its own service for each state and place in the list. */
const needOf = ({ has }: Pick<Asked, "has">, at: number) => {
  // The start file looks for a process named after the role, so a role is a name here.
  const role = `${has.replaceAll(" ", "-")}-${at}`;
  return {
    service: Context.Service<Services, Provided>("test/rooms/" + role),
    contract: contractOf(role),
  };
};
/** Programs with these needs, what the project has for them, and which of its services each process called. */
const made = (programs: Readonly<Record<string, readonly Asked[]>>) => {
  const calls: { readonly by: unknown; readonly role: string }[] = [];
  let services = Context.empty() as Context.Context<never>;
  const files = Object.entries(programs).map(([name, asked], index) => {
    const needs = asked.map((one, at) => {
      const { service, contract } = needOf(one, at);
      const call = (n: number) =>
        Effect.map(ProcessLedger.Recipient, (by) => {
          calls.push({ by, role: contract.role });
          return n;
        });
      const provider = {
        supplied: { contract, call },
        missing: undefined,
        "another version": { contract: { ...contract, version: "2" }, call },
        "a part nobody knows": { contract, call, more: { contract, call } },
      }[one.has];
      if (provider) services = Context.add(services, service, provider);
      return { service, contract, later: one.later };
    });
    const use = (later: boolean) =>
      Effect.forEach(
        needs.filter((need) => need.later === later),
        ({ service }) => Effect.flatMap(service, ({ call }) => call(1)),
        { discard: true },
      );
    const declaration = Program.make(name, {
      args: {},
      inputs: { work: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
      outputs: {},
      events: {},
      startup: { actions: [] },
      needs: needs.map(({ service, contract }) => ({ service, contract })),
    });
    const implementation = Program.implement(declaration, {
      init: () => use(false),
      inputs: { work: () => use(true) },
    });
    return native(name, { declaration, implementation }, version(index + 1));
  });
  return { files, services, calls, names: Object.keys(programs) };
};
const project = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  programs: Readonly<Record<string, readonly Asked[]>>,
) {
  const m = made(programs);
  const f = yield* lab(draw, { names: m.names, pack: m.files, installer: m.services });
  return { ...m, f };
});
/** A refusal without the place of the words in the line. */
const answer = (reply: object) => ("fault" in reply ? reply.fault : reply);

// Plant: look the name up first.
it.effect.prop(
  "N3 property: a person who may not start a job in the room gets one answer for a good name, a name that is not there and one whose service is missing, at the project and over the wire, and nothing is saved",
  draws,
  Effect.fnUntraced(function* (draw) {
    // Names of one length, so that the answers can be the same to the letter.
    const names = ["good", "gone", "lack"];
    const { f } = yield* project(draw, { good: [], lack: [{ has: "missing", later: false }] });
    const closed = "closed" + draw.id;
    yield* f.add("public", closed, closed, "own");
    yield* f.setup(closed);
    yield* f.grant(closed, "reader", f.them);
    const ledger = yield* f.cut(f.members);
    const p = yield* f.open([f.guest], ledger);
    const lines = names.map((name) => `${name} as job`);
    const imports = names.map((name) => `from ${root} use ${name}`);
    const saved = Effect.map(f.history(ledger), (rows) => rows.length);
    const before = yield* saved;
    // The packs' own room lets a member use what it has, and start nothing in it.
    for (const at of ["/public/" + closed, root]) {
      const prompt = yield* p.typist(at);
      for (const line of imports) yield* prompt(line);
      const said = yield* Effect.forEach(lines, (line) => Effect.map(prompt(line), answer));
      expect(said[0], at).toMatchObject({ code: "denied" });
      for (const other of said) expect(other, at).toEqual(said[0]);
    }
    expect(yield* saved).toBe(before);

    const path = "/public/" + closed;
    const host = yield* projectHost(
      ledger,
      { project: f.project, place: f.computer },
      f.root,
      p.rooms.programs,
      { rooms: p.rooms, options: { packs: f.packs } },
    );
    const a = yield* laptop(f.member);
    const prepared = yield* a.home.prepare(f.project, f.member, f.other);
    const binding = yield* host.register(prepared);
    const live = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
    const pin = yield* pinOf(host, binding, path);
    const joined = yield* saved;
    const launch = (name: string, source = `${name} as job`) => ({
      id: delivery(`${name}-${source.length}`),
      entry: "prompt" as const,
      source,
      choices: [{ room: root, name, origin: { start: 0, end: name.length } }],
    });
    // Each kind of laptop: before there were reasons, with reasons, with launches that wait, and one of today.
    const reasons = { reasons: true } as const;
    const waits = { ...reasons, waits: true } as const;
    for (const knows of [{}, reasons, waits, { ...waits, names: true, hosts: true } as const]) {
      const said = yield* Effect.forEach(names, (name) =>
        live.exchange({ _tag: "prepare", pin, prompt: id(), path, line: launch(name), ...knows }),
      );
      expect(said[0]).toEqual(
        "waits" in knows
          ? { _tag: "launchRefused", reason: "denied" }
          : { _tag: "failed", reason: "invalid" },
      );
      for (const other of said) expect(other).toEqual(said[0]);
    }
    // The same three, typed with no connection by a prompt that imported them while the project had them all.
    let down = false;
    const link: typeof live = {
      ...live,
      exchange: (op) =>
        Effect.suspend(() => {
          if (down) return Effect.fail(failed("temporary")());
          if (op._tag !== "prepare" || !op.line.source.startsWith("from "))
            return live.exchange(op);
          const { name } = op.line.choices[0]!;
          const selection: Picked = {
            registration: `${root}/${name}`,
            room: "sample",
            version: version(1),
          };
          return Effect.succeed({ _tag: "local" as const, selections: [selection] });
        }),
    };
    const calls = routing({
      ledger: a.ledger,
      computer: { project: f.project, place },
      root: prepared.issuer,
      binding,
      programs: [],
      senders: [binding.sender],
    });
    const remote = calls.remote(link);
    const typed = id();
    for (const name of names)
      yield* remote.prepare(typed, path, launch(name, `from ${root} use ${name}`), pin);
    down = true;
    for (const name of names)
      expect(yield* remote.prepare(typed, path, launch(name), pin)).toMatchObject({
        _tag: "pending",
      });
    down = false;
    yield* calls.sync(link);
    const { unsent } = yield* remote.inspect({ read: pin });
    expect(unsent!.map(({ detail }) => detail)).toEqual(
      names.map((_, at) => words.denied("r" + (at + 1))),
    );
    expect(yield* saved).toBe(joined);
  }, Effect.scoped),
  depth,
);

const needs = Arbitrary.schema(
  Schema.Array(Schema.Struct({ has: Schema.Literals(states), later: Schema.Boolean })).check(
    Schema.isMaxLength(2),
  ),
);
// Plants: leave the check out of the prompt; answer from what the program would be given, or only from the services and not their parts.
it.effect.prop(
  "N1 property: a room starts exactly the programs that the start file starts, and says which service the project lacks for the others, saves nothing for them and takes the next line",
  { ...draws, drawn: needs },
  Effect.fnUntraced(function* ({ drawn, ...draw }) {
    // Each state by itself, and the drawn needs beside them.
    const programs: Record<string, readonly Asked[]> = { none: [], drawn };
    for (const [at, has] of states.entries())
      programs["one" + "abcd"[at]!] = [{ has, later: draw.order }];
    const { f, names, calls } = yield* project(draw, programs);
    const p = yield* f.open([f.host]);
    const reports = statuses(
      yield* p.deploy({
        request: EntryId.make("all"),
        deploy: "all",
        source: [
          `from ${root} use ${names.join(", ")}`,
          ...names.map((name) => `summon ${name} as ${name}`),
        ].join("\n"),
      }),
    );
    const type = yield* p.typist("/public");
    for (const name of names) yield* type(`from ${root} use ${name}`);
    /** Every row there is, once the jobs before have written their last. */
    const rows = Effect.gen(function* () {
      for (let last = -1, same = 0; ;) {
        const { length } = yield* f.history(f.ledger);
        same = length === last ? same + 1 : 0;
        if (same === 5) return length;
        last = length;
        yield* TestClock.adjust(1);
        yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
      }
    });
    /** Each supplied service of a job is called once it is asked for, so the job has them all. */
    const works = Effect.fnUntraced(function* (to: Parameters<typeof p.work>[0], name: string) {
      yield* p.work(to, 1, "work-" + to.id);
      const roles = programs[name]!.map((need, at) => needOf(need, at).contract.role).toSorted();
      const called = () =>
        calls
          .filter(({ by }) => by === to.id)
          .map(({ role }) => role)
          .toSorted();
      yield* Effect.repeat(TestClock.adjust(1), { until: () => called().length >= roles.length });
      expect(called(), name).toEqual(roles);
    });
    const roleOf = (name: string, at: number) =>
      JSON.stringify(needOf(programs[name]![at]!, at).contract.role);
    for (const [index, name] of names.entries()) {
      const at = programs[name]!.findIndex(({ has }) => has !== "supplied");
      const before = yield* rows;
      const report = reports.get(nameOf(name))!;
      expect(report, name).toMatchObject(
        at < 0
          ? { status: "started" }
          : { status: "refused", reason: expect.stringContaining(roleOf(name, at)) },
      );
      if (at < 0) {
        yield* works({ ...report.actual!, name: nameOf(name) }, name);
        yield* works(yield* p.job(name, "job" + index), name);
        continue;
      }
      const reply = yield* type(`${name} as job${index}`);
      expect(reply, name).toMatchObject({
        _tag: "refused",
        fault: { explanation: expect.stringContaining(roleOf(name, at)) },
      });
      expect(yield* rows, name).toBe(before);
      yield* works(yield* p.job("none", "next" + index), "none");
    }
  }, Effect.scoped),
  depth,
);

// Plant: make the services known at the end of `recover`, after the saved lines ran again.
it.effect.prop(
  "N9 property: a start that the project took and then stopped before its room decided is started when the project opens again, at every write in between",
  { ...draws, later: Arbitrary.schema(Schema.Boolean) },
  Effect.fnUntraced(function* ({ later, ...draw }) {
    const { f } = yield* project(draw, { sure: [{ has: "supplied", later }] });
    let entry = "";
    /** What became of the line, in a project that is open. */
    const outcome = Effect.fnUntraced(function* (
      { p }: Effect.Success<ReturnType<typeof f.open>>,
      ledger: typeof f.ledger,
    ) {
      const { sendDoor } = yield* f.bind([f.host], ledger);
      const door = Effect.provideService(SendDoor, sendDoor);
      const sent = (yield* p.find().pipe(door)).find(
        ({ decision }) => decision._tag === "accepted" && decision.entry === entry,
      )!;
      const step = yield* Effect.repeat(p.step(sent.send).pipe(door), {
        until: (value) => !!value,
      });
      return step!.result;
    });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open([f.host]);
        const type = yield* p.typist("/public");
        yield* type(`from ${root} use sure`);
        const reply = yield* type("sure as job");
        if (reply._tag !== "accepted") return expect.fail(JSON.stringify(reply));
        ({ entry } = reply);
        expect(yield* outcome(p, f.ledger)).toMatchObject({ _tag: "started" });
      }),
    );
    const rows = yield* f.history(f.ledger);
    const taken = rows.findIndex(({ type, id }) => type === "addressed" && id === entry);
    const decided = rows.findIndex(({ stream }) => stream === "os/steps");
    // The line's message and its receipt are saved in one write, so there is no cut right after the message.
    const cuts = rows.slice(taken + 1, decided);
    expect(cuts[0]).toMatchObject({ stream: "os/sends" });
    expect(cuts.map(({ type }) => type)).toEqual(expect.arrayContaining(["taken", "starting"]));
    for (const { position, stream, type } of cuts)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const at = `cut after ${type} in ${stream}`;
          const ledger = yield* f.cut(f.ledger, position);
          const result = yield* outcome(yield* f.open([f.host], ledger), ledger);
          expect(result, at).toMatchObject({ _tag: "started" });
          const starts = (yield* f.history(ledger)).filter(
            (row) => row.type === "starting" && row.stream.startsWith("processes/steps/"),
          );
          expect(starts, at).toHaveLength(1);
        }),
      );
  }, Effect.scoped),
  depth,
);
