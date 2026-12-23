// A prompt on a joined laptop shows one room. Every line typed in it is for that room, also when another room has the path by then.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { connect, type Link } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { laptop } from "./Project.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { setupOwner } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import type { Operation, Outcome } from "./RoutingLedger.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { waitingLab } from "./Waiting.test-support.ts";

const refused = (explanation: string) => ({ _tag: "refused", fault: { explanation } });
const notForThisRoom = refused("The project could not accept this line.");
const offline = refused("Offline · nothing sent");

const imports = "from /bin use ci";
/** The lines that reach a room's jobs. Every room of these tests has the jobs `t7` and `after`. */
const lines = {
  launch: "ci --ticket 40 as mine",
  input: "@t7 check --commit c1",
  connection: "@t7: progress -> @after.verify",
};
const kinds = ["launch", "input", "connection"] as const;

interface Net {
  down: (op: Operation) => boolean;
  asked: string[];
  /** The project's answer, or another in its place. */
  says: (answer: Outcome) => Outcome;
}

/** An owner's laptop joined to a project. The test holds the connection: it can lose a request or change an answer. */
const lab = Effect.fnUntraced(function* (draw: Parameters<typeof setupOwner>[0]) {
  const f = yield* setupOwner(draw);
  const local = yield* f.memory();
  const host = yield* projectHost(f.ledger, f.installed.computer, f.root, local.rooms.programs, {
    rooms: local.rooms,
    options: f.options,
  });
  const a = yield* laptop(f.owner);
  const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
  const binding = yield* host.register(prepared);
  const live = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
  const net: Net = { down: () => false, asked: [], says: (answer) => answer };
  const link: Link = {
    ...live,
    exchange: (op) =>
      Effect.suspend(() => {
        if (net.down(op)) return Effect.fail(failed("temporary")());
        net.asked.push(op._tag);
        return Effect.map(live.exchange(op), (answer) => net.says(answer));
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
  const startJobs = Effect.fnUntraced(function* (room: string) {
    const prompt = yield* local.prompt();
    for (const [n, alias] of ["t7", "after"].entries()) {
      expect(yield* prompt.line(f.line(20 + n, alias))).toMatchObject({ _tag: "accepted" });
      // The room cannot say who holds the name while the job still starts.
      const holder = Effect.orElseSucceed(local.rooms.local(room, alias), () => undefined);
      yield* Effect.repeat(holder, { until: (job) => job !== undefined });
    }
  });
  yield* startJobs(f.room);
  const rename = (name: string) =>
    f.change({ _tag: "renamed", parent: "public", room: f.room, name });
  return {
    net,
    prompt: local.prompt(f.path, { remote: calls.remote(link) }),
    /** The room leaves its path, or gets it back. */
    leaves: rename("old"),
    returns: rename(f.name),
    /** Another room that the same person may use has the path now, with jobs of the same names. */
    replaced: Effect.gen(function* () {
      yield* rename("old");
      yield* f.add("public", "next", f.name, "own");
      yield* f.setup("next");
      yield* startJobs("next");
    }),
    /** How many rows a line has left: what the project prepared and took, and what the laptop has sent. */
    saved: Effect.gen(function* () {
      return {
        prepared: (yield* read(f.ledger, "os/prepared")).length,
        sends: (yield* read(f.ledger, "os/sends")).length,
        outgoing: (yield* read(a.ledger, "os/outgoing")).length,
      };
    }),
    requests: calls.requests.list,
    sync: calls.sync(link),
  };
});

// Plants: drop the comparison on the project; compare the path alone.
for (const kind of kinds)
  for (const moved of [false, true])
    it.effect.prop(
      moved
        ? `${kind}: it is refused and saves nothing once another room has the path its prompt opened`
        : `${kind}: it is accepted, with one row of each kind, while its prompt's room has the path`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const { prompt, replaced, saved } = yield* lab(draw);
          const p = yield* prompt;
          expect(yield* p.line(imports)).toEqual({ _tag: "local" });
          if (moved) yield* replaced;
          const { prepared, sends, outgoing } = yield* saved;
          const reply = yield* p.line(lines[kind]);
          const more = moved ? 0 : 1;
          expect(reply).toMatchObject(moved ? notForThisRoom : { _tag: "accepted" });
          expect(yield* saved).toEqual({
            prepared: prepared + more,
            sends: sends + more,
            outgoing: outgoing + more,
          });
        }).pipe(Effect.scoped),
      depth,
    );

// Plant: compare only after the import was answered.
it.effect.prop(
  "import: it is refused once another room has the path its prompt opened",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { prompt, replaced } = yield* lab(draw);
      const p = yield* prompt;
      yield* replaced;
      expect(yield* p.line(imports)).toMatchObject(notForThisRoom);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: drop the laptop's check for a launch; drop its check for an input and a connection.
for (const kind of kinds)
  it.effect.prop(
    `${kind}: the laptop refuses a project's answer that names another room, and sends nothing`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { net, prompt, saved } = yield* lab(draw);
        const p = yield* prompt;
        yield* p.line(imports);
        net.says = (answer) => {
          if (answer._tag !== "prepared" || !answer.call.checked) return answer;
          const { checked } = answer.call;
          const room = { ...checked.room, room: "next" as typeof checked.room.room };
          return { ...answer, call: { ...answer.call, checked: { ...checked, room } } };
        };
        const { sends, outgoing } = yield* saved;
        expect(yield* p.line(lines[kind])).toMatchObject(notForThisRoom);
        expect(yield* saved).toMatchObject({ sends, outgoing });
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: leave out the refusal in `onProject`; look the room up again whatever the reason was.
for (const kind of ["import", "input", "connection"] as const)
  it.effect.prop(
    `${kind}: it is refused, and never asked, in a prompt that was refused its room, also when a room has the path later`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { net, prompt, leaves, returns, saved } = yield* lab(draw);
        yield* leaves;
        const p = yield* prompt;
        yield* returns;
        const before = yield* saved;
        const reply = yield* p.line(kind === "import" ? imports : lines[kind]);
        expect(reply).toMatchObject(notForThisRoom);
        expect(net.asked).not.toContain("prepare");
        expect(yield* saved).toEqual(before);
      }).pipe(Effect.scoped),
    depth,
  );

/** A prompt that opened with no connection. A launch needs a program, so its import was typed then too, and got no answer. */
const openedOffline = Effect.fnUntraced(function* (
  { net, prompt }: Effect.Success<ReturnType<typeof lab>>,
  kind: "import" | (typeof kinds)[number],
) {
  net.down = () => true;
  const p = yield* prompt;
  if (kind === "launch") expect(yield* p.line(imports)).toEqual({ _tag: "pending" });
  return { p, line: kind === "import" ? imports : lines[kind] };
});

// Plants: send an input and a connection with no look at the room first; the same for an import and a launch; look the room up for every line.
for (const kind of ["import", ...kinds] as const)
  it.effect.prop(
    `${kind}: typed first in a prompt that opened offline, it opens the room, and the prompt keeps that room`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const l = yield* lab(draw);
        const { p, line } = yield* openedOffline(l, kind);
        l.net.down = () => false;
        const reply = yield* p.line(line);
        expect(reply).toMatchObject({ _tag: kind === "import" ? "local" : "accepted" });
        yield* l.replaced;
        const before = yield* l.saved;
        expect(yield* p.line(line)).toMatchObject(notForThisRoom);
        expect(yield* l.saved).toEqual(before);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: ask the project with no room; save the launch as if its room were known.
for (const kind of ["import", ...kinds] as const)
  for (const through of [false, true])
    it.effect.prop(
      `${kind}: typed while the room cannot be opened, it is never asked, ${through ? "though a request would get through" : "with no connection at all"}`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const l = yield* lab(draw);
          const { p, line } = yield* openedOffline(l, kind);
          l.net.down = ({ _tag }) => !through || _tag !== "prepare";
          l.net.asked.length = 0;
          const before = yield* l.saved;
          expect(yield* p.line(line)).toMatchObject(
            {
              import: { _tag: "pending" },
              launch: { _tag: "pending", request: { id: "request:r1" } },
              input: offline,
              connection: offline,
            }[kind],
          );
          l.net.down = () => false;
          yield* l.sync;
          expect(l.net.asked).not.toContain("prepare");
          expect(yield* l.saved).toEqual(before);
          expect(yield* l.requests).toMatchObject(
            kind === "launch" ? [{ room: "unknown", ending: { _tag: "uncertain" } }] : [],
          );
        }).pipe(Effect.scoped),
      depth,
    );

