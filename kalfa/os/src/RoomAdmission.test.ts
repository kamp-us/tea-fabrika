import { expect, it } from "@effect/vitest";
import { read as parse } from "@kalfa/fabsh";
import { Ledger } from "@kalfa/ledger";
import { InboxLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Schema } from "effect";

import { connect } from "./Connection.ts";
import { Request } from "./Fabsh.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { root, version } from "./Pack.test-support.ts";
import { Input } from "./programs/Flow.ts";
import { laptop } from "./Project.test-support.ts";
import { lab, line, watch, Watch } from "./PromptBinding.test-support.ts";
import { decisions, setupOwner } from "./RoomFlow.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { pinOf, wire } from "./Routing.test-support.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { id, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Start = typeof Input.cases.start.Type;
type Choice = Record<string, Schema.Json> & { readonly interpreter: { readonly version: string } };
interface Drawn {
  readonly n: number;
  readonly text: string;
}
const program = (start: Start, change: Partial<Start["start"]["program"]>): Start => ({
  ...start,
  start: { ...start.start, program: { ...start.start.program, ...change } },
});
const selected = (start: Start, change: (choice: Choice) => object): Start => ({
  ...start,
  selections: start.selections.map((s) =>
    s["choice"] === undefined ? s : { ...s, ...change(s["choice"] as Choice) },
  ),
});
const elsewhere = (start: Start, registration: string) =>
  program(start, { source: { ...start.start.program.source, registration } });

/** Starts that the project cannot make, each different from a good one in one thing it names. */
const faults: Readonly<Record<string, (start: Start, drawn: Drawn) => Start>> = {
  "a program that is not here": (start, { text }) => elsewhere(start, "/bin/no-" + text),
  "a program that is not here, chosen too": (start, { text }) => ({
    ...elsewhere(start, "/bin/no-" + text),
    selections: start.selections.map((s) => ({ ...s, registration: "/bin/no-" + text })),
  }),
  "a version that is not here": (start, { n }) => program(start, { version: version(900 + n) }),
  "a name that cannot be saved": (start, { text }) => ({ ...start, alias: text + "\ud800" }),
  "another name": (start, { text }) => program(start, { name: "no-" + text }),
  "no choice for its program": (start) => ({ ...start, selections: [] }),
  "a choice without its script": (start) => ({
    ...start,
    selections: start.selections.map((s) =>
      Object.fromEntries(Object.entries(s).filter(([key]) => key !== "choice")),
    ),
  }),
  "a choice of another interpreter": (start, { n }) =>
    selected(start, (choice) => ({
      choice: { ...choice, interpreter: { ...choice.interpreter, version: version(900 + n) } },
    })),
  "a choice that does not read": (start, { text }) =>
    selected(start, () => ({ choice: { ["no-" + text]: 1 } })),
  "a choice with more in it": (start, { text }) =>
    selected(start, (choice) => ({ choice: { ...choice, ["no-" + text]: 1 } })),
  "another choice that does not read": (start, { text }) => ({
    ...start,
    selections: [...start.selections, { ["no-" + text]: 1 }],
  }),
};
const drawn = {
  ...draws,
  n: Arbitrary.schema(Schema.Literals([0, 1, 2, 3])),
  text: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/u))),
};

type Lab = Effect.Success<ReturnType<typeof lab>>;
/** Type a line in the room, and send it with this start in place of its own. */
const sender = Effect.fnUntraced(function* (f: Lab) {
  const chosen = yield* f.serve("svc");
  let count = 0;
  return Effect.fnUntraced(function* (
    edit: (start: Start) => Start = (start) => start,
    by: Lab["p"] = f.p,
    typed = line(f.role, "chosen").replace(/ as .*$/u, ""),
    /** Who prepares the line, when it is another host than the one that takes it. */
    prompt = by,
    /** The names in the line that an import gave. */
    choices: Parameters<Effect.Success<ReturnType<Lab["host"]>>["prepare"]>[0]["choices"] = [],
  ) {
    count++;
    const source = typed + " as job" + count;
    const host = yield* f.host({ chosen }, prompt);
    const local = delivery("line" + count);
    const node = parse(source, "prompt").nodes[0]!;
    const work = yield* host.prepare({ id: local, source, entry: "prompt", choices }, node);
    if (work._tag !== "dispatch") return expect.fail(JSON.stringify(work));
    const request = Schema.decodeUnknownSync(Request)(work.request);
    const message = edit(Schema.decodeUnknownSync(Input.cases.start)(request.message));
    const taken = prompt === by ? host : yield* f.host({ chosen }, by);
    const admit = taken.admit(local, { ...request, message });
    if (by !== f.down) return yield* admit;
    // The room is down when the line comes, and up when its sender asks again.
    f.held.room = true;
    expect(yield* admit).toEqual({ _tag: "pending" });
    f.held.room = false;
    return yield* admit;
  });
});
/** What the room holds: its mail and its answers. */
const held = Effect.fnUntraced(function* (f: Lab) {
  const [first] = yield* f.run(f.p.find());
  const mail = yield* read(f.ledger, InboxLedger.streamOf(first!.to.name));
  return [mail.length, (yield* read(f.ledger, "os/steps")).length];
});
const results = (f: Lab, n: number) =>
  Effect.map(decisions(f.ledger, n), (rows) =>
    rows.map((row) => (row as { result: { _tag: string; reason?: string } }).result),
  );

