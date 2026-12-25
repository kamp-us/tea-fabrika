import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { STREAM } from "@kalfa/identity/ledger";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Context, Deferred, Effect, Fiber, Schedule, Schema, type Scope, Stream } from "effect";

import { released } from "./Confirmation.test-support.ts";
import { connect, type Link } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { joined } from "./JoinedPrompt.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { interrupt } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { everyPlace, interposed } from "./Removal.test-support.ts";
import { decisions, mailOf, setupOwner } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { stream as tree } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

// Fixed: each case opens a laptop's own files on disk. Every kind of line and every step it can be lost at is listed instead.
const draw = { id: 5, word: 7, order: false };
const lines = {
  pause: "pause @t7",
  resume: "resume @t7",
  input: "@t7 check --commit c1",
  edge: "@t7: progress -> @after.verify",
  disconnect: "disconnect @t7: progress -> @after.verify",
} as const;
type Kind = keyof typeof lines;
const kinds = Object.keys(lines) as Kind[];
/** `disconnect` looks no name up. It finds a saved connection by its words, so a name nobody holds is nothing to it. */
const named = kinds.filter((kind) => kind !== "disconnect");
const controls = (kind: Kind) => kind === "pause" || kind === "resume";
const offline = {
  _tag: "refused",
  fault: { code: "offline", explanation: "Offline · nothing sent" },
};
const missing = {
  code: "NoProcess",
  explanation: "No such job in this room. Check the name and try again.",
};

/** A joined laptop, whose person started two jobs in the room, `t7` and `after`. */
const room = Effect.gen(function* () {
  const j = yield* joined(draw);
  const { f, runner, calls, link } = j;
  const ask = Effect.provideService(SendDoor, calls.door);
  const open = (over = link) =>
    runner
      .fabsh({ remote: calls.join(over) })
      .prompt(f.path)
      .pipe(ask);
  const prompt = yield* open();
  yield* prompt.line("from /bin use ci").pipe(ask);
  for (const [n, alias] of ["t7", "after"].entries()) {
    yield* prompt.line(f.line(n, alias)).pipe(ask);
    yield* decisions(f.ledger, n + 1);
  }
  const rows = Effect.gen(function* () {
    const sends = yield* read(f.ledger, "os/sends");
    // The first two are the starts.
    return [...sends.slice(2), ...(yield* read(f.ledger, "os/controls"))];
  });
  const kept = Effect.gen(function* () {
    const all = ["os/outgoing", "os/outgoing-controls"].map((stream) => read(j.ledger, stream));
    return (yield* Effect.all(all)).flat().length;
  });
  // What the receiver does after a reconnect.
  const sync = routing({
    ledger: j.ledger,
    computer: { project: f.project, place },
    root: j.binding.issuer,
    programs: [],
    binding: j.binding,
    senders: [j.binding.sender],
  }).sync(link);
  /** Wait until the room has answered the connections typed so far. Only then can one be removed. */
  const wired = Effect.repeat(
    Effect.flatMap(Effect.orDie(Stream.runCollect(f.ledger.streams("os/connections/"))), (names) =>
      names.length ? Effect.orDie(read(f.ledger, names[0]!)) : Effect.succeed([]),
    ),
    { until: (rows) => rows.length > 0, schedule: Schedule.spaced("10 millis") },
  );
  return { ...j, ask, open, prompt, rows, kept, sync, wired };
});
type Room = Effect.Success<typeof room>;
// The first law of a file waits for the installed command to be built, which takes a busy machine half a minute.
const law = (name: string, body: (r: Room) => Effect.Effect<void, unknown, Scope.Scope>) =>
  it.live(
    name,
    () => Effect.flatMap(room, body).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    120_000,
  );

