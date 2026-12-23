// A launch that cannot leave this computer yet is saved here. A cancel or the dispatch ends the wait, whichever is saved first.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { status } from "./Fabsh.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { lab } from "./PromptBinding.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { id, read } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { summon } from "./ServiceCheck.test-support.ts";
import { enter, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { rowsOf, type Session, waitingLab, words } from "./Waiting.test-support.ts";

const waits = (text: string) => ({ _tag: "pending", request: { text } });
const refused = (explanation: string) => ({ _tag: "refused", fault: { explanation } });
const waitUntil = (done: () => boolean) => Effect.repeat(Effect.yieldNow, { until: done });
/** The private lines a prompt shows now. It has printed them, so an ending among them is told. */
const shownIn = (session: Session, prompt: Effect.Success<ReturnType<Session["prompt"]>>) =>
  Effect.gen(function* () {
    const { waiting } = yield* prompt.display;
    const lines = yield* session.run(waiting!);
    for (const { told } of lines) if (told) yield* told;
    return lines.map(({ text }) => text);
  });
const endings = (session: Session) =>
  Effect.map(session.remote.requests.list, (items) => items.map(({ ending }) => ending?._tag));
const lab1 = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

// Plants: leave out one field; list or cancel without a look at the sender; write to the saved send at once; skip the size check.
it.effect.prop(
  "W1 property: a launch typed with no connection saves its exact line, versions, room and sender on this computer alone, and one over the size limit saves nothing",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        expect(yield* p.line(w.use)).toEqual({ _tag: "local" });
        const { pin } = yield* p.display;
        const before = yield* w.project.jobs;
        w.net.down = true;
        const large = `ci --ticket ${"1".repeat(200_000)}`;
        expect(yield* p.line(large)).toMatchObject({ fault: { code: "too-large" } });
        expect(yield* rowsOf(s)).toEqual([]);
        expect(yield* p.line(w.launch)).toMatchObject(waits(words.connection("r1")));
        expect(yield* s.remote.requests.list).toMatchObject([
          {
            label: "r1",
            path: w.path,
            line: {
              source: w.launch,
              entry: "prompt",
              choices: [{ name: "ci", room: "/public/kit" }],
            },
            room: pin,
            selections: [
              {
                registration: "/public/kit/ci",
                room: "kit",
                version: w.f.installed.versions.get(w.f.program),
              },
            ],
            senders: [w.binding.sender],
          },
        ]);
        for (const stream of ["os/outgoing", "os/dispatched"])
          expect(yield* read(s.ledger, stream)).toEqual([]);
        expect(yield* w.project.prepared).toEqual([]);
        expect(yield* w.project.jobs).toEqual(before);
        yield* s.close;
        // The person's own agent, on the same computer.
        const other = yield* w.open(true);
        expect(yield* other.remote.requests.list).toEqual([]);
        expect(yield* other.exec("stop --request r1")).toMatchObject(refused(words.none("r1")));
        w.net.down = false;
        yield* other.sync;
        expect(yield* w.project.sends).toEqual([]);
        yield* other.close;
        const again = yield* w.open();
        expect(yield* endings(again)).toEqual([undefined]);
        yield* again.sync;
        expect(yield* endings(again)).toEqual(["dispatched"]);
        expect(yield* w.project.sends).toMatchObject([
          { metadata: { identity: { senders: [w.binding.sender] } } },
        ]);
      }),
    ),
  depth,
);