// Plants: leave out the check, the look at the name or the choices of other programs, or take the first choice.
it.effect.prop(
  "AD1 property: a start that the project cannot make is refused with nothing saved in the room, and the lines around it run, also after another open",
  drawn,
  ({ n, text, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const send = yield* sender(f);
      expect(yield* send()).toMatchObject({ _tag: "accepted" });
      expect(yield* results(f, 1)).toMatchObject([{ _tag: "started" }]);
      for (const [name, fault] of Object.entries(faults)) {
        const before = yield* held(f);
        expect(yield* send((start) => fault(start, { n, text })), name).toMatchObject({
          _tag: "refused",
          fault: { code: "invalid" },
        });
        expect(yield* held(f), name).toEqual(before);
      }
      // A line may choose more programs than the one it starts.
      const more = { registration: "/bin/" + text, room: "bin" };
      expect(
        yield* send((start) => ({ ...start, selections: [more, ...start.selections] })),
      ).toMatchObject({ _tag: "accepted" });
      expect(yield* results(f, 2)).toMatchObject([{ _tag: "started" }, { _tag: "started" }]);
      yield* f.reopen();
      expect(yield* send()).toMatchObject({ _tag: "accepted" });
      expect((yield* results(f, 3)).at(-1)).toMatchObject({ _tag: "started" });
    }).pipe(Effect.scoped),
  depth,
);

