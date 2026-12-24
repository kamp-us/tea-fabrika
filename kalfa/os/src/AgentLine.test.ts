// Ticket 4387: what a person types at a joined prompt about their own agents, and what they read. The laptop, its prompt
// and the project's gateway are the real ones. The desk is a stand-in, and so is the wire.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { read } from "@kalfa/fabsh";
import { AgentId, Change, HumanId, ProjectId, Sender, Signed } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Schema, Stream } from "effect";

import { standIn } from "./AgentDesk.test-support.ts";
import { roomAgents } from "./AgentLine.ts";
import type { Fabsh } from "./Fabsh.ts";
import { joined } from "./JoinedPrompt.test-support.ts";
import { type ConnectionFailed, failed } from "./ProjectFile.ts";
import type { Operation, Outcome } from "./RoutingLedger.ts";
import { enter, key as press, screen, type as typing } from "./Terminal.test-support.ts";
import { key as keyOf } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

type Remote = NonNullable<Fabsh["remote"]>;
type Reply = Effect.Success<ReturnType<Remote["prepare"]>>;
const noJob = "No such job in this room. Check the name and try again.";
/** What a person reads from one answer. */
const wordsOf = (reply: Reply) =>
  reply._tag === "refused"
    ? [reply.fault.explanation]
    : reply._tag === "confirmationRequired" && reply.question
      ? [...reply.question.details, reply.question.line]
      : reply._tag === "local"
        ? (reply.said ?? [])
        : [];

/** A joined laptop with agents on its prompts, over a project whose desk is a stand-in. */
const seat = Effect.fnUntraced(function* (draw: Parameters<typeof joined>[0]) {
  /** While it is set, no room of the project gets past the first thing it saves of a line, so it starts no job. */
  let held: Deferred.Deferred<void> | undefined;
  const at = yield* joined(draw, undefined, (ledger) => ({
    ...ledger,
    append: (stream, id, entry, options) =>
      Effect.andThen(
        Effect.suspend(() =>
          held && stream.startsWith("journal/rooms/") ? Deferred.await(held) : Effect.void,
        ),
        ledger.append(stream, id, entry, options),
      ),
  }));
  /** Holds every line that a room accepts from now on, until the answer runs. */
  const hold = Effect.map(Deferred.make<void>(), (gate) => {
    held = gate;
    return Effect.suspend(() => {
      held = undefined;
      return Deferred.succeed(gate, undefined);
    });
  });
  const { f, host, prepared, link, runner, calls } = at;
  const desk = standIn();
  yield* host.installAgents(desk.desk);
  const asked: Operation[] = [];
  /** What each answer of the project waits for on its way back, so that a test can be a slow network, or lose an answer. */
  const back: { wait: (op: Operation) => Effect.Effect<void, ConnectionFailed> } = {
    wait: () => Effect.void,
  };
  const watched = {
    ...link,
    exchange: (op: Operation) => {
      asked.push(op);
      return Effect.tap(link.exchange(op), () => back.wait(op));
    },
  };
  const own = roomAgents({
    project: f.project,
    author: prepared.author,
    device: Effect.succeed(f.device),
    ask: watched.exchange,
  });
  const run = Effect.provideService(SendDoor, calls.door);
  const open = Effect.fnUntraced(function* (path = f.path) {
    const remote = own(link, watched, calls.join(watched));
    const prompt = yield* runner.fabsh({ remote }).prompt(path).pipe(run);
    const { pin } = yield* prompt.display.pipe(run);
    const type = Effect.fnUntraced(function* (line: string) {
      const reply = yield* prompt.line(line).pipe(run);
      return { reply, words: wordsOf(reply) };
    });
    return { type, pin, remote };
  });
  const present = Effect.map(f.members.view, (view) =>
    view._tag === "Some" ? view.value.agentsFor(f.owner).map(({ id }) => id) : [],
  );
  const agent = Effect.fnUntraced(function* (name: string) {
    const view = yield* f.members.view;
    return view._tag === "Some"
      ? view.value.agentsFor(f.owner).find((one) => one.name === name)?.id
      : undefined;
  });
  return { ...at, desk, asked, back, open, present, agent, run, hold };
});
/** The room gets no row of the line, so the reply has to say it all to this prompt. */
const told = (...said: readonly string[]) => ({ reply: { _tag: "local", said }, words: said });
const line = (name: string) => "summon agent --harness claude_code --model m as " + name;
const until = <A, E, R>(effect: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  Effect.repeat(Effect.andThen(Effect.sleep("2 millis"), effect), {
    until: (a) => done(a),
    times: 2_000,
  });
const draws = { id: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })) };