// Plants: save nothing; save a guessed version; send it like a known one; skip the cancel for it; ask the project about it.
it.effect.prop(
  "W2 property: a launch whose version or room was not known is saved as unknown, can be canceled, and never goes out by itself",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        // Either the prompt read its room before the connection was lost, or it opened with none.
        w.net.down = draw.order;
        const p = yield* s.prompt();
        // An earlier answer does not stand in for the import that got none.
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.use);
        for (const label of ["r1", "r2"])
          expect(yield* p.line(w.launch)).toMatchObject(waits(words.connection(label)));
        const [first] = yield* s.remote.requests.list;
        expect(first).toMatchObject({
          path: w.path,
          selections: "unknown",
          room: draw.order ? "unknown" : { room: w.room },
        });
        expect(yield* s.exec("stop --request r1")).toMatchObject({ text: words.canceled("r1") });
        w.net.down = false;
        w.net.asked.length = 0;
        yield* s.sync;
        yield* s.sync;
        expect(w.net.asked.map(({ _tag }) => _tag)).not.toContain("prepare");
        expect(yield* endings(s)).toEqual(["canceled", "uncertain"]);
        expect(yield* w.project.prepared).toEqual([]);
        expect(yield* w.project.sends).toEqual([]);
        expect(yield* s.exec("stop --request r2")).toMatchObject(refused(words.ended("r2")));
        expect(yield* s.history()).toEqual([words.canceled("r1"), words.unknown("r2")]);
      }),
    ),
  depth,
);

// Plants: leave `selections` out of the project's `pending`; say that it waits for the connection; dispatch while the room is not ready.
it.effect.prop(
  "W3 property: a launch typed on a live connection waits for a room that is not ready, on the version the project named, and goes out once it is",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        w.net.ready = false;
        const s = yield* w.open();
        const p = yield* s.prompt();
        w.net.down = true;
        expect(yield* p.line(w.use)).toEqual({ _tag: "pending" });
        w.net.down = false;
        expect(yield* p.line(w.launch)).toMatchObject(waits(words.room("r1")));
        yield* s.sync;
        const { pin, waiting } = yield* p.display;
        const [line] = yield* s.run(waiting!);
        expect(line!.text).toBe(words.room("r1"));
        w.net.down = true;
        yield* Effect.flip(s.sync);
        const [lost] = yield* s.run(waiting!);
        expect(lost!.text).toBe(words.connection("r1"));
        expect(yield* w.project.sends).toEqual([]);
        w.net.down = false;
        w.net.ready = true;
        yield* s.sync;
        expect(yield* s.run(waiting!)).toEqual([]);
        expect(yield* s.remote.requests.list).toMatchObject([
          { room: pin, ending: { _tag: "dispatched" } },
        ]);
        expect(yield* decisions(w.f.ledger, 1)).toMatchObject([{ result: { _tag: "started" } }]);
      }),
    ),
  depth,
);

// Plants: remove the stream from `Writers.ts`; skip the fingerprint; skip the check of the id; accept a decision with no launch.
it.effect.prop(
  "W4 property: only the runner writes the waiting launches, and a row that was changed, moved or has no launch makes them unreadable",
  draws,
  (draw) =>
    Effect.forEach(
      ["unsigned", "under another id", "no launch"] as const,
      (damage) =>
        lab1(
          Effect.gen(function* () {
            const w = yield* waitingLab(draw);
            const s = yield* w.open();
            const p = yield* s.prompt();
            yield* p.line(w.use);
            w.net.down = true;
            yield* p.line(w.launch);
            yield* s.exec("stop --request r1");
            const [waiting, decision] = yield* rowsOf(s);
            const [typed] = yield* s.remote.requests.list;
            const add = (key: string, row: typeof waiting, metadata = row!.metadata) =>
              s.ledger.append("os/waiting", EntryId.make(key), {
                type: row!.type,
                body: row!.body,
                metadata,
              });
            const { writer: _, ...unsigned } = waiting!.metadata as Record<string, Schema.Json>;
            for (const metadata of [unsigned, { ...unsigned, writer: { _tag: "client" } }])
              expect((yield* Effect.flip(add("x", waiting, metadata)))._tag).toBe(
                "AdmissionRefused",
              );
            // The same row for another launch, signed again as the runner signs it unless a test leaves that out.
            const other = (row: typeof waiting, signed = true): NonNullable<typeof waiting> => {
              const moved = JSON.parse(
                JSON.stringify(row).replaceAll(typed!.line.id, "another"),
              ) as NonNullable<typeof waiting>;
              const { row: data } = moved.body as { row: Schema.Json };
              const body = signed ? { row: data, fingerprint: fingerprint(data) } : moved.body;
              return { ...moved, body, metadata: row!.metadata };
            };
            const bad = {
              unsigned: other(waiting, false),
              "under another id": { ...other(waiting), id: EntryId.make("other") },
              "no launch": other(decision),
            }[damage];
            yield* add(bad.id, bad);
            expect((yield* Effect.flip(s.remote.requests.list)).reason).toBe("unavailable");
          }),
        ),
      { discard: true },
    ),
  depth,
);

