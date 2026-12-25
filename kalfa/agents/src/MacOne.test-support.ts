/**
 * Test code only: the disposable trial (ticket 4710), three agents of one person that are open one at a time in one container. The
 * containers are in memory, and a scripted peer stands for Claude Code. It shows nothing about a real container or a real talk.
 */
import { AgentId, AgentName } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { type Process, Program } from "@kalfa/program";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { REVIEW, right, textOf, ways } from "./Chat.test-support.ts";
import { scripted } from "./Claude.test-support.ts";
import { NoSession } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { fixture, homeOf, type Install, type Point } from "./Mac.test-support.ts";
import { look } from "./MacApart.test-support.ts";
import type { Wire } from "./Peer.test-support.ts";
import { calls } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
type Host = Effect.Success<ReturnType<Install>>;
export const NAMES = ["robin", "scout", "kite"] as const;
/** The same agent in another room is a talk of its own: `elsewhere` is robin there. */
const TALKS = [...NAMES, "elsewhere"] as const;
export type Name = (typeof TALKS)[number];
/** The one container of the trial. */
export const BOX = "kalfa-trial-0123456789abcdef";
/** Where the one sign-in of the trial would be saved. The text in it is made up. */
export const LOGIN = "/session/claude/login/made-up";
export const recordOf = (session: string) => "/session/claude/projects/work/" + session;
/**
 * The clock goes on in small steps, and all that a step sets off is done before the next. In one jump the agents that wait would seem
 * to have asked nothing for all that time, as after a sleep of the laptop.
 */
export const pass = Effect.fnUntraced(function* (seconds: number) {
  for (let left = seconds; left > 0; left -= 5) {
    yield* TestClock.adjust(`${Math.min(left, 5)} seconds`);
    yield* rest;
  }
  yield* rest;
});
/** One question on the wire, and whether its answer still runs. */
interface Sent {
  readonly name: Name;
  readonly text: string;
  readonly wire: Wire;
  readonly program: Running | undefined;
  open: boolean;
}
/** One program in a container: whose talk it holds, and how often that container had stopped as it began. */
interface Running {
  readonly name: Name;
  readonly box: string;
  readonly stops: number;
}