// The whole table, for both words. Each cell has its own name. That a job of any earlier start of the room's flow counts is in AgentDesk.test.ts.
it.live.prop(
  "S9 `stop` ends an agent only when the room had no such job, or as the answer to a question about that agent",
  { ...draws, actions: Arbitrary.schema(Schema.Literals(["stop", "kill"])) },
  ({ id, actions: how }) =>
    Effect.gen(function* () {
      const at = yield* seat({ id, word: 7, order: false });
      const { f, rooms } = at;
      const { type, remote, pin } = yield* at.open();
      const second = yield* at.open();
      yield* type("from /bin use ci");
      const other = how === "stop" ? "kill" : "stop";
      const no = { reply: { _tag: "refused", fault: { code: "NoProcess" } }, words: [noJob] };
      const summon = Effect.fnUntraced(function* (name: string) {
        expect(yield* type(line(name))).toEqual(told(...runLines(name, f.owner, model)));
        return (yield* at.agent(name))!;
      });
      const accepted = (name: string) =>
        Effect.map(type(f.line(id, name)), ({ reply }) => expect(reply._tag).toBe("accepted"));
      const started = Effect.fnUntraced(function* (name: string) {
        // The room can't say yet while it is still making the job's place. If it never can, what comes next fails.
        const found = Effect.orElseSucceed(rooms.local(f.room, name), () => undefined);
        yield* until(found, (job) => job !== undefined);
      });
      /** Starts a job of this name in the room. */
      const job = (name: string) => Effect.andThen(accepted(name), started(name));
      const ended = Effect.fnUntraced(function* (name: string) {
        yield* job(name);
        const asked = yield* type("kill @" + name);
        expect(asked.reply).toMatchObject({ _tag: "confirmationRequired" });
        yield* type("kill @" + name + " --yes");
        // It is over once the room answers that it has no such job.
        yield* until(type("pause @" + name), ({ words }) => words.includes(noJob));
      });

      // This room never had such a job.
      const never = "never";
      const first = yield* summon(never);
      expect(yield* type(`${how} @${never} --yes`)).toMatchObject(no);
      expect(yield* at.present).toContain(first);
      expect(yield* type(`${how} @${never}`)).toEqual(told(never + " stopped by you"));
      expect(yield* at.present).not.toContain(first);
      expect(yield* type(`${how} @${never}`)).toMatchObject(no);

      // The job runs: the word means the job, and the agent of its name is not touched.
      const runs = "runs";
      const beside = yield* summon(runs);
      yield* job(runs);
      const { reply } = yield* type(`${how} @${runs}`);
      expect(reply).toMatchObject({ _tag: "confirmationRequired" });
      expect(JSON.stringify(reply)).not.toContain("agent:");
      yield* type(`${how} @${runs} --yes`);
      expect(yield* at.present).toContain(beside);

      // The job's line is accepted and its start is not saved: nobody can tell yet, so nothing ends. Another name's agent can go.
      const soon = "soon";
      const waits = yield* summon(soon);
      const quiet = "quiet";
      yield* summon(quiet);
      const release = yield* at.hold;
      yield* accepted(soon);
      expect((yield* type(`${how} @${soon}`)).words).toEqual(lost);
      expect(yield* at.present).toContain(waits);
      expect(yield* type(`${how} @${quiet}`)).toEqual(told(quiet + " stopped by you"));
      yield* release;
      yield* started(soon);
      const now = yield* type(`${how} @${soon}`);
      expect(now.reply).toMatchObject({ _tag: "confirmationRequired" });
      expect(JSON.stringify(now.reply)).not.toContain("agent:");
      expect(yield* at.present).toContain(waits);

      // The job is over. A late answer to it never ends the agent, and a plain word asks.
      const over = "over";
      const kept = yield* summon(over);
      yield* ended(over);
      expect(yield* type(`${how} @${over} --yes`)).toMatchObject(no);
      const question = {
        reply: { _tag: "confirmationRequired", question: { id: "agent:" + kept } },
        words: [
          `@${over} is your agent, not a job in this room.`,
          "This ends it for good.",
          `${how} @${over} --yes`,
        ],
      };
      expect(yield* type(`${how} @${over}`)).toMatchObject(question);
      // The question stays on the screen until it is answered.
      const open = yield* remote.confirmations!(pin).pipe(at.run);
      expect(open).toContainEqual(expect.objectContaining({ id: "agent:" + kept }));
      // Neither the other word nor another prompt was asked it.
      expect(yield* type(`${other} @${over} --yes`)).toMatchObject(no);
      expect(yield* second.type(`${how} @${over} --yes`)).toMatchObject(no);
      expect(yield* at.present).toContain(kept);
      expect(yield* type(`${how} @${over} --yes`)).toEqual(told(over + " stopped by you"));
      expect(yield* at.present).not.toContain(kept);

      // The name went to a new agent before the answer came.
      const old = yield* summon(over);
      expect((yield* type(`${how} @${over}`)).reply._tag).toBe("confirmationRequired");
      yield* second.type(`${how} @${over}`);
      yield* second.type(`${how} @${over} --yes`);
      expect(yield* at.present).not.toContain(old);
      expect(yield* second.type(line(over))).toEqual(told(...runLines(over, f.owner, model)));
      const fresh = (yield* at.agent(over))!;
      expect(fresh).not.toBe(old);
      expect(yield* type(`${how} @${over} --yes`)).toMatchObject(no);
      expect(yield* at.present).toContain(fresh);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) }, timeout: 60_000 },
);