const moves = Arbitrary.array(
  Arbitrary.schema(
    Schema.Literals(["cancel", "sync", "lost prepare", "lost commit", "crash", "offline", "retry"]),
  ),
  { minLength: 2, maxLength: 6 },
);
// Plants: dispatch without a second look at the decision; separate rows for cancel and dispatch; send before the write; send a stop to the name.
it.effect.prop(
  "W5 property: in every order of cancel, dispatch, crash and lost answer one of them is saved, a canceled launch sends nothing, and a launch that left is one send that no cancel stops",
  { ...draws, moves },
  ({ moves, ...draw }) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        let s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        const key = delivery("typed");
        yield* p.line(w.launch, key);
        w.net.down = false;
        let state: "waiting" | "canceled" | "dispatched" = "waiting";
        let closed = false;
        const lose = (tag: string, work: Effect.Effect<unknown, unknown>) =>
          Effect.gen(function* () {
            w.net.loses = (op) => op._tag === tag;
            yield* Effect.exit(work);
            w.net.loses = () => false;
          });
        for (const move of [...moves, "cancel" as const]) {
          if (move === "cancel") {
            const reply = yield* s.exec("stop --request r1");
            if (state === "waiting") state = "canceled";
            expect(reply).toMatchObject(
              state === "canceled"
                ? { _tag: "canceled", text: words.canceled("r1") }
                : refused(words.left("r1")),
            );
          } else if (move === "crash") {
            yield* s.close;
            s = yield* w.open();
            closed = true;
          } else if (move === "offline") {
            w.net.down = true;
            yield* Effect.flip(s.sync);
            w.net.down = false;
          } else if (move === "lost prepare") yield* lose("prepare", s.sync);
          else {
            if (move === "sync") yield* s.sync;
            else if (move === "lost commit") yield* lose("commit", s.sync);
            else if (closed) continue;
            else {
              const reply = yield* p.line(w.launch, key);
              expect(reply).toMatchObject(
                state === "canceled" ? { _tag: "canceled" } : { _tag: "accepted" },
              );
            }
            if (state === "waiting") state = "dispatched";
          }
          expect(yield* endings(s)).toEqual([state === "waiting" ? undefined : state]);
        }
        yield* s.sync;
        yield* s.sync;
        const sends = yield* w.project.sends;
        expect(sends).toHaveLength(state === "canceled" ? 0 : 1);
        expect((yield* rowsOf(s)).filter(({ type }) => type === "decision")).toHaveLength(1);
        const types = (yield* w.project.jobs).map(({ type }) => type);
        if (state === "canceled") expect(types).toEqual([]);
        else {
          expect(yield* decisions(w.f.ledger, 1)).toMatchObject([{ result: { _tag: "started" } }]);
          expect(w.f.starts).toEqual([draw.id]);
          expect((yield* w.project.jobs).map(({ type }) => type)).not.toContain("released");
        }
      }),
    ),
  { arbitrary: { runs: runsFor({ fast: 10, full: 40 }) } },
);

// Plants: read the decision before the project answers and not again; call a launch canceled between its write and its first byte.
it.effect.prop(
  "W6 property: a cancel while the project is preparing the launch wins, and one after the dispatch is saved loses",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        const key = delivery("typed");
        yield* p.line(w.launch, key);
        w.net.down = false;
        // Once by the reconnect, once by the person who asks again.
        const go = draw.order ? s.sync : Effect.asVoid(p.line(w.launch, key));
        const replies: unknown[] = [];
        const cancel = (label: string) =>
          Effect.map(s.remote.requests.cancel(label, { start: 0, end: 0 }), (reply) =>
            replies.push(reply),
          );
        w.net.after = (op) => (op._tag === "prepare" ? cancel("r1") : Effect.void);
        yield* go;
        w.net.after = () => Effect.void;
        expect(yield* w.project.prepared).toHaveLength(1);
        yield* s.sync;
        expect(yield* w.project.sends).toEqual([]);
        w.net.down = true;
        yield* p.line(w.launch);
        w.net.down = false;
        w.net.before = (op) => (op._tag === "commit" ? cancel("r2") : Effect.void);
        yield* s.sync;
        w.net.before = () => Effect.void;
        expect(replies).toMatchObject([
          { _tag: "canceled", text: words.canceled("r1") },
          refused(words.left("r2")),
        ]);
        expect(yield* endings(s)).toEqual(["canceled", "dispatched"]);
        expect(yield* w.project.sends).toHaveLength(1);
      }),
    ),
  depth,
);