// Plant: look the name up in the laptop's own history.
law(
  "J3 a joined laptop's pause, resume, input and connection act once on the project, as its person",
  (r) =>
    Effect.gen(function* () {
      for (const [n, kind] of kinds.entries()) {
        if (kind === "disconnect") yield* r.wired;
        expect(yield* r.prompt.line(lines[kind]).pipe(r.ask), kind).toMatchObject({
          _tag: "accepted",
        });
        expect(yield* r.rows, kind).toHaveLength(n + 1);
      }
      expect((yield* read(r.f.ledger, "os/pauses")).map((row) => row.type)).toEqual([
        "pause",
        "resume",
      ]);
      for (const row of yield* r.rows)
        expect(row.metadata.identity).toEqual({ _tag: "stamped", senders: [r.binding.sender] });
      yield* r.f.received(1);
    }),
);

// Plants: give a step of a script its own answer, or a process in a closed room.
law(
  "J4 a name nobody holds and one this person may not see get one answer, and save nothing",
  (r) =>
    Effect.gen(function* () {
      const { f, rooms, host } = r;
      const t7 = (yield* rooms.local(f.room, "t7"))!;
      yield* f.add("public", "closed", "closed", "own");
      const hidden = {
        ...t7,
        to: { ...t7.to, room: "closed", name: "flow/x" as typeof t7.to.name },
      };
      const steps = { ...t7, to: { ...t7.to, name: "unnamed/x" as typeof t7.to.name } };
      const held = { hidden, step: steps };
      const project = yield* projectHost(f.ledger, f.installed.computer, f.root, rooms.programs, {
        rooms,
        options: { ...f.options, top: (name) => held[name as keyof typeof held] },
      });
      const link = {
        ...r.link,
        exchange: (op: Parameters<typeof host.exchange>[1]) => project.exchange(r.binding, op),
      };
      const prompt = yield* r.open(link);
      for (const name of ["nobody", "hidden", "step"])
        for (const kind of named) {
          const line = lines[kind].replace("@t7", "@" + name);
          const reply = yield* prompt.line(line).pipe(r.ask);
          expect(reply, line).toMatchObject({ _tag: "refused", fault: missing });
        }
      expect(yield* r.rows).toEqual([]);
      expect(yield* r.kept).toBe(2);
    }),
);

// Plant: find the name again at the second step, or leave the job's version out of what is checked.
law("J6 a line for a job that ended never reaches the next job of that name", (r) =>
  Effect.gen(function* () {
    const { f, rooms } = r;
    let count = 2;
    for (const kind of named) {
      const old = (yield* rooms.local(f.room, "t7"))!.to;
      const replace = Effect.gen(function* () {
        yield* r.prompt.line("@t7 finish").pipe(r.ask);
        yield* released(f.ledger, old.name);
        yield* r.prompt.line(f.line(9, "t7")).pipe(r.ask);
        yield* decisions(f.ledger, ++count);
      }).pipe(Effect.orDie);
      const second = controls(kind) ? "decideControl" : "commit";
      const prompt = yield* r.open({
        ...r.link,
        exchange: (op) =>
          Effect.andThen(op._tag === second ? replace : Effect.void, r.link.exchange(op)),
      });
      expect((yield* prompt.line(lines[kind]).pipe(r.ask))._tag, kind).toBe("refused");
      const next = (yield* rooms.local(f.room, "t7"))!.to;
      expect(next.id).not.toBe(old.id);
      const mail = yield* read(f.ledger, "inbox/" + next.name);
      const said = mail.map(mailOf).filter(({ to }) => to.id === next.id);
      expect(said.map(({ message }) => message)).not.toContainEqual(
        expect.objectContaining({ _tag: "check" }),
      );
    }
    expect(yield* read(f.ledger, "os/pauses")).toEqual([]);
  }),
);