/** What a person can see: the bytes that the prompt wrote, on a terminal of this size. It knows nothing else. */
const glass = (columns: number, height: number) => {
  let rows = [""];
  let x = 0;
  let y = 0;
  const down = () => {
    x = 0;
    y++;
    rows[y] ??= "";
  };
  return {
    /** Another size moves every row, so nothing is known to be there in full until it is drawn again. */
    resize: (nextColumns: number, nextHeight: number) => {
      [columns, height, rows, x, y] = [nextColumns, nextHeight, [""], 0, 0];
    },
    write: (bytes: string) => {
      for (const token of bytes.match(/\p{Cc}\[[\d;?]*[a-z]|\p{Cc}|\P{Cc}/giu) ?? []) {
        const n = Number(token.slice(2, -1)) || 1;
        if (token === "\r") x = 0;
        else if (token === "\n") down();
        else if (token.startsWith("\x1b[")) {
          if (token.endsWith("A")) y = Math.max(0, y - n);
          if (token.endsWith("C")) x += n;
          if (token.endsWith("D")) x = Math.max(0, x - n);
          if (token.endsWith("J")) rows = [...rows.slice(0, y), rows[y]!.slice(0, x)];
        } else {
          if (x >= columns) down();
          rows[y] = rows[y]!.padEnd(x).slice(0, x) + token + rows[y]!.slice(x + 1);
          x++;
        }
      }
    },
    rows: () => rows.slice(-height).map((row) => row.trimEnd()),
  };
};
const enders = ["stop", "kill"] as const;
/** Holds one moment open: `reached` once it came, and it goes on after `release`. */
const gate = Effect.gen(function* () {
  const came = yield* Deferred.make<void>();
  const open = yield* Deferred.make<void>();
  return {
    pass: Effect.andThen(Deferred.succeed(came, undefined), Deferred.await(open)),
    reached: Deferred.await(came),
    release: Deferred.succeed(open, undefined),
  };
});
type Gate = Effect.Success<typeof gate>;

/** One prompt, what its person sees of it, and whether each end of an agent came from an Enter under its whole question. */
const watchedPrompt = Effect.fnUntraced(function* (
  at: Effect.Success<ReturnType<typeof seat>>,
  word: (typeof enders)[number],
  names: readonly string[],
  interactive = true,
) {
  const seen = glass(100, 16);
  let frame: { readonly part: string; readonly gate: Gate } | undefined;
  const { remote } = yield* at.open();
  const s = yield* screen(
    at,
    { prompt: (path) => at.runner.fabsh({ remote }).prompt(path) },
    at.f.path,
    interactive,
    16,
    // Bytes count as shown once their write is over.
    (bytes) =>
      Effect.gen(function* () {
        if (frame && bytes.includes(frame.part)) {
          const { pass } = frame.gate;
          frame = undefined;
          yield* pass;
        }
        seen.write(bytes);
      }),
  );
  /** The line in the prompt, which is the last row. */
  const draft = () => /^\S*>(?: (.*))?$/u.exec(seen.rows().at(-1)!)?.at(1) ?? "";
  const ask = (name: string) => `${word} @${name}`;
  const yes = (name: string) => ask(name) + " --yes";
  /** All of the question about this agent is there: its two lines and its marked row. Rows of other questions may stand between. */
  const asks = (name: string) => {
    const rows = seen.rows();
    const first = rows.findIndex((one) =>
      one.includes(`@${name} is your agent, not a job in this room.`),
    );
    return (
      first >= 0 &&
      rows[first + 1]!.includes("This ends it for good.") &&
      rows.slice(first + 2).includes("? Tab  " + yes(name))
    );
  };
  /** Whatever is on its way inside the prompt has settled before each look. */
  const wait = Effect.fnUntraced(function* (what: string, done: () => boolean) {
    yield* until(Effect.map(s.latest, done), (is) => is);
    if (!done()) return yield* Effect.die(`never came: ${what}\n${seen.rows().join("\n")}`);
  });
  let underneath: readonly string[] = [];
  let fences = 0;
  const ends: { readonly name: string | undefined; readonly shown: boolean }[] = [];
  const ids = new Map<string, string>();
  for (const name of names) ids.set((yield* at.agent(name))!, name);
  at.desk.hooks.before = Effect.sync(() => {
    const { what, ask } = at.desk.calls.at(-1)!;
    const name = ids.get(ask.id!);
    if (what !== "summon") ends.push({ name, shown: underneath.includes(name!) });
  });
  const send = s.send;
  /** Keys with the Enter that may end an agent. What is on the screen now is what it was pressed under. */
  const answers = (...keys: Parameters<typeof send>) =>
    Effect.suspend(() => {
      underneath = names.filter(asks);
      return send(...keys);
    });
  const live = Effect.map(at.present, (present) =>
    [...ids].flatMap(([id, name]) => (present.some((one) => one === id) ? [name] : [])),
  );
  return {
    ...s,
    seen,
    ask,
    yes,
    draft,
    asks,
    wait,
    answers,
    ends,
    live,
    resize: (columns: number, height: number) =>
      Effect.suspend(() => {
        seen.resize(columns, height);
        return s.resize(columns, height);
      }),
    shown: (name: string) => wait("the question about " + name, () => asks(name)),
    /** Asks to end a job, and waits for the question about it. */
    drawn: (name: string) =>
      Effect.andThen(
        send(typing(ask(name)), enter),
        wait("the question", () => seen.rows().includes("? Tab  " + yes(name))),
      ),
    /**
     * Types this, and presses Enter until the prompt sends the answer. While it looks again at its questions it takes no
     * `--yes` and keeps the line, as after any news from the room.
     */
    enters: Effect.fnUntraced(function* (text: string, name: string) {
      const from = at.asked.length;
      const sent = () =>
        at.asked
          .slice(from)
          .some((op) => op._tag === "prepareControl" && op.source.trim() === yes(name));
      yield* send(typing(text), enter);
      yield* until(
        Effect.tap(Effect.map(s.latest, sent), (is) => (is ? Effect.void : send(enter))),
        (is) => is,
      );
      if (!sent()) return yield* Effect.die("never sent: " + yes(name));
    }),
    /**
     * The question about this job left the prompt for good, and is not only off the screen for a moment. At each look the
     * prompt asks the project again about every question it still has. Two looks in a row did not ask about this one.
     */
    gone: Effect.fnUntraced(function* (name: string) {
      let without = 0;
      yield* until(
        Effect.gen(function* () {
          const from = at.asked.length;
          const since = () => at.asked.slice(from);
          yield* s.wake();
          yield* wait("the next look", () => since().some(({ _tag }) => _tag === "followJobs"));
          const again = since().some(
            (op) => op._tag === "prepareControl" && op.source === ask(name),
          );
          without = again ? 0 : without + 1;
        }),
        () => without === 2,
      );
      yield* wait("the question to go", () => !seen.rows().some((one) => one.startsWith("? ")));
    }),
    /** Holds back what the project answers when it is first asked to end this name. */
    holdReply: (name: string) =>
      Effect.tap(gate, ({ pass }) =>
        Effect.sync(() => {
          at.back.wait = (op) => {
            if (op._tag !== "prepareControl" || op.source !== ask(name)) return Effect.void;
            at.back.wait = () => Effect.void;
            return pass;
          };
        }),
      ),
    /** The project hears this line and its answer never comes back. */
    loseReply: (source: string) =>
      Effect.sync(() => {
        at.back.wait = (op) => {
          if (op._tag !== "prepareControl" || op.source !== source) return Effect.void;
          at.back.wait = () => Effect.void;
          return Effect.fail(failed("temporary")());
        };
      }),
    /** Holds back the next frame, or the next one with this in it, as a slow terminal does. */
    holdFrame: (part = "") =>
      Effect.tap(gate, (one) =>
        Effect.sync(() => {
          frame = { part, gate: one };
        }),
      ),
    /** Every key before this one was handled: a mark typed after them is in the prompt. It is taken out again. */
    handled: Effect.gen(function* () {
      yield* send(typing("="));
      yield* wait("the mark", () => draft().endsWith("="));
      yield* send(press("backspace"));
      yield* wait("the mark to go", () => !draft().endsWith("="));
    }),
    /** Every line before this one was answered. The prompt sends its lines one at a time. */
    answered: Effect.gen(function* () {
      const last = "pause @nobody" + ++fences;
      yield* send(typing(last), enter);
      yield* wait("the last answer", () => {
        const rows = seen.rows();
        const own = rows.findLastIndex((one) => one.endsWith(last));
        return own >= 0 && !!rows[own + 1]?.endsWith(noJob);
      });
    }),
  };
});
type Ui = Effect.Success<ReturnType<typeof watchedPrompt>>;

/** Each way to send a `--yes`, on a prompt of its own. The first agent and the second had a job of their name once. */
const plays: Record<
  string,
  (ui: Ui, over: string, other: string) => Effect.Effect<string, unknown, never>
> = {
  "both lines in one burst": Effect.fnUntraced(function* (ui, over) {
    const reply = yield* ui.holdReply(over);
    yield* ui.answers(typing(ui.ask(over)), enter, typing(ui.yes(over)), enter);
    yield* reply.reached;
    yield* ui.handled;
    yield* reply.release;
    return over;
  }),
  "before the reply": Effect.fnUntraced(function* (ui, over) {
    const reply = yield* ui.holdReply(over);
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* reply.reached;
    yield* ui.answers(typing(ui.yes(over)), enter);
    yield* ui.handled;
    yield* reply.release;
    return over;
  }),
  "after the reply and before its frame": Effect.fnUntraced(function* (ui, over) {
    const reply = yield* ui.holdReply(over);
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* reply.reached;
    yield* ui.handled;
    const frame = yield* ui.holdFrame("? Tab  ");
    yield* reply.release;
    yield* frame.reached;
    yield* ui.answers(typing(ui.yes(over)), enter);
    yield* ui.latest;
    yield* frame.release;
    yield* ui.handled;
    expect(ui.draft()).toBe(ui.yes(over));
    return over;
  }),
  "after the question is there": Effect.fnUntraced(function* (ui, over) {
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* ui.shown(over);
    yield* ui.send(typing(ui.yes(over)));
    yield* ui.wait("the typed line", () => ui.draft() === ui.yes(over));
    return over;
  }),
  "for another agent, never asked about": Effect.fnUntraced(function* (ui, over, other) {
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* ui.shown(over);
    yield* ui.answers(typing(ui.yes(other)), enter);
    yield* ui.answered;
    expect(yield* ui.live).toEqual([over, other]);
    yield* ui.send(typing(ui.ask(other)), enter);
    return other;
  }),
  "for another agent, asked about in the same burst": Effect.fnUntraced(
    function* (ui, over, other) {
      yield* ui.send(typing(ui.ask(over)), enter);
      yield* ui.shown(over);
      const reply = yield* ui.holdReply(other);
      yield* ui.answers(typing(ui.ask(other)), enter, typing(ui.yes(other)), enter);
      yield* reply.reached;
      yield* ui.latest;
      yield* reply.release;
      yield* ui.handled;
      return other;
    },
  ),
  "after a new size, before the question is there": Effect.fnUntraced(function* (ui, over) {
    const reply = yield* ui.holdReply(over);
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* reply.reached;
    yield* ui.send(typing(ui.yes(over)));
    yield* ui.wait("the typed line", () => ui.draft() === ui.yes(over));
    yield* ui.resize(90, 14);
    yield* ui.answers(enter);
    yield* ui.handled;
    yield* reply.release;
    return over;
  }),
  "after a new size, with the question of the old one": Effect.fnUntraced(function* (ui, over) {
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* ui.shown(over);
    yield* ui.send(typing(ui.yes(over)));
    yield* ui.wait("the typed line", () => ui.draft() === ui.yes(over));
    const frame = yield* ui.holdFrame();
    yield* ui.resize(90, 14);
    yield* frame.reached;
    yield* ui.latest;
    yield* ui.answers(enter);
    yield* ui.latest;
    yield* frame.release;
    yield* ui.handled;
    expect(ui.draft()).toBe(ui.yes(over));
    return over;
  }),
  "after a new size, while the screen still writes the frame before it": Effect.fnUntraced(
    function* (ui, over) {
      yield* ui.send(typing(ui.ask(over)), enter);
      yield* ui.shown(over);
      const frame = yield* ui.holdFrame();
      yield* ui.send(typing(ui.yes(over)));
      yield* frame.reached;
      yield* ui.resize(90, 14);
      yield* ui.latest;
      yield* ui.answers(enter);
      yield* ui.latest;
      yield* frame.release;
      yield* ui.handled;
      expect(ui.draft()).toBe(ui.yes(over));
      return over;
    },
  ),
  "with Tab, after the question is there": Effect.fnUntraced(function* (ui, over) {
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* ui.shown(over);
    yield* ui.send(press("tab"));
    yield* ui.wait("the filled line", () => ui.draft() === ui.yes(over));
    return over;
  }),
  "with Tab, before the reply": Effect.fnUntraced(function* (ui, over) {
    const reply = yield* ui.holdReply(over);
    yield* ui.send(typing(ui.ask(over)), enter);
    yield* reply.reached;
    yield* ui.answers(press("tab"), enter);
    yield* ui.handled;
    expect(ui.draft()).toBe("");
    yield* reply.release;
    return over;
  }),
};

/** A project where each of these names once was a job of the room, and that job is over. */
const scene = Effect.fnUntraced(function* (id: number, past: readonly string[]) {
  const at = yield* seat({ id, word: 7, order: false });
  const { type } = yield* at.open();
  yield* type("from /bin use ci");
  const summon = Effect.fnUntraced(function* (name: string) {
    if (!(yield* at.agent(name)))
      expect((yield* type(line(name))).words).toEqual(runLines(name, at.f.owner, model));
  });
  const job = Effect.fnUntraced(function* (name: string) {
    yield* type(at.f.line(id, name));
    const found = Effect.orElseSucceed(at.rooms.local(at.f.room, name), () => undefined);
    expect(yield* until(found, (one) => one !== undefined)).toBeDefined();
  });
  /** The room answers that it has no such job any more. */
  const over = Effect.fnUntraced(function* (name: string) {
    yield* until(type("pause @" + name), ({ words }) => words.includes(noJob));
    expect((yield* type("pause @" + name)).words).toEqual([noJob]);
  });
  for (const name of past) {
    yield* job(name);
    yield* type("kill @" + name);
    yield* type(`kill @${name} --yes`);
    yield* over(name);
  }
  return { at, type, summon, job, over };
});
const S15 = "S15 a `--yes` ends an agent only when its whole question was there at that Enter: ";
const names = {
  ...draws,
  tail: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{0,8}$/u))),
};
const often = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) }, timeout: 60_000 };