// Plants: skip the comparison of the access; keep waiting on a refusal; ask again after a refusal.
it.effect.prop(
  "W7 property: access that was taken away ends the launch for good, and access that was taken and given back asks the person again",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.launch);
        w.net.down = false;
        const relation = draw.order ? "user" : "reader";
        const change = (type?: "Delete") => w.f.grant(w.room, relation, w.f.them, type);
        yield* change("Delete");
        yield* s.sync;
        yield* change();
        yield* s.sync;
        const fresh = yield* s.prompt();
        yield* fresh.line(w.use);
        w.net.down = true;
        yield* fresh.line(w.launch);
        yield* w.f.grant(w.room, "reader", w.f.them, "Delete");
        yield* w.f.grant(w.room, "reader");
        w.net.down = false;
        yield* s.sync;
        expect(yield* s.remote.requests.list).toMatchObject([
          { ending: { _tag: "refused", why: "denied" } },
          { ending: { _tag: "changed" } },
        ]);
        expect(yield* s.history()).toEqual([words.denied("r1"), words.access("r2")]);
        expect(yield* w.project.sends).toEqual([]);
      }),
    ),
  depth,
);

// Plants: skip the comparison of the version; skip the comparison of the room; dispatch on `changed`; look for the old room alone; tell only the first tab.
it.effect.prop(
  "W8 property: a launch goes to the room its prompt opened and on the version it saved, or it ends as changed",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.launch);
        w.net.down = false;
        if (draw.order) yield* w.upgrade;
        else {
          // Another room has the path now.
          yield* w.f.change({ _tag: "renamed", parent: "public", room: w.room, name: "old" });
          yield* w.f.add("public", "new", w.room, "own");
          yield* w.admit("new");
        }
        yield* s.sync;
        yield* s.sync;
        const [item] = yield* s.remote.requests.list;
        expect(item!.ending).toEqual(
          draw.order ? { _tag: "changed", program: "ci" } : { _tag: "changed" },
        );
        const text = draw.order ? words.version("r1") : words.access("r1");
        expect(yield* s.history()).toEqual([text]);
        // Another tab may look first. The one the launch was typed in hears it too, and a later one does not.
        for (const [tab, lines] of [
          [yield* s.prompt(), [text]],
          [p, [text]],
          [yield* s.prompt(), []],
        ] as const)
          expect(yield* shownIn(s, tab)).toEqual(lines);
        expect(yield* w.project.sends).toEqual([]);
        // Typing the line again is the new consent.
        const fresh = yield* s.prompt();
        yield* fresh.line(w.use);
        expect(yield* fresh.line(w.launch)).toMatchObject({ _tag: "accepted" });
      }),
    ),
  depth,
);