for (const kind of kinds)
  // Plant: take a new send id, or bind the name again, when a line is tried again.
  law("J7 a lost request or reply brings back one receipt: " + kind, (r) =>
    Effect.gen(function* () {
      const [first, second] = controls(kind)
        ? (["prepareControl", "decideControl"] as const)
        : (["prepare", "commit"] as const);
      let total = 0;
      if (kind === "disconnect") {
        yield* r.prompt.line(lines.edge).pipe(r.ask);
        yield* r.wired;
        total++;
      }
      for (const after of [false, true]) {
        // Nothing has happened yet, so the person hears that and types again.
        const early = interrupt(r.link, first, after);
        expect(yield* (yield* r.open(early.link)).line(lines[kind]).pipe(r.ask)).toMatchObject(
          offline,
        );
        yield* r.sync;
        expect(yield* r.rows).toHaveLength(total);
        const late = interrupt(r.link, second, after);
        const prompt = yield* r.open(late.link);
        const key = delivery("again" + after);
        expect(yield* prompt.line(lines[kind], key).pipe(r.ask)).toEqual({ _tag: "pending" });
        expect(yield* r.rows).toHaveLength(total + Number(after));
        yield* r.sync;
        total++;
        const [saved] = (yield* r.rows).slice(-1);
        yield* r.sync;
        expect(yield* r.rows).toHaveLength(total);
        if (!controls(kind)) continue;
        const words = (kind === "pause" ? "Paused" : "Resumed") + " @t7.";
        const again = yield* r.open();
        const seen = yield* Effect.flatMap(again.display, (d) => d.notices).pipe(r.ask);
        expect(seen.map((row) => row.text).filter((text) => text === words)).toHaveLength(1);
        expect(saved).toBeDefined();
        // It is said once: a prompt opened later does not hear of it.
        const later = yield* r.open();
        const texts = yield* Effect.flatMap(later.display, (d) => d.notices).pipe(r.ask);
        expect(texts.map((row) => row.text)).not.toContain(words);
      }
    }),
  );

// Plants: say the words only for a lost reply; forget at once that a line had its own answer.
law("J7 an ordinary pause or resume is said once, also when the notices were read too early", (r) =>
  Effect.gen(function* () {
    const texts = (prompt: Effect.Success<ReturnType<typeof r.open>>) =>
      Effect.flatMap(prompt.display, (d) => d.notices).pipe(r.ask);
    for (const [kind, words] of [
      ["pause", "Paused @t7."],
      ["resume", "Resumed @t7."],
    ] as const)
      for (const early of [false, true])
        for (const name of ["t7", "nobody", "denied"]) {
          const decided = yield* Deferred.make<void>();
          const read = yield* Deferred.make<void>();
          const answered = yield* Deferred.make<void>();
          const prompt = yield* r.open({
            ...r.link,
            exchange: (op) =>
              Effect.gen(function* () {
                // The project has decided. The notices are read now, and their answer comes after the line's own.
                const decides = op._tag === "decideControl" || op._tag === "readControl";
                const reply =
                  name === "denied" && decides
                    ? ({
                        _tag: "controlReply",
                        reply: { _tag: "refused", reason: "denied" },
                      } as const)
                    : yield* r.link.exchange(op);
                if (early && op._tag === "decideControl") {
                  yield* Deferred.succeed(decided, undefined);
                  yield* Deferred.await(read);
                }
                if (early && op._tag === "readControl") {
                  yield* Deferred.succeed(read, undefined);
                  yield* Deferred.await(answered);
                }
                return reply;
              }),
          });
          const line = prompt
            .line(lines[kind].replace("t7", name === "nobody" ? name : "t7"))
            .pipe(r.ask);
          const run = yield* Effect.forkScoped(line);
          const racing = early && name !== "nobody";
          if (racing) yield* Deferred.await(decided);
          const seen = racing ? yield* Effect.forkScoped(texts(prompt)) : undefined;
          expect((yield* Fiber.join(run))._tag).toBe(name === "t7" ? "accepted" : "refused");
          yield* Deferred.succeed(answered, undefined);
          const first = seen ? yield* Fiber.join(seen) : [];
          const all = [...first, ...(yield* texts(prompt)), ...(yield* texts(prompt))];
          // The two starts before this went well, so they say nothing.
          const own = new Map(all.map((row) => [row.id, row.text]));
          expect([...own.values()], [kind, early, name].join(" ")).toEqual(
            name === "t7" ? [words] : [],
          );
        }
  }),
);