for (const [when, play] of Object.entries(plays))
  it.live.prop(
    S15 + when,
    names,
    ({ id, tail }) =>
      Effect.gen(function* () {
        const both = ["over" + tail, "other" + tail] as const;
        const { at, summon } = yield* scene(id, both);
        for (const word of enders) {
          yield* Effect.forEach(both, summon);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const ui = yield* watchedPrompt(at, word, both);
              const name = yield* play(ui, ...both);
              // Whatever was sent too early is answered by now, and it ended nobody.
              if (!ui.draft()) yield* ui.answered;
              expect(ui.ends).toEqual([]);
              expect(yield* ui.live).toEqual(both);
              // The question comes, and a plain answer to it ends that agent alone, once.
              if (!ui.draft()) yield* ui.send(typing(ui.yes(name)));
              yield* ui.wait("the line", () => ui.draft() === ui.yes(name));
              yield* ui.shown(name);
              yield* ui.answers(enter);
              yield* ui.wait("the end of " + name, () =>
                ui.seen.rows().some((one) => one.endsWith(name + " stopped by you")),
              );
              expect(ui.ends).toEqual([{ name, shown: true }]);
              expect(yield* ui.live).toEqual(both.filter((one) => one !== name));
              yield* ui.end;
              yield* Fiber.join(ui.fiber);
            }),
          );
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    often,
  );