// Plants: take a refusal for a missing line as the general one; treat a missing line as declared; forget the prompt's start once it waited.
it.effect.prop(
  "W9 property: after a wait a script is refused for a service with no start line or with another process under its name, and goes out when only the service is down",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const computer = { project: f.project, place: f.computer };
      const options = { rooms: f.rooms, options: f.options({}) };
      const host = yield* projectHost(f.ledger, computer, f.root, f.programs, options);
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      const binding = yield* host.register(prepared);
      const live = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
      const calls = routing({
        ledger: a.ledger,
        computer: { project: f.project, place },
        root: prepared.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
      });
      let down = false;
      const lost = Effect.suspend(() => Effect.fail(failed("temporary")()));
      const exchange: typeof live.exchange = (op) =>
        Effect.suspend(() => (down ? lost : live.exchange(op)));
      const link = { ...live, exchange };
      const remote = calls.remote(link);
      const pin = yield* remote.posts
        .open("/public")
        .pipe(Effect.provideService(SendDoor, calls.door));
      const prompt = id();
      const origin = { start: 0, end: 4 };
      const line = (key: string, source: string) => ({
        id: delivery(key),
        entry: "prompt" as const,
        source,
        choices: [{ room: "/packs/sample", name: "task", origin }],
      });
      yield* remote.prepare(prompt, "/public", line("use", "from /packs/sample use task"), pin);
      const wait = (key: string) =>
        Effect.gen(function* () {
          down = true;
          yield* remote.prepare(prompt, "/public", line(key, "task as " + key), pin);
          down = false;
          yield* calls.sync(link);
          return (yield* remote.requests.list).at(-1)!.ending;
        });
      expect(yield* wait("one")).toEqual({
        _tag: "refused",
        why: { name: "own", why: "no-line" },
      });
      expect(yield* f.sends).toEqual([]);
      const { own } = yield* summon(f, "named", { own: ["frail"] });
      const life = ProcessLedger.streamOf(own!.to.name);
      status(yield* (yield* f.prompt({})).line("@own go"), "accepted");
      yield* Effect.repeat(read(f.ledger, life), {
        until: (rows) => rows.some(({ type }) => type === "exited"),
      });
      expect(yield* wait("two")).toMatchObject({ _tag: "dispatched" });
      const [sent] = yield* remote.requests.sent(prompt);
      expect(yield* remote.requests.sent(id())).toEqual([]);
      expect((yield* f.sends).filter((row) => row.id === keyOf(sent!.send))).toHaveLength(1);
      expect(sent).toMatchObject({ send: { local: "two" }, checked: { shared: true } });
      yield* f.stop(own!.to.name);
      yield* f.serve("own");
      expect(yield* wait("three")).toEqual({
        _tag: "refused",
        why: { name: "own", why: "name-taken" },
      });
      expect((yield* f.sends).filter((row) => row.id.endsWith("three"))).toEqual([]);
      const lines = yield* remote.requests.lines("/public", pin, prompt);
      expect(lines.map(({ text }) => text)).toEqual([
        words.line("r1", "own"),
        words.taken("r3", "own"),
      ]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: overwrite the row; return the state without a comparison; ask the project about a launch that ended.
it.effect.prop(
  "W10 property: the same launch asked again gets its saved state, and other words, choices or another room under its id conflict",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.launch);
        const [first] = yield* s.remote.requests.list;
        const { prompt, path, line } = first!;
        const again = (change: object = {}, at = path) =>
          s.remote.prepare(
            prompt,
            at,
            { ...line, ...change },
            first!.room === "unknown" ? undefined : first!.room,
          );
        const same = Effect.gen(function* () {
          const saved = (yield* rowsOf(s)).length;
          const choices = [{ ...line.choices[0]!, room: "/bin" }];
          for (const other of [
            again({ source: w.launch + "2" }),
            again({ choices }),
            again({}, "/public"),
          ])
            expect(yield* other).toMatchObject({ fault: { code: "conflict" } });
          expect(yield* rowsOf(s)).toHaveLength(saved);
        });
        yield* same;
        expect(yield* again()).toMatchObject(waits(words.connection("r1")));
        if (draw.order) {
          yield* s.exec("stop --request r1");
          w.net.down = false;
          expect(yield* again()).toMatchObject({ text: words.canceled("r1") });
        } else {
          w.net.down = false;
          yield* w.f.grant(w.room, "user", w.f.them, "Delete");
          expect(yield* again()).toMatchObject(refused(words.denied("r1")));
          yield* w.f.grant(w.room, "user");
          expect(yield* again()).toMatchObject(refused(words.denied("r1")));
        }
        yield* same;
        expect(yield* w.project.sends).toEqual([]);
      }),
    ),
  depth,
);