law("J3 a connection carries none of the prompt's imports, wherever they came from", (r) =>
  Effect.gen(function* () {
    const sent: unknown[] = [];
    const prompt = yield* r.open({
      ...r.link,
      exchange: (op) => {
        if (op._tag === "prepare") sent.push(op.line.choices);
        return r.link.exchange(op);
      },
    });
    for (const from of ["./x", "~/bin"]) {
      yield* prompt.line(`from ${from} use mine`).pipe(r.ask);
      for (const kind of ["edge", "input"] as const)
        expect(yield* prompt.line(lines[kind]).pipe(r.ask), from).toMatchObject({
          _tag: "accepted",
        });
    }
    expect(sent.slice(-4)).toEqual([[], [], [], []]);
  }),
);

// Plants: carry the list as a refusal; ask an old project in a way it cannot read.
law(
  "J9 disconnect alone reads the same on a joined laptop, and an older project refuses it in its plain words",
  (r) =>
    Effect.gen(function* () {
      const list = () => r.prompt.line("disconnect").pipe(r.ask);
      const text = "Nothing is connected in this room.";
      expect(yield* list()).toMatchObject({ _tag: "canceled", text });
      yield* r.prompt.line(lines.edge).pipe(r.ask);
      yield* r.wired;
      const opening = "Connected here. Type a line to remove its connection:\n";
      expect(yield* list()).toMatchObject({ _tag: "canceled", text: opening + lines.disconnect });
      const wrong = "disconnect @after: progress -> @t7.verify";
      expect(yield* r.prompt.line(wrong).pipe(r.ask)).toMatchObject({
        _tag: "refused",
        fault: {
          explanation:
            "not disconnected · no such connection here. To see them all, type disconnect",
        },
      });
      // A project from before the word reads the line as the start of a program and says no more than this.
      const old = yield* r.open({
        ...r.link,
        exchange: (op) =>
          op._tag === "prepare"
            ? Effect.succeed({ _tag: "failed", reason: "invalid" } as const)
            : r.link.exchange(op),
      });
      for (const line of ["disconnect", lines.disconnect])
        expect(yield* old.line(line).pipe(r.ask)).toMatchObject({
          _tag: "refused",
          fault: { explanation: "The project could not accept this line." },
        });
    }),
);

// Plants: say `pending` while the room is down; choose the connection when the line is tried again.
law(
  "J10 a disconnect typed on a laptop while the room is down is refused, and never removes a connection typed after it",
  (r) =>
    Effect.gen(function* () {
      const { f } = r;
      yield* r.prompt.line(lines.edge).pipe(r.ask);
      yield* r.wired;
      const [name] = yield* Stream.runCollect(f.ledger.streams("processes/rooms/"));
      const life = (yield* read(f.ledger, name!)).findLast(({ type }) => type === "started")!;
      const { pid } = Schema.decodeUnknownSync(Schema.Struct({ pid: Schema.String }))(life.body);
      const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.host]);
      yield* runner.append(name!, EntryId.make("down"), {
        type: "exited",
        body: { _tag: "exited", pid, reason: { _tag: "defect", class: "Error" }, down: true },
      });
      const key = delivery("early");
      const early = r.prompt.line(lines.disconnect, key).pipe(r.ask);
      const refused = {
        _tag: "refused",
        fault: {
          explanation: "not disconnected · the room is not ready. Type this again in a moment.",
        },
      };
      const first = yield* early;
      yield* runner.append(name!, EntryId.make("up"), {
        type: "started",
        body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(life.body), pid: "again" },
      });
      const [connections] = yield* Stream.runCollect(f.ledger.streams("os/connections/"));
      const rows = (count: number) =>
        Effect.repeat(read(f.ledger, connections!), {
          until: (all) => all.length >= count,
          schedule: Schedule.spaced("10 millis"),
        });
      for (const [i, line] of [lines.disconnect, lines.edge].entries()) {
        expect(yield* r.prompt.line(line).pipe(r.ask)).toMatchObject({ _tag: "accepted" });
        yield* rows(i + 2);
      }
      const again = yield* early;
      if (again._tag === "accepted") yield* rows(4);
      expect((yield* rows(3)).map(({ type }) => type)).toEqual(["decision", "removed", "decision"]);
      expect([first, again]).toMatchObject([refused, refused]);
    }),
);