it.live.prop(
  S15 + "over a pipe, both lines in one burst",
  names,
  ({ id, tail }) =>
    Effect.gen(function* () {
      const name = "over" + tail;
      const { at, summon } = yield* scene(id, [name]);
      yield* summon(name);
      for (const word of enders)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ui = yield* watchedPrompt(at, word, [name], false);
            const reply = yield* ui.holdReply(name);
            yield* ui.answers(typing(ui.ask(name)), enter, typing(ui.yes(name)), enter);
            yield* reply.reached;
            yield* ui.latest;
            yield* reply.release;
            yield* ui.end;
            yield* Fiber.join(ui.fiber);
            expect(ui.ends).toEqual([]);
            expect(yield* ui.live).toEqual([name]);
            const rows = ui.seen.rows().filter((one) => one.includes("  ?  "));
            for (const [n, part] of [
              `@${name} is your agent, not a job in this room.`,
              "This ends it for good.",
              ui.yes(name),
            ].entries())
              expect(rows[n]).toContain("  ?  " + part);
            expect(rows).toHaveLength(3);
          }),
        );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  often,
);

it.live.prop(
  "S15 a burst for a job ends that job with no question on the screen, and never the agent of its name",
  names,
  ({ id, tail }) =>
    Effect.gen(function* () {
      const name = "runs" + tail;
      const { at, summon, job, over } = yield* scene(id, []);
      yield* summon(name);
      for (const word of enders) {
        yield* job(name);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ui = yield* watchedPrompt(at, word, [name]);
            const reply = yield* ui.holdReply(name);
            yield* ui.answers(typing(ui.ask(name)), enter, typing(ui.yes(name)), enter);
            yield* reply.reached;
            yield* ui.handled;
            yield* reply.release;
            yield* over(name);
            expect(ui.ends).toEqual([]);
            expect(yield* ui.live).toEqual([name]);
            yield* ui.end;
            yield* Fiber.join(ui.fiber);
          }),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  often,
);

/** Each way to answer the question about a job once another job has its name. `next` ends the first and starts the second. */
const late: Record<
  string,
  (ui: Ui, name: string, next: Effect.Effect<void, unknown>) => Effect.Effect<void, unknown>
> = {
  "half typed under it": Effect.fnUntraced(function* (ui, name, next) {
    yield* ui.drawn(name);
    yield* ui.send(typing(ui.yes(name).slice(0, -1)));
    yield* ui.wait("the typed line", () => ui.draft() === ui.yes(name).slice(0, -1));
    yield* next;
    yield* ui.gone(name);
    yield* ui.enters("s", name);
  }),
  "sent again after its reply was lost": Effect.fnUntraced(function* (ui, name, next) {
    yield* ui.drawn(name);
    yield* ui.loseReply(ui.yes(name));
    yield* ui.enters(ui.yes(name), name);
    yield* ui.wait("the pending line", () => ui.seen.rows().at(-1)!.endsWith("pending"));
    yield* next;
    yield* ui.gone(name);
    yield* ui.enters(ui.yes(name), name);
  }),
  "over a pipe": Effect.fnUntraced(function* (ui, name, next) {
    yield* ui.send(typing(ui.ask(name)), enter);
    yield* ui.wait("the question", () =>
      ui.seen.rows().some((one) => one.endsWith("  ?  " + ui.yes(name))),
    );
    yield* next;
    yield* ui.gone(name);
    yield* ui.enters(ui.yes(name), name);
  }),
  "before it is there": Effect.fnUntraced(function* (ui, name, next) {
    const reply = yield* ui.holdReply(name);
    yield* ui.send(typing(ui.ask(name)), enter);
    yield* reply.reached;
    yield* next;
    yield* ui.send(typing(ui.yes(name)));
    yield* ui.wait("the typed line", () => ui.draft() === ui.yes(name));
    // Its answer is held back, so an empty prompt says that the line went out. The news from the room can cost an Enter.
    yield* until(
      Effect.andThen(
        ui.send(enter),
        Effect.map(ui.latest, () => !ui.draft()),
      ),
      (is) => is,
    );
    yield* reply.release;
  }),
};

for (const [how, play] of Object.entries(late))
  it.live.prop(
    "S15 a `--yes` to the question about a job never ends the next job of its name: " + how,
    names,
    ({ id, tail }) =>
      Effect.gen(function* () {
        const name = "runs" + tail;
        const { at, type, job, over } = yield* scene(id, []);
        const holder = Effect.map(at.rooms.local(at.f.room, name), (one) => one?.to.id);
        for (const word of enders) {
          yield* job(name);
          const first = yield* holder;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const ui = yield* watchedPrompt(at, word, [], how !== "over a pipe");
              const next = Effect.gen(function* () {
                yield* type(ui.ask(name));
                yield* type(ui.yes(name));
                yield* over(name);
                yield* job(name);
              });
              yield* play(ui, name, next);
              yield* ui.answered;
              const second = yield* holder;
              expect(second).not.toBe(first);
              // What the person reads right under their line, and the job goes on.
              const rows = ui.seen.rows();
              const own = rows.findLastIndex((one) => one.endsWith("  >  " + ui.yes(name)));
              const { reply } = yield* type(ui.ask(name));
              expect([own >= 0 && !!rows[own + 1]?.endsWith(noJob), reply._tag]).toEqual([
                true,
                "confirmationRequired",
              ]);
              expect(yield* holder).toBe(second);
              // That was the answer to the old question. The same line is a new command now.
              yield* ui.enters(ui.yes(name), name);
              yield* over(name);
              yield* ui.end;
              yield* Fiber.join(ui.fiber);
            }),
          );
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    often,
  );

const runLines = (name: string, human: string, third: string, can = false) => [
  `@${name} runs on the project's computer, not on yours.`,
  can ? "You pay for its turns." : "You pay for its turns. It can't take any yet.",
  third,
  `Open its room: kalfa program fabsh --room /users/${human}/agents/${name}`,
];
const neither = "Its model and effort are not checked yet. They are checked before its first turn.";
const model = "Its model is not checked yet. It is checked before its first turn.";
const refusal = (reason: string) => ({ _tag: "agentRefused", reason }) as Outcome;
const none: Outcome = { _tag: "agentFound", had: false };
const runs: Outcome = { _tag: "agentRuns", takesTurns: false };
const id = AgentId.make("kept");
interface Case {
  readonly line?: string;
  /** What the project answers to each look and to each summon, in turn. The last one stays. */
  readonly look?: readonly (Outcome | "away" | "older" | "access")[];
  readonly summon?: readonly (Outcome | "away")[];
  readonly device?: "none" | "another";
  readonly words: (name: string, human: string) => readonly string[];
}
const typed = (name: string, rest = " --effort high") =>
  `summon agent --harness claude_code --model m${rest} as ${name}`;
const same = { harness: "claude_code", model: "m", effort: "high" };
const usage =
  "Use: summon agent --harness <harness> --model <model> --effort <effort> as <name>. You can leave out --effort.";
const badName =
  "An agent's name has small letters, digits, - and _, and starts with a letter or digit.";
const refusedLine = ["The project could not accept this line."];
const noAgents = [
  "This project has no agents. Set it up with kalfa project configure, from a kalfa that has them.",
];
const cannotSign = ["This computer can't sign for an agent. Use the one you set up first."];
const lost = ["Can't tell yet. Type the same line again to see."];
const held = (name: string) => [
  `You already use the name ${name} for something else. Pick another name.`,
];
const other = (name: string) => [
  `You already have @${name}, with other settings. Pick another name, or type stop @${name} first.`,
];
// pinned: every row of the agreed table, with what the project answered when it is due.
const table: Record<string, Case> = {
  "it runs": { words: (n, h) => runLines(n, h, neither) },
  "it runs, and there are turns": {
    summon: [{ _tag: "agentRuns", takesTurns: true }],
    words: (n, h) => runLines(n, h, neither, true),
  },
  "it runs already": {
    look: [{ _tag: "agentFound", had: false, agent: { id, settings: same } }],
    words: (n, h) => runLines(n, h, neither),
  },
  "it was cut before its settings were saved": {
    look: [{ _tag: "agentFound", had: false, agent: { id } }],
    words: (n, h) => runLines(n, h, neither),
  },
  "it got an agent between the look and the summon": {
    look: [none, { _tag: "agentFound", had: false, agent: { id, settings: same } }],
    summon: [refusal("changed"), runs],
    words: (n, h) => runLines(n, h, neither),
  },
  "it got another agent between the look and the summon": {
    look: [
      none,
      { _tag: "agentFound", had: false, agent: { id, settings: { ...same, model: "x" } } },
    ],
    summon: [refusal("changed"), runs],
    words: other,
  },
  "other settings": {
    look: [{ _tag: "agentFound", had: false, agent: { id, settings: { ...same, effort: "low" } } }],
    words: other,
  },
  "no effort asked for, and it has one": {
    line: " ",
    look: [{ _tag: "agentFound", had: false, agent: { id, settings: same } }],
    words: other,
  },
  "other settings, saved late": { summon: [refusal("settings")], words: other },
  "an agent of another kind has the name": { summon: [refusal("changed")], words: held },
  "a process has the name": { summon: [refusal("occupied")], words: held },
  "it is down": {
    summon: [refusal("down")],
    words: (n) => [`@${n} is down. Type stop @${n}, then summon it again.`],
  },
  "an unknown harness": {
    summon: [{ _tag: "noHarness", harnesses: ["one", "two"] }],
    words: () => ["This project has no harness called claude_code. It has: one, two."],
  },
  "no agents": { look: [refusal("noAgents")], words: () => noAgents },
  "no agents any more": { summon: [refusal("noAgents")], words: () => noAgents },
  "an older project": {
    look: ["older"],
    words: () => [
      "This project can't summon agents yet. Update kalfa on the project's computer first.",
    ],
  },
  "no key here": { device: "none", words: () => cannotSign },
  "another key here": { device: "another", words: () => cannotSign },
  "a refusal": { summon: [refusal("refused")], words: () => refusedLine },
  "a refused look": { look: ["access"], words: () => refusedLine },
  "it could not start": {
    summon: [refusal("notStarted")],
    words: (n) => [`@${n} could not start, so it left again. Try again.`],
  },
  "no connection": { look: ["away"], words: () => ["Offline · nothing sent"] },
  "no storage at the look": {
    look: [{ _tag: "failed", reason: "unavailable" } as Outcome],
    words: () => ["Offline · nothing sent"],
  },
  "the reply was lost": { summon: ["away"], words: () => lost },
  "the project cannot tell": {
    summon: [{ _tag: "failed", reason: "unavailable" } as Outcome],
    words: () => lost,
  },
};
const lines: Record<string, readonly string[]> = {
  "summon agent as scout": [usage],
  "summon agent --harness h as scout": [usage],
  "summon agent --model m as scout": [usage],
  "summon agent --harness h --model m": [usage],
  "summon agent --harness h --model m --model n as scout": [usage],
  "summon agent --harness h --model m --speed fast as scout": [usage],
  "summon agent --harness h --model @m as scout": [usage],
  'summon agent --harness h --model "m n" as scout': [usage],
  "summon agent --harness h --model m with { a: @b } as scout": [usage],
  ["summon agent --harness h --model " + "m".repeat(201) + " as scout"]: [usage],
  "summon agent --harness h --model m as Scout": [badName],
  "summon agent --harness h --model m as _scout": [badName],
};
const part = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,8}$/u)));