// Plant: always send `selections` or the reason of a refusal.
it.effect.prop(
  "W11 property: a computer that does not ask for them gets no new answers",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        w.net.ready = false;
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        yield* p.line(w.launch);
        const [use, launch] = w.net.asked.filter((op) => op._tag === "prepare");
        const older = (op: typeof use, waits?: true) => {
          const { waits: _, ...rest } = op as Extract<typeof use, { _tag: "prepare" }>;
          return s.ask({ ...rest, ...(waits ? { waits } : {}) });
        };
        expect(yield* older(use)).toEqual({ _tag: "local" });
        expect(yield* older(launch)).toEqual({ _tag: "pending" });
        expect(yield* older(launch, true)).toMatchObject({ selections: [{ room: "kit" }] });
        yield* w.f.grant(w.room, "user", w.f.them, "Delete");
        expect(yield* older(launch)).toEqual({ _tag: "failed", reason: "invalid" });
        expect(yield* older(launch, true)).toEqual({ _tag: "launchRefused", reason: "denied" });
      }),
    ),
  depth,
);

// Plants: have the reconnect ignore the decision; dispatch on `changed`.
it.effect.prop(
  "W12 property: a launch canceled with no connection after its prompt closed never leaves, and a changed one leaves only when it is typed again",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const first = yield* w.open();
        const p = yield* first.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.launch);
        yield* first.close;
        const s = yield* w.open();
        // This prompt has no connection to give up.
        const alone = s.alone("stop --request r1");
        expect(yield* alone).toMatchObject({ text: words.canceled("r1") });
        expect(yield* alone).toMatchObject({ text: words.canceled("r1") });
        w.net.down = false;
        yield* s.sync;
        expect(yield* w.project.prepared).toEqual([]);
        const q = yield* s.prompt();
        yield* q.line(w.use);
        w.net.down = true;
        const other = `ci --ticket ${draw.id + 1} as t8`;
        yield* q.line(other);
        yield* w.upgrade;
        w.net.down = false;
        yield* s.sync;
        expect(yield* endings(s)).toEqual(["canceled", "changed"]);
        expect(yield* w.project.sends).toEqual([]);
        expect(yield* w.project.jobs).toEqual([]);
        const r = yield* s.prompt();
        yield* r.line(w.use);
        expect(yield* r.line(other)).toMatchObject({ _tag: "accepted" });
        yield* decisions(w.f.ledger, 1);
        expect(w.f.starts).toEqual([draw.id + 1]);
      }),
    ),
  depth,
);

// Plant: keep one version for all prompts.
it.effect.prop(
  "W14 property: a launch keeps the version its own prompt was told, also when another prompt was told a newer one",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        yield* w.upgrade;
        const q = yield* s.prompt();
        yield* q.line(w.use);
        w.net.down = true;
        for (const prompt of draw.order ? [p, q] : [q, p]) yield* prompt.line(w.launch);
        w.net.down = false;
        yield* s.sync;
        expect(yield* endings(s)).toEqual(
          draw.order ? ["changed", "dispatched"] : ["dispatched", "changed"],
        );
        expect(yield* w.project.sends).toHaveLength(1);
      }),
    ),
  depth,
);

// Plant: end the launch when the project cannot read its own storage.
it.effect.prop(
  "W15 property: a project that cannot answer now leaves the launch waiting, and it goes out once later",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.launch);
        w.net.down = false;
        w.net.says = (op) =>
          op._tag === "prepare" ? { _tag: "failed", reason: "unavailable" } : undefined;
        yield* s.sync;
        expect(yield* endings(s)).toEqual([undefined]);
        w.net.says = () => undefined;
        yield* s.sync;
        yield* s.sync;
        expect(yield* endings(s)).toEqual(["dispatched"]);
        expect(yield* w.project.sends).toHaveLength(1);
      }),
    ),
  depth,
);

// Plants: show a launch in every room; list it in every room's history; ignore the job that was asked for.
it.effect.prop(
  "W16 property: a waiting launch shows only in the room it is for, and in history only under its own job",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        const other = yield* s.prompt("/public/kit");
        yield* p.line(w.use);
        w.net.down = true;
        yield* p.line(w.launch);
        expect(yield* shownIn(s, p)).toEqual([words.connection("r1")]);
        expect(yield* shownIn(s, other)).toEqual([]);
        w.net.down = false;
        const line = words.history("r1");
        expect(yield* s.history()).toEqual([line]);
        expect(yield* s.history(w.path, "t7")).toEqual([line]);
        expect(yield* s.history(w.path, "t8")).toEqual([]);
        expect(yield* s.history("/public/kit")).toEqual([]);
      }),
    ),
  depth,
);