// Plant: save the line on the laptop before the project has answered.
law("J8 a line typed offline is refused at once, and a reconnect sends nothing", (r) =>
  Effect.gen(function* () {
    const kept = yield* r.kept;
    for (const kind of kinds) {
      const off = interrupt(r.link, controls(kind) ? "prepareControl" : "prepare", false);
      expect(yield* (yield* r.open(off.link)).line(lines[kind]).pipe(r.ask)).toMatchObject(offline);
    }
    expect(yield* r.kept).toBe(kept);
    yield* r.sync;
    expect(yield* r.rows).toEqual([]);
  }),
);

const losses = [
  // The store asks again whether the laptop is still in, so one fault alone stays green here.
  ["pause", "its laptop"],
  // Plants: leave the room out of the check in `decidePause`, or in the send's own transaction.
  ["pause", "the room"],
  ["input", "the room"],
  ["edge", "the room"],
  ["disconnect", "the room"],
] as const;
/** The same project and lines, with a laptop in memory: this law opens one for every place on the way. */
const quick = Effect.fnUntraced(function* (
  kind: Kind,
  lost: (typeof losses)[number][1],
  at: number,
) {
  const f = yield* setupOwner(draw);
  const { p, prompt, rooms, run } = yield* f.memory();
  const options = { rooms, options: f.options };
  const { computer } = f.installed;
  const host = yield* projectHost(f.ledger, computer, f.root, rooms.programs, options);
  const { home, ledger } = yield* laptop(f.owner);
  const prepared = yield* home.prepare(f.project, f.owner, f.device);
  const binding = yield* host.register(prepared);
  const joinedLink = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
  const { remote } = routing({
    ledger,
    computer: { project: f.project, place },
    root: binding.issuer,
    binding,
    programs: [],
    senders: [binding.sender],
  });
  const starter = yield* prompt();
  for (const [n, alias] of ["t7", "after"].entries()) {
    yield* starter.line(f.line(n, alias));
    yield* decisions(f.ledger, n + 1);
  }
  // What the room holds before the line under test: two starts, and the connection it removes.
  let first = 2;
  if (kind === "disconnect") {
    yield* starter.line(lines.edge);
    first = 3;
    yield* Effect.repeat(
      Effect.andThen(Effect.yieldNow, Stream.runCollect(f.ledger.streams("os/connections/"))),
      { until: (names) => names.length > 0 },
    );
  }
  const saved = Effect.gen(function* () {
    const sends = (yield* read(f.ledger, "os/sends")).slice(first);
    return [...sends, ...(yield* read(f.ledger, "os/controls"))];
  });
  const revoked = Change.Revoked.make({ project: f.project, key: binding.sender.key });
  const step = interposed(
    f.ledger,
    at,
    lost === "the room"
      ? f.change({ _tag: "restricted", room: f.room })
      : f.submit(revoked, f.device),
  );
  const project = yield* projectHost(step.ledger, computer, f.root, rooms.programs, options);
  const link: Link = {
    ...joinedLink,
    exchange: (op) => project.exchange(binding, op),
  };
  const typed = yield* run(p.fabsh({ remote: remote(link) }).prompt(f.path));
  step.arm();
  const reply = yield* run(typed.line(lines[kind]));
  const past = step.past();
  yield* step.finish;
  const out = (yield* read(f.ledger, lost === "the room" ? tree : STREAM)).at(-1)!.position;
  const accepted = (yield* saved).filter((row) => JSON.stringify(row.body).includes('"accepted"'));
  for (const row of accepted) expect(row.position, "place " + at).toBeLessThan(out);
  if (!accepted.length) expect(reply._tag, "place " + at).not.toBe("accepted");
  return { past, count: accepted.length };
}, Effect.scoped);
for (const [kind, lost] of losses)
  it.effect(
    "J5 a person who loses " + lost + " on the way acts before that or not at all: " + kind,
    () =>
      Effect.gen(function* () {
        const seen = new Set<number>();
        yield* everyPlace((at) =>
          Effect.map(quick(kind, lost, at), ({ past, count }) => {
            seen.add(count);
            return past;
          }),
        );
        expect([...seen].sort()).toEqual([0, 1]);
      }),
  );