// Plants: compare the room's id alone; refuse also when only `use` was away.
for (const [relation, name] of [
  ["reader", "a launch and an import are refused once their person lost the room and got it back"],
  ["user", "a launch and an import are accepted once their person may use the room again"],
] as const)
  it.effect.prop(
    name,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const p = yield* (yield* w.open()).prompt();
        expect(yield* p.line(w.use)).toEqual({ _tag: "local" });
        yield* w.f.grant(w.room, relation, w.f.them, "Delete");
        yield* w.f.grant(w.room, relation);
        const back = relation === "user";
        expect(yield* p.line(w.launch)).toMatchObject(back ? { _tag: "accepted" } : notForThisRoom);
        expect(yield* p.line(w.use)).toMatchObject(back ? { _tag: "local" } : notForThisRoom);
        expect(yield* w.project.prepared).toHaveLength(back ? 1 : 0);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    depth,
  );

// Plant: take the project's `ended` for a refusal.
for (const ready of [true, false])
  it.effect.prop(
    `a launch that waits ends as changed, with nothing saved on the project, once another room has the path and is ${ready ? "ready" : "not ready"}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        w.net.ready = false;
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        expect(yield* p.line(w.launch)).toMatchObject({ _tag: "pending" });
        yield* w.f.change({ _tag: "renamed", parent: "public", room: w.room, name: "old" });
        yield* w.f.add("public", "new", w.room, "own");
        yield* w.admit("new");
        w.net.ready = ready;
        yield* s.sync;
        expect(yield* s.remote.requests.list).toMatchObject([{ ending: { _tag: "changed" } }]);
        expect(yield* w.project.prepared).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    depth,
  );