// Plant: save a line that already left as one that waits.
it.effect.prop(
  "W17 property: a line that left and whose answer was lost never becomes a waiting launch, so no cancel says that nothing was sent",
  draws,
  (draw) =>
    lab1(
      Effect.gen(function* () {
        const w = yield* waitingLab(draw);
        const s = yield* w.open();
        const p = yield* s.prompt();
        yield* p.line(w.use);
        const prompt = id();
        const { line, pin } = w.net.asked.find((op) => op._tag === "prepare")!;
        const typed = { ...line, id: delivery("typed"), source: w.launch };
        const choices = [{ room: "/public/kit", name: "ci", origin: { start: 0, end: 2 } }];
        const ask = s.remote.prepare(prompt, w.path, { ...typed, choices }, pin);
        const first = yield* ask;
        if (first._tag !== "dispatch") throw new Error("not prepared");
        const { routed } = first.request as { routed: Schema.Json };
        w.net.loses = (op) => op._tag === "commit";
        expect(yield* s.remote.admit(typed.id, routed)).toEqual({ _tag: "pending" });
        w.net.loses = () => false;
        w.net.down = true;
        expect(yield* ask).toEqual(first);
        expect(yield* rowsOf(s)).toEqual([]);
        expect(yield* s.exec("stop --request r1")).toMatchObject(refused(words.none("r1")));
        expect(yield* w.project.sends).toHaveLength(1);
      }),
    ),
  depth,
);

// Fixed: the words are the requirement. Plant: change one word; show an ending twice; drop the lines when the connection is lost.
it.effect("W13 the room, request history and a one-line command say where a launch stands", () =>
  lab1(
    Effect.gen(function* () {
      const w = yield* waitingLab({ id: 5, word: 7, order: false });
      const s = yield* w.open();
      const terminal = () => screen({ run: s.run as never }, s.shell, w.path, true, 24);
      const shown = yield* terminal();
      const says = (line: string, text: string) =>
        Effect.gen(function* () {
          yield* shown.send(type(line), enter);
          yield* shown.see(text);
        });
      const own = (log: readonly string[]) =>
        log.flatMap((line) => /to you +· +(.*?)\s*$/u.exec(line)?.[1] ?? []);
      yield* shown.send(type(w.use), enter);
      yield* waitUntil(() => w.net.asked.some((op) => op._tag === "prepare"));
      w.net.down = true;
      yield* says(w.launch, words.connection("r1"));
      yield* says("stop --request r1", words.canceled("r1"));
      yield* says("stop --request r1", words.canceled("r1"));
      yield* says("stop --request r9", words.none("r9"));
      yield* says(w.launch, words.connection("r2"));
      w.net.down = false;
      yield* s.sync;
      yield* says("stop --request r2", words.left("r2"));
      w.net.down = true;
      yield* says("ci --nothing 1", words.connection("r3"));
      w.net.down = false;
      yield* s.sync;
      yield* TestClock.adjust("1 minute");
      yield* shown.see(words.invalid("r3"));
      yield* says("stop --request r3", words.ended("r3"));
      w.net.down = true;
      yield* says(w.launch, words.connection("r4"));
      const texts = [
        words.connection("r1"),
        words.canceled("r1"),
        words.canceled("r1"),
        words.none("r9"),
        words.connection("r2"),
        words.left("r2"),
        words.connection("r3"),
        words.invalid("r3"),
        words.ended("r3"),
        words.connection("r4"),
      ];
      expect(own(shown.log)).toEqual(texts);
      w.net.down = false;
      const next = yield* terminal();
      yield* next.see(words.connection("r4"));
      expect(own(next.log)).toEqual([words.connection("r4")]);
      expect(yield* s.history()).toEqual([
        words.canceled("r1"),
        words.invalid("r3"),
        words.history("r4"),
      ]);
    }),
  ),
);