/** Types one line at an open prompt and waits until its receipt is saved. It answers with the id of the input. */
const typed = Effect.fnUntraced(function* (
  r: Room,
  tab: Effect.Success<ReturnType<typeof screen>>,
  line: string,
) {
  const before = (yield* read(r.f.ledger, "os/sends")).length;
  yield* tab.send(type(line), enter);
  const rows = yield* Effect.repeat(read(r.f.ledger, "os/sends"), {
    until: (rows) => rows.length > before,
    schedule: Schedule.spaced("10 millis"),
  });
  const { send } = Schema.decodeUnknownSync(
    Schema.Struct({ send: Schema.Struct({ local: Schema.String }) }),
  )(rows.at(-1)!.body);
  return send;
});
const terminal = (r: Room) =>
  screen({ run: r.ask }, r.runner.fabsh({ remote: r.calls.join(r.link) }), r.f.path);

// Plants: leave out good results in the project's own prompts only; leave them out only when a prompt opens; leave out the refusal too.
law(
  "J12 a laptop's prompt, open or opened again, shows a job's own rows and each refusal, and says nothing of how an input went that went well",
  (r) =>
    Effect.gen(function* () {
      const seen = (log: readonly string[]) => log.filter((line) => line.includes("Your input"));
      const bad: string[] = [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const tab = yield* terminal(r);
          for (const words of ["note", "publish"]) {
            yield* typed(r, tab, "@t7 check --commit " + words);
            yield* tab.see(words === "note" ? "noted" : "failed job-words");
          }
          // Two failures are two rows. A look that tells them has told all that went before.
          for (let n = 0; n < 2; n++) {
            const { local } = yield* typed(r, tab, "@t7 refuse");
            bad.push("Your input " + local + " was refused.");
            yield* tab.see(bad[n]!);
          }
          expect(seen(tab.log)).toHaveLength(2);
          for (const text of bad) expect(tab.log.join("\n")).toContain(text);
        }),
      );
      const again = yield* terminal(r);
      yield* again.see(bad[1]!);
      const all = again.log.join("\n");
      for (const text of ["noted", "failed job-words", ...bad]) expect(all).toContain(text);
      expect(seen(again.log)).toHaveLength(2);
    }),
);

// Plant: say first that the input went well. The prompt shows one id once, so the refusal never comes.
law(
  "J13 an input that went well and is set aside later says at the open prompt that it was refused",
  (r) =>
    Effect.gen(function* () {
      const { f, rooms } = r;
      const tab = yield* terminal(r);
      const first = yield* typed(r, tab, "@t7 check --commit note");
      yield* tab.see("noted");
      // This refusal is told by a look that came after the first input's good end.
      const { local } = yield* typed(r, tab, "@t7 refuse");
      yield* tab.see("Your input " + local + " was refused.");
      const { to } = (yield* rooms.local(f.room, "t7"))!;
      const mail = yield* read(f.ledger, "inbox/" + to.name);
      const entry = mail.find((row) => mailOf(row).send.local === first.local)!;
      const { runner } = yield* stamped(Context.make(Ledger, f.ledger), f.chain);
      const { computer } = f.installed;
      const p = commands(runner, computer, f.chain, rooms.programs, f.root, undefined, rooms);
      yield* p.scripts.setAside(to, Program.DeliveryId.make(entry.id));
      yield* tab.see("Your input " + first.local + " was refused.");
    }),
);