it.effect.prop(
  "S10 a summon answers with the agreed words of its own case, and asks an older project over a connection of its own",
  { name: part, human: part },
  ({ name, human }) =>
    Effect.gen(function* () {
      const device = yield* keyOf("device");
      const key = {};
      const run = Effect.fnUntraced(function* (source: string, at: Partial<Case>, turns = 1) {
        const shared: Operation[] = [];
        const apart: Operation[] = [];
        const ids: string[] = [];
        const seen: (string | undefined)[] = [];
        const next = <A>(all: readonly A[], n: number) => all[Math.min(n, all.length - 1)]!;
        let looks = 0;
        let summons = 0;
        const answer = (op: Operation) =>
          Effect.suspend(() => {
            const reply =
              op._tag === "agent"
                ? next(at.look ?? [none], looks++)
                : next(at.summon ?? [runs], summons++);
            if (op._tag === "agent")
              seen.push(
                typeof reply === "object" && reply._tag === "agentFound"
                  ? reply.agent?.id
                  : undefined,
              );
            if (op._tag === "summonAgent") ids.push(op.id);
            if (reply === "away") return Effect.fail(failed("temporary")());
            if (reply === "older") return Effect.fail(failed("trust")());
            if (reply === "access") return Effect.fail(failed("access")());
            return Effect.succeed(reply);
          });
        const by = (all: Operation[]) => (op: Operation) => {
          all.push(op);
          return answer(op);
        };
        const project = ProjectId.make("p");
        const own = roomAgents({
          project,
          author: at.device === "another" ? (yield* keyOf("other")).key : device.key,
          device: at.device === "none" ? Effect.fail("no key") : Effect.succeed(device),
          ask: by(apart),
        });
        const sender = Sender.cases.computer.make({
          key: device.key,
          actsFor: HumanId.make(human),
        });
        const link = { binding: { sender }, exchange: by(shared) } as unknown as Parameters<
          typeof own
        >[1];
        const never = () => Effect.die("the line went on to the room");
        const remote = own(key, link, { prepare: never } as unknown as Remote);
        const node = read(source, "prompt").nodes[0];
        if (node?._tag !== "summon") return yield* Effect.die("no summon: " + source);
        let reply: Reply = { _tag: "local" };
        for (let turn = 0; turn < turns; turn++) reply = yield* remote.summon!(node);
        return {
          words: wordsOf(reply),
          shared,
          apart,
          ids,
          seen,
        };
      });
      for (const [why, at] of Object.entries(table)) {
        const { words, shared, apart, ids, seen } = yield* run(typed(name, at.line), at);
        expect(words, why).toEqual(at.words(name, human));
        // The first question for a connection goes over one of its own.
        expect(apart, why).toHaveLength(1);
        // An agent the project knows is asked for by its own id. A new one never takes that.
        for (const [n, one] of ids.entries())
          if (seen[n]) expect(one, why).toBe(seen[n]);
          else expect(one, why).not.toBe(id);
        for (const op of shared)
          if (op._tag === "summonAgent") {
            expect(op).toMatchObject({ name, ...same });
            const { joined, left } = op;
            for (const [text, change] of [
              [
                joined,
                Change.Joined.make({
                  project: ProjectId.make("p"),
                  agent: { id: op.id, name: op.name },
                }),
              ],
              [left, Change.Left.make({ project: ProjectId.make("p"), agent: op.id })],
            ] as const) {
              const signed = Schema.decodeUnknownSync(Signed.Json)(text);
              expect([signed.key, signed.body]).toEqual([device.key, Change.text(change)]);
            }
          }
      }
      expect((yield* run(typed(name, ""), {})).words).toEqual(runLines(name, human, model));
      for (const [source, words] of Object.entries(lines))
        expect(yield* run(source, {}), source).toMatchObject({ words, shared: [], apart: [] });
      // It is asked once, and the connection this laptop lives on never hears of it.
      const older = yield* run(typed(name), { look: ["older"] }, 3);
      expect([older.apart.length, older.shared.length]).toEqual([1, 0]);
      // The answer of one connection holds for it: later looks go over the shared one.
      const newer = yield* run(typed(name), {}, 2);
      expect(newer.apart.map(({ _tag }) => _tag)).toEqual(["agent"]);
      expect(newer.shared.map(({ _tag }) => _tag)).toEqual(["summonAgent", "agent", "summonAgent"]);
    }),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

/** What a person may do in the room they type in. A member only visits the project's own rooms, such as `/packs`. */
const typedIn = [
  "visitor",
  "reader",
  "reader user",
  "reader writer",
  "reader user writer",
] as const;
it.live.prop(
  "S14 `summon agent` never reaches the room it was typed in, whatever that room lets the person do",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      for (const rights of typedIn)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* seat({ id, word: 7, order: false });
            const { f, desk } = at;
            if (rights !== "visitor") {
              yield* f.add("public", "low", "low", "own");
              for (const relation of rights.split(" ")) yield* f.grant("low", relation);
              yield* f.seal("low", "human:" + f.owner);
            }
            const { type } = yield* at.open(rights === "visitor" ? "/packs" : "/public/low");
            const rows = Effect.gen(function* () {
              const streams = yield* Stream.runCollect(f.ledger.streams(""));
              const all = yield* Effect.forEach(streams, (stream) =>
                Stream.runCollect(f.ledger.read(stream, Revision.make(0))),
              );
              return all.flat();
            });
            const before = yield* rows;
            expect(yield* type(typed("scout"))).toEqual(
              told(...runLines("scout", f.owner, neither)),
            );
            // One saved row in the whole project: the join. No send, no process, no change to a room.
            const after = yield* rows;
            expect(after).toHaveLength(before.length + 1);
            expect(
              after.filter((row) => !before.some((old) => old.position === row.position)),
            ).toMatchObject([{ type: "joined", stream: "identity/membership" }]);
            expect(at.asked.some(({ _tag }) => _tag === "submit")).toBe(false);
            expect(desk.calls).toMatchObject([{ what: "summon", ask: { name: "scout", ...same } }]);
            // Any other summon has nobody that takes it, as before.
            yield* type("from /bin use ci");
            expect((yield* type(`summon ci --ticket ${id} as other`)).reply._tag).not.toBe(
              "accepted",
            );
            expect((yield* rows).filter(({ stream }) => stream.startsWith("processes/"))).toEqual(
              before.filter(({ stream }) => stream.startsWith("processes/")),
            );
            expect(desk.calls).toHaveLength(1);
            // It ends from there too: whoever may read a room may know which jobs it had.
            expect(yield* type("stop @scout"), rights).toEqual(told("scout stopped by you"));
          }),
        );
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: runsFor({ fast: 3, full: 8 }) }, timeout: 60_000 },
);