// Plants: ask nothing of a line that waited; leave out the look for a script's own steps.
it.effect.prop(
  "AD4 property: a line that waited for its room is asked the same when it comes in, and a script whose step is not here cannot start",
  { ...drawn, name: Arbitrary.schema(Schema.Literals(Object.keys(faults))) },
  ({ n, text, name, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const send = yield* sender(f);
      expect(yield* send(undefined, f.lacking)).toMatchObject({
        _tag: "refused",
        fault: { code: "invalid" },
      });
      const fault = (start: Start) => faults[name]!(start, { n, text });
      expect(yield* send(fault, f.down), name).toMatchObject({
        _tag: "refused",
        fault: { code: "invalid" },
      });
      expect(yield* send(undefined, f.down)).toMatchObject({ _tag: "accepted" });
      expect(yield* results(f, 1)).toMatchObject([{ _tag: "started" }]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave out the answer that the room gives such a line.
it.effect.prop(
  "AD2 property: a start that was saved before and cannot be made is a refused start, and the room goes on to its next line, also after another open",
  { ...drawn, name: Arbitrary.schema(Schema.Literals(Object.keys(faults))) },
  ({ n, text, name, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const send = yield* sender(f);
      const fault = faults[name]!;
      expect(yield* send((start) => fault(start, { n, text }), f.unchecked)).toMatchObject({
        _tag: "accepted",
      });
      expect(yield* results(f, 1)).toEqual([{ _tag: "refused", reason: "invalid" }]);
      expect(yield* send()).toMatchObject({ _tag: "accepted" });
      expect((yield* results(f, 2)).at(-1)).toMatchObject({ _tag: "started" });
      yield* f.reopen();
      expect(yield* send()).toMatchObject({ _tag: "accepted" });
      expect((yield* results(f, 3)).at(-1)).toMatchObject({ _tag: "started" });
    }).pipe(Effect.scoped),
  depth,
);

/** What a project has for a program's need, and whether that serves it. */
const services = {
  "the service": [{ contract: watch, call: Effect.succeed }, true],
  nothing: [undefined, false],
  "another version of it": [{ contract: { ...watch, version: "2" }, call: Effect.succeed }, false],
  "a part that nobody knows": [{ contract: watch, call: Effect.succeed, more: 1 }, false],
} as const;
// Plants: leave the needs out of the check; ask only for the service and not for its parts; ask a script for the needs of its steps.
it.effect.prop(
  "N2 property: a room refuses a start whose program needs a service that the project does not have, also one saved before, and goes on to its next line, also after another open",
  draws,
  Effect.fnUntraced(function* (draw) {
    for (const [has, [service, served]] of Object.entries(services)) {
      const own = service ? Context.make(Watch, service as Watch["Service"]) : Context.empty();
      const f = yield* lab(draw, undefined, { services: own as Context.Context<never> });
      const send = yield* sender(f);
      const name = "push";
      const choices = [{ room: root, name, origin: { start: 0, end: name.length } }];
      const push = (by: Lab["p"]) => send(undefined, by, name, f.unchecked, choices);
      const result = served ? { _tag: "started" } : { _tag: "refused", reason: "invalid" };
      let count = 0;
      for (const _ of ["first", "opened again"]) {
        expect(yield* push(f.unchecked)).toMatchObject({ _tag: "accepted" });
        expect((yield* results(f, ++count)).at(-1), has).toMatchObject(result);
        // The lines around it run: a script asks its caller for what its step needs.
        expect(yield* send()).toMatchObject({ _tag: "accepted" });
        expect((yield* results(f, ++count)).at(-1)).toMatchObject({ _tag: "started" });
        const before = yield* held(f);
        expect(yield* push(f.p), has).toMatchObject(
          served ? { _tag: "accepted" } : { _tag: "refused", fault: { code: "invalid" } },
        );
        if (served) yield* results(f, ++count);
        else expect(yield* held(f)).toEqual(before);
        yield* f.reopen();
      }
    }
  }, Effect.scoped),
  depth,
);

// Plant: ask the check for a line typed on the project's own computer only.
it.effect.prop(
  "AD3 property: a line prepared on a laptop is refused when the project has another version of its program by then, and accepted when it has not",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupOwner(draw);
      const { rooms, runner } = yield* f.memory();
      const updated = roomHost(
        {
          ...f.installed,
          build: undefined,
          versions: new Map([[f.program, version(900 + draw.word)]]),
        },
        runner,
        f.root,
        Context.make(Ledger, f.ledger),
      );
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      const open = Effect.fnUntraced(function* (by: typeof rooms) {
        const host = yield* projectHost(
          f.ledger,
          f.installed.computer,
          f.root,
          f.installed.programs,
          { rooms: by, options: f.options },
        );
        return {
          host,
          link: () =>
            Effect.gen(function* () {
              return yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
            }),
        };
      });
      const before = yield* open(rooms);
      const pin = yield* pinOf(before.host, yield* before.host.register(prepared), f.path);
      const link = yield* before.link();
      const choices = [{ room: "/bin", name: "ci", origin: { start: 0, end: 2 } }];
      const ask = Effect.fnUntraced(function* (source: string, key: string) {
        const line = { id: delivery(key), entry: "prompt" as const, source, choices };
        const answer = yield* link.exchange({
          _tag: "prepare",
          pin,
          prompt: id(),
          path: f.path,
          line,
        });
        return answer._tag === "prepared" ? answer.call : expect.fail(answer._tag);
      });
      const commit = (call: Effect.Success<ReturnType<typeof ask>>) =>
        ({ _tag: "commit", send: call.send, fingerprint: fingerprint(call) }) as const;
      const [late, good] = [yield* ask(f.first, "late"), yield* ask(f.second, "good")];
      const after = yield* (yield* open(updated)).link();
      expect(yield* after.exchange(commit(late))).toEqual({ _tag: "refused", reason: "invalid" });
      const room = InboxLedger.streamOf(late.to.name);
      expect(yield* read(f.ledger, room)).toEqual([]);
      expect(yield* link.exchange(commit(good))).toMatchObject({ _tag: "accepted" });
      expect(yield* decisions(f.ledger, 1)).toMatchObject([{ result: { _tag: "started" } }]);
      expect(f.starts).toEqual([draw.id + 1]);
    }).pipe(Effect.scoped),
  depth,
);