// Plants: show a line only when its job answered; add `was answered`; leave the line's own row out of what My
// requests knows it by.
law(
  "T1 T5 T7 a laptop's prompt shows each line its person typed to a job, above what the job says, open or opened again",
  (r) =>
    Effect.gen(function* () {
      const quiet = "@after check --commit c1";
      const note = "@t7 check --commit note";
      const refused = "@t7 refuse";
      const nobody = "@nobody check --commit x";
      /** The lines and what came of them, in the order of the screen, without their times. */
      const seen = (log: readonly string[]) =>
        log.flatMap((line) => {
          const text = line.replace(/^\s*\d\d:\d\d\s+/u, "").trim();
          const mark = [quiet, note, refused, nobody].find((typed) => text.endsWith(">  " + typed));
          if (mark) return [mark];
          if (text.endsWith("noted")) return ["noted"];
          return text.includes("Your input") ? [text.replace(/^.*Your input \S+/u, "input")] : [];
        });
      const said = [quiet, note, "noted", note, "noted", refused, "input was refused."];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const tab = yield* terminal(r);
          yield* typed(r, tab, quiet);
          for (const line of [note, note]) {
            yield* typed(r, tab, line);
            yield* tab.see("noted");
          }
          yield* typed(r, tab, refused);
          yield* tab.see("was refused.");
          yield* tab.send(type(nobody), enter);
          yield* tab.see("No such job");
          // Ended by its own key, so that no request of it is cut off on the one connection.
          yield* tab.end;
          yield* Fiber.join(tab.fiber);
          expect(seen(tab.log)).toEqual([...said, nobody]);
        }),
      );
      const again = yield* terminal(r);
      yield* again.see("was refused.");
      // The line that was refused at Enter is saved nowhere.
      expect(seen(again.log)).toEqual(said);
      // Look-back holds the row of the line, and the line can be used again.
      yield* again.send(key("pageup"), type("r"));
      yield* again.see("> " + refused);
      expect((yield* r.rows).length).toBe(4);
    }),
);

/** Every row of a job in what the project sent, however deep. */
const Sent = Schema.Struct({
  source: Schema.String,
  occurrence: Schema.String,
  text: Schema.String,
  job: Schema.Struct({ id: Schema.String, starter: Schema.String }),
});
const sent = (value: unknown): (typeof Sent.Type)[] =>
  Schema.is(Sent)(value)
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(sent)
      : [];

// Plant: let a job's row take its occurrence from the words of the program.
law(
  "T9 a job that this very person started draws no line in their name, whatever its words and its keys are",
  (r) =>
    Effect.gen(function* () {
      const note = "@t7 check --commit note";
      const tell = "@t7 check --commit tell";
      const rows = new Map<string, typeof Sent.Type>();
      const link: Link = {
        ...r.link,
        exchange: (op) =>
          Effect.tap(r.link.exchange(op), (reply) =>
            Effect.sync(() => {
              for (const row of sent(reply)) rows.set(row.occurrence, row);
            }),
          ),
      };
      const tab = yield* screen(
        { run: r.ask },
        r.runner.fabsh({ remote: r.calls.join(link) }),
        r.f.path,
      );
      yield* typed(r, tab, note);
      yield* tab.see("noted");
      // The very key of a real line, as the job could learn it.
      const real = "typed:" + (yield* read(r.f.ledger, "os/sends")).at(-1)!.id;
      const at = 7;
      r.f.telling.push(
        { _tag: "notice", at, text: real },
        { _tag: "notice", at, text: note },
        { _tag: "step", at, result: "passed", text: real },
        { _tag: "question", at, question: real, text: ">  " + note },
        { _tag: "notice", at, text: "that is all" },
      );
      yield* typed(r, tab, tell);
      yield* tab.see("that is all");
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      const told = [...rows.values()];
      const mine = told.filter(({ occurrence }) => occurrence.startsWith("typed"));
      expect(mine.map(({ text }) => text)).toEqual([note, tell]);
      expect(mine[0]!.occurrence).toBe(real);
      const said = told.filter(
        ({ source, job }) => source === job.id && !mine.some((m) => m.source === source),
      );
      // The job is this person's own, and it did say the words.
      expect(new Set(said.map(({ job }) => job.starter))).toEqual(new Set([mine[0]!.job.starter]));
      expect(said.filter(({ text }) => text === real).length).toBeGreaterThanOrEqual(2);
      // The sign stands after the time and the name.
      const drawn = tab.log.flatMap((line) => /\d\d:\d\d\s+\S+\s+>  (.*)$/u.exec(line)?.[1] ?? []);
      expect(drawn).toEqual([note, tell]);
    }),
);