export const trial = Effect.fnUntraced(function* (
  draw: Draw,
  /** `on: false` is the installed build: the same three agents with nothing given. */
  {
    on = true,
    rows = {},
  }: { readonly on?: boolean; readonly rows?: { [K in Name]?: string } } = {},
) {
  /** What the next process works by. */
  const settings = {
    on,
    image: REVIEW,
    /** The rows of `harnesses` that run a program of the project's own, and not Claude. */
    scripts: new Set<string>(),
  };
  const denied = new Set<string>();
  /** Each time an agent began to wait for another one, as the computer's person is told. */
  const waits: (readonly [who: string, holder: string])[] = [];
  const words = new Map<string, string>();
  const now: { host?: Host } = {};
  const makeApart = ways["in a process apart"]!;
  const install: Install = (book, host, sessions) => {
    const option = settings.on
      ? {
          oneOpen: {
            name: BOX,
            waits: (who: string, holder: string) =>
              Effect.sync(() => void waits.push([who, holder])),
          },
        }
      : {};
    const local = {
      ...sessions,
      ...option,
      spec: { image: settings.image },
      harnesses: Object.fromEntries(
        ["first", "second"].map((row) => [
          row,
          settings.scripts.has(row) ? sessions.harnesses["first"]! : ({ chat: true } as const),
        ]),
      ),
    };
    return makeApart(
      book,
      {
        ...host,
        transport: () => Effect.succeed([]),
        authorize: (origin, ...more) =>
          denied.has(origin.work.agent) ? new NoSession() : host.authorize(origin, ...more),
        project: {
          ...host.project,
          words: ({ reference }) => Effect.sync(() => words.get(reference)!),
        },
      },
      local,
    ).pipe(Effect.tap((made) => Effect.sync(() => (now.host = made))));
  };
  const f = yield* fixture(draw, undefined, TALKS.length, "window", undefined, install);
  const { box } = f;
  box.rebuild(REVIEW);
  box.inside.look = () => Effect.succeed(textOf(right()));

  const talks = {} as Record<
    Name,
    {
      readonly p: (typeof f.jobs)[number]["p"];
      readonly origin: typeof f.origin;
      readonly address: typeof Process.Name.Type;
      readonly name: string;
      readonly home: ReturnType<typeof homeOf>;
    }
  >;
  for (const [i, name] of TALKS.entries()) {
    const { p, work } = f.jobs[i]!;
    let { origin, address } = f;
    let called: string = f.request.name;
    if (name === "elsewhere")
      origin = { ...f.origin, work: { ...f.work, room: f.work.room + "/elsewhere" } };
    else if (i > 0) {
      const agent = AgentId.make(draw.id.slice(0, 200) + "-" + i);
      called = f.request.name.slice(0, 20) + "-" + i;
      const started = yield* calls()
        .summon(
          {
            ...f.request,
            name: AgentName.make(called),
            model: { typed: null, resolved: null },
            harness: rows[name] ?? "first",
          },
          agent,
        )
        .pipe(Effect.provideService(Turns, f.provider));
      origin = { ...f.origin, start: started.id, work: { ...work, agent } };
      address = started.name;
    }
    talks[name] = { p, origin, address, name: called, home: homeOf(origin) };
  }

  const sent: Sent[] = [];
  /** The questions whose answer does not come by itself. */
  const hold = new Set<string>();
  const faults: string[] = [];
  const programs: Running[] = [];
  const runs = (one: Running | undefined) =>
    one !== undefined && programs.includes(one) && box.count("stop", one.box) === one.stops;
  const running = () => programs.filter(runs);
  /** Runs around each call of the container package, as `parts.at` does. */
  const at: { moment: NonNullable<typeof f.parts.at> } = { moment: () => Effect.void };
  f.parts.at = (moment, name) =>
    Effect.suspend(() => {
      if (moment === "after open") {
        // An open begins with a stop of the container, whatever ran there.
        for (const one of sent)
          if (one.open && one.program?.box === name && runs(one.program))
            faults.push("an answer was cut: " + one.text);
        for (const one of running())
          if (one.box === name) programs.splice(programs.indexOf(one), 1);
      }
      return at.moment(moment, name);
    });
  const whose = (folder: string) => TALKS.find((name) => talks[name].home.folder === folder);
  const peers = Object.fromEntries(
    TALKS.map((name) => [name, scripted(undefined, () => talks[name].p.row).spawner]),
  ) as Record<Name, ReturnType<typeof scripted>["spawner"]>;
  box.inside.spawn = (name) => (command) =>
    Effect.suspend(() => {
      // The last thing before a start is the look at the talk's own folder.
      const prepared = box.calls.findLast((c) => c.what === "read" && c.args.includes("prepare"));
      const who = whose(prepared!.args[5]!)!;
      for (const one of running())
        if (one.name === who) faults.push("two programs in the talk of " + who);
        else if (settings.on) faults.push(`${one.name} and ${who} are open together`);
      programs.push({ name: who, box: name, stops: box.count("stop", name) });
      return peers[who].spawn(command);
    });
  f.answers.prompt = (wire, all) => {
    const text = all.split("\n\n").at(-1)!;
    const name = text.split(" ")[0] as Name;
    const program = running().findLast((one) => one.name === name);
    const one: Sent = { name, text, wire, program, open: true };
    if (sent.some((other) => other.text === text)) faults.push("sent twice: " + text);
    sent.push(one);
    // The harness keeps what a talk was told in a file of its own.
    const files = box.files(program?.box ?? "");
    const record = recordOf(talks[name].p.remote);
    files?.set(record, (files.get(record) ?? "") + text + ";");
    if (hold.has(text)) return;
    one.open = false;
    wire.respond(normal);
  };
  const stopped = new Set<Name>();
  /** The answer of a question that was held comes now, or its connection breaks. */
  const end = (text: string, how: Parameters<Wire["respond"]>[0] = normal) => {
    hold.delete(text);
    for (const one of sent)
      if (one.text === text && one.open) {
        one.open = false;
        // Its own agent was stopped, which ends the session half a minute later.
        if (stopped.has(one.name) && !runs(one.program)) continue;
        if (how !== "eof" && !runs(one.program)) faults.push("an answer was cut: " + text);
        one.wire.respond(how);
      }
  };
  const asked = new Map<string, string>();
  // Only a program that is gone may be called over.
  f.paid.parts.before = (report) =>
    Effect.sync(() => {
      const text = words.get(report.reference);
      if (report._tag !== "stuck") return;
      if (sent.some((one) => one.text === text && runs(one.program)))
        faults.push("called over while its program runs: " + text);
    });
  const mail = (name: Name, reference: string) =>
    f.process.send(
      talks[name].address,
      { _tag: "prompt", data: { reference } },
      { id: Program.DeliveryId.make(reference) },
    );
  /** A person names an agent in a post. The text begins with the agent's name, and no two are the same. */
  const ask = Effect.fnUntraced(function* (text: string, mention = true) {
    const name = text.split(" ")[0] as Name;
    const { origin } = talks[name];
    let reference: string = SecureRandom.uuidV4Unsafe();
    if (mention) yield* now.host!.mention(reference, origin, "fixed");
    else ({ reference } = yield* now.host!.issue(origin, { _tag: "prompt", text }));
    words.set(reference, text);
    asked.set(text, reference);
    f.origins.set(reference, origin);
    yield* mail(name, reference);
    return reference;
  });
  /** The same question comes in once more, by the project's call and by the agent's own step. */
  const again = Effect.fnUntraced(function* (text: string) {
    const name = text.split(" ")[0] as Name;
    const reference = asked.get(text)!;
    yield* rest;
    yield* now.host!.mention(reference, talks[name].origin, "fixed");
    yield* mail(name, reference);
    const op = f.calls.findLast((one) => one.reference === reference)!;
    yield* now.host!.provider.call(op);
  });
  /** How many seconds of the clock until it is so. It fails after an hour of them. */
  const until = Effect.fnUntraced(function* (what: string, ready: () => boolean) {
    yield* rest;
    for (let seconds = 0; ; seconds += 5) {
      if (ready()) return seconds;
      if (seconds > 3600) throw new Error("not within an hour: " + what);
      yield* look;
    }
  });
  const isSent = (text: string) => sent.some((one) => one.text === text);
  const sees = (text: string) => until("on the wire: " + text, () => isSent(text));
  /** What the agent's step heard of one question. */
  const outcomes = (reference: string) => [
    ...new Set(f.replies.filter((r) => r.reference === reference).map((r) => r.outcome)),
  ];
  const told = (reference: string) =>
    until("the end of " + words.get(reference), () => outcomes(reference).length > 0);
  /** One question and its whole answer. */
  const talk = (text: string) => Effect.flatMap(ask(text), told);
  let life: Effect.Success<ReturnType<typeof f.life>> | undefined;
  /** The agents process ends where it is, and the next one goes on over the same book. */
  const next = Effect.fnUntraced(function* (point?: Point, book?: Ledger["Service"]) {
    life?.end();
    for (const one of sent) one.open = false;
    life = yield* f.life(point, {}, book ?? f.local);
    yield* life.host.takeUp;
    yield* rest;
    return life;
  });
  const stop = (name: Name) =>
    f.stop(talks[name].origin.work.agent).pipe(
      Effect.provideService(Turns, f.provider),
      Effect.tap(() => Effect.sync(() => stopped.add(name))),
    );
  /** How the harness's session of a talk was opened, in order. */
  const opened = (name: Name) =>
    talks[name].p.calls.map(({ method }) => method).filter((m) => /new|resume|load/u.test(m));
  yield* next();
  return {
    ...f,
    settings,
    denied,
    waits,
    talks,
    sent,
    hold,
    faults,
    at,
    running,
    end,
    ask,
    again,
    mail,
    until,
    isSent,
    sees,
    outcomes,
    told,
    talk,
    next,
    stop,
    opened,
    texts: () => sent.map(({ text }) => text),
    now: () => now.host!,
  };
});
export type Trial = Effect.Success<ReturnType<typeof trial>>;
