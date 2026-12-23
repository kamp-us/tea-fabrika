import { expect, it } from "@effect/vitest";
import type { Reply } from "@kalfa/fabsh";
import { type ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema } from "effect";

import { outside } from "./Connections.ts";
import {
  type Lab,
  lab,
  meant,
  type State,
  states,
  type To,
  ways,
  words,
} from "./Names.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const fixed = { id: 5, word: 7, order: false };
const kinds = Object.keys(ways);
/** The ends of a connection. Only a step of the room can be one, so any other process they reach is named and refused. */
const ends = ["from", "to", "refill"];
const text = (reply: Reply) => (reply._tag === "refused" ? reply.fault.explanation : reply._tag);
/** What `@name` means, written out: a step, then the asker's own agent, then the installer's name. */
const reach = (step: To | undefined, state: State, agent: To | undefined, top: To | undefined) => {
  if (step) return step.id;
  switch (state) {
    case "live":
    case "down":
    case "replaced":
      return agent!.id;
    // It is here and cannot be reached, so nobody else may answer to its name.
    case "joined":
    case "stopping":
    case "unregistered":
    case "ended":
      return "nobody";
    case "none":
    case "left":
      return top?.id ?? "nobody";
  }
};

// Plants: drop the asker; swap the step and the agent; go on after an agent that cannot be reached; reach one whose stop has begun; keep the old order in Posts.ts.
it.live.prop(
  "C1.1 one order for every way to name: a step of the room, then the asker's own agent, then the installer's name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ada, noor } = f.people;
      yield* f.step("base");
      const helper = yield* f.join(noor, "helper");
      const askers = [
        { of: "ada", person: ada, prompt: yield* f.connected([f.host]) },
        { of: "noor", person: noor, prompt: yield* f.connected([f.guest]) },
        { of: "noor", person: noor, prompt: yield* f.connected([helper, f.guest]), agent: true },
      ] as const;
      let way = draw.id + draw.word;
      const half = Math.floor(states.length / 2);
      for (const index of states.slice(half).keys()) {
        const name = "n" + index;
        // Between them the two people's agents stand in every way.
        const one = states[(index + draw.id) % states.length]!;
        const other = states[(index + draw.id + half) % states.length]!;
        const agents = {
          ada: { state: one, to: yield* f.agent(ada, name, one) },
          noor: { state: other, to: yield* f.agent(noor, name, other) },
        };
        // Only its person may use an agent's room, until they let another agent in.
        const letIn = (index + draw.id + draw.word) % 2 === 0;
        if (letIn && agents.noor.to)
          yield* f.grant(agents.noor.to.room, "agentUser", "agent:" + helper.id, "Write", f.guest);
        const top = (index + draw.word) % 4 ? yield* f.offer(name) : undefined;
        const step = (index + draw.id) % 4 ? undefined : yield* f.step(name);
        for (const { of, prompt, ...asker } of askers) {
          const { state, to } = agents[of];
          const means = reach(step, state, to, top);
          // A name that is hidden from this asker reads as missing, and nobody else answers to it.
          const want = "agent" in asker && means === to?.id && !letIn ? "nobody" : means;
          const told = `${name}: ${of}'s is ${state}, ${step ? "a step" : "no step"}, ${top ? "a top" : "no top"}`;
          // Three ways for each, so every way meets every kind of asker.
          for (const _ of [1, 2, 3]) {
            // An input waits a while for an agent that is down, so another way asks after that one.
            if (state === "down" && kinds[way % kinds.length] === "input") way++;
            const kind = kinds[way++ % kinds.length]!;
            const { line, at, no } = ways[kind]!;
            const got = yield* meant(f, yield* prompt.line(line(name)), at);
            const joins = ends.includes(kind) && want !== "nobody" && want !== step?.id;
            expect(got, told + ", as " + kind).toBe(
              want === "nobody" ? no(name) : joins ? outside.text : want,
            );
          }
          const [mention] = yield* prompt.post("@" + name + " hello");
          expect(mention?.to?.id ?? "nobody", told + ", in a post").toBe(means);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

const known = ["mine", "step", "top"] as const;
const slots = Schema.Array(Schema.Literals([...known, "nobody", "ghost"])).check(
  Schema.isMaxLength(3),
);
/** Lines that name these, in the order they are written: a program, a script and an input, some of them inside another call. */
const calls = (names: readonly string[]) => {
  const [a, b, c] = names;
  const give = (flag: string, name: string | undefined) => (name ? ` --${flag} @${name}` : "");
  const inside = b || c ? ` --helper (bot${give("by", b)}${give("also", c)})` : "";
  return [
    { line: "bot" + give("by", a) + inside, args: ["message", "start", "args"], first: "by" },
    ...(a
      ? [
          { line: "relay --planner @" + a, args: ["message", "start", "args"], first: "planner" },
          { line: `@base ask --who @${a}${inside}`, args: ["message", "data"], first: "who" },
        ]
      : []),
  ];
};
const Named = Schema.Struct({ name: Schema.String, to: Schema.Struct({ id: Schema.String }) });
/** Each process that saved arguments hold, by the name it was given. */
const held = (value: unknown): (readonly [string, string])[] =>
  Schema.is(Named)(value)
    ? [[value.name, value.to.id]]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(held)
      : [];
const argsOf = (job: ProcessLedger.Starting) => held(job.args);

// Plants: look nothing up; look only at the top level; save the name alone.
it.live.prop(
  "C1.4 a name in an argument is looked up before anything is saved, and the job and its step hold the process it meant then",
  { ...draws, names: slots },
  ({ names, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      yield* f.step("base");
      const mine = (yield* f.agent(f.people.noor, "mine", "live"))!;
      const ids: Record<string, string | undefined> = {
        mine: mine.id,
        step: (yield* f.step("step")).id,
        top: (yield* f.offer("top")).id,
      };
      const noor = yield* f.connected([f.guest]);
      for (const { line } of calls(names)) {
        const used = [...line.matchAll(/@(\w+)/gu)].map(([, name]) => name!);
        const wrong = used.find((name) => name !== "base" && !(name in ids));
        const before = yield* f.rows;
        const reply = yield* noor.line(line);
        if (wrong) {
          expect(reply, line).toMatchObject({
            _tag: "refused",
            fault: { explanation: words.named(wrong) },
          });
          expect(yield* f.rows, line).toEqual(before);
          continue;
        }
        expect(reply, line).toMatchObject({ _tag: "accepted" });
      }
      // The agent that held the name is replaced, and the lines and jobs keep the one they meant.
      const jobs = yield* f.settled;
      yield* f.end(mine);
      yield* f.leave(f.people.noor, (yield* f.agentOf(mine)).id);
      const next = (yield* f.agent(f.people.noor, "mine", "live"))!;
      expect(next.id).not.toBe(mine.id);
      const lines = calls(names).filter(
        ({ line }) => ![...line.matchAll(/@(\w+)/gu)].some(([, n]) => n !== "base" && !(n! in ids)),
      );
      const given = lines
        .filter(({ line }) => !line.startsWith("@base"))
        .flatMap(({ line }) => {
          const all = [...line.matchAll(/@(\w+)/gu)].map(([, name]) => [name!, ids[name!]!]);
          // A script's own start holds what the line gave it, and so does the step it hands that to.
          return line.startsWith("relay") ? [all, all] : [all];
        });
      const saved = jobs.map(argsOf).filter((one) => one.length);
      const order = (all: readonly unknown[]) => all.map((one) => JSON.stringify(one)).toSorted();
      expect(order(saved)).toEqual(order(given.filter((one) => one.length)));
    }).pipe(Effect.scoped),
  depth,
);

// Pinned: the run that showed the bug. The job started and held the word alone.
it.live("C1.4 pinned: from a joined laptop, --by @nobody starts no job", () =>
  Effect.gen(function* () {
    const f = yield* lab(fixed);
    const laptop = yield* f.joined(f.people.noor);
    const reply = yield* laptop.line("bot --by @nobody");
    const started = (yield* f.settled).filter(({ process }) => process.startsWith("unnamed/"));
    expect(started.map(({ args }) => args)).toEqual([]);
    expect(text(reply)).toBe(words.named("nobody"));
  }).pipe(Effect.scoped),
);

// Fixed: the one moment between the answer and the write is reached through a laptop. Plant: leave the named processes out of the admission.
it.live("C1.4 scenario: a process that is gone when the line is written starts nothing", () =>
  Effect.gen(function* () {
    const f = yield* lab(fixed);
    const { noor } = f.people;
    const first = (yield* f.agent(noor, "scout", "live"))!;
    let ends = true;
    const laptop = yield* f.joined(noor, (exchange) => (op) => {
      const gone = Effect.orDie(Effect.suspend(() => ((ends = false), f.end(first))));
      return op._tag === "commit" && ends ? Effect.andThen(gone, exchange(op)) : exchange(op);
    });
    expect((yield* laptop.line("bot --by @scout"))._tag).toBe("refused");
    expect((yield* f.settled).filter(({ process }) => process.startsWith("unnamed/"))).toEqual([]);
  }).pipe(Effect.scoped),
);

const naming = kinds.filter((kind) => ways[kind]!.no("x") === words.named("x"));

// Fixed: every line of C1.4 is listed. Plants: look the name up in the laptop's own history; send the new reason to every laptop.
it.live(
  "C1.5 fixed list: a joined laptop says what the project says, also for a launch typed offline and on an older laptop",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      const { noor } = f.people;
      yield* f.step("base");
      const scout = (yield* f.agent(noor, "scout", "live"))!;
      yield* f.agent(f.people.ada, "scout", "live");
      let down = false;
      const project = yield* f.connected([f.guest]);
      const laptop = yield* f.joined(
        noor,
        (exchange) => (op) =>
          Effect.suspend(() => (down ? Effect.fail(failed("temporary")()) : exchange(op))),
      );
      const reasons: unknown[] = [];
      // One that was built before the project could say that nobody has a name.
      const older = yield* f.joined(noor, (exchange) => (op) => {
        const { names: _, ...rest } = op as typeof op & { names?: true };
        return Effect.tap(exchange(rest as typeof op), (answer) =>
          Effect.sync(() => {
            if (answer._tag === "launchRefused" && "lacking" in answer)
              reasons.push(answer.lacking.why);
          }),
        );
      });
      for (const [index, kind] of kinds.entries()) {
        const { line, at, no } = ways[kind]!;
        for (const prompt of [project, laptop, older])
          expect(yield* meant(f, yield* prompt.line(line("scout")), at), kind).toBe(
            ends.includes(kind) ? outside.text : scout.id,
          );
        const before = yield* f.settled.pipe(Effect.andThen(f.rows));
        expect(text(yield* project.line(line("nobody"))), kind).toBe(no("nobody"));
        expect(text(yield* laptop.line(line("nobody"))), kind).toBe(no("nobody"));
        // It gets the plain refusal it knows, and its next line still goes through.
        expect(yield* older.line(line("nobody")), kind).toMatchObject({ _tag: "refused" });
        if (!naming.includes(kind) || kind.startsWith("input")) continue;
        expect(text(yield* older.line(line("nobody"))), kind).toBe(
          "The project could not accept this line.",
        );
        down = true;
        const id = delivery("offline" + index);
        expect(text(yield* laptop.line(line("nobody"), id)), kind).toBe("pending");
        down = false;
        yield* laptop.sync;
        expect(text(yield* laptop.line(line("nobody"), id)), kind).toMatch(
          /^r\d+ not sent · No @nobody here\. Check the name and try again\.$/u,
        );
        expect(yield* f.rows, kind).toEqual(before);
      }
      expect(reasons).toEqual([]);
    }).pipe(Effect.scoped),
);

const controls = ["pause", "resume", "stop", "kill"].map((word) => ({
  kind: word,
  line: (name: string) => `${word} @${name}${/stop|kill/u.test(word) ? " --yes" : ""}`,
}));
const all = [...kinds.map((kind) => ({ kind, line: ways[kind]!.line })), ...controls];

// Plant: a different answer for a hidden name.
it.live.prop(
  "C1.6 a name its asker may not see reads exactly like one that nobody holds, for every way to name, on the project and on a laptop",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      yield* f.step("base");
      yield* f.add("public", "closed", "closed", "own");
      // One process is in a room that is closed to Noor. The other is another person's agent.
      yield* f.offer("hidden", "closed");
      yield* f.agent(f.people.ada, "others", "live");
      const places: Record<string, Pick<Effect.Success<ReturnType<Lab["connected"]>>, "line">> = {
        project: yield* f.connected([f.guest]),
        laptop: yield* f.joined(f.people.noor),
      };
      for (const [place, prompt] of Object.entries(places))
        for (const { kind, line } of all) {
          const ask = (name: string) =>
            Effect.map(prompt.line(line(name)), (reply) => JSON.stringify(reply));
          const missing = yield* ask("nobody");
          expect(missing, place + ", " + kind).toContain('"refused"');
          for (const name of ["hidden", "others"])
            expect((yield* ask(name)).replaceAll(name, "nobody"), place + ", " + kind).toBe(
              missing,
            );
        }
    }).pipe(Effect.scoped),
  depth,
);

/** What a person can type after `@` in fabsh, and no process can have as its name. */
const typed = Schema.String.check(
  Schema.isPattern(/^(?:[A-Z_][A-Za-z0-9_-]{0,6}|[a-z0-9][a-z0-9-]{0,3}[A-Z][A-Za-z0-9_-]{0,3})$/u),
);
const holders = ["nobody", "an agent of the asker", "a step"] as const;

// Plants: make a process name of the typed word in the refusal, in the look-up of an agent, of a job, and of a job to stop.
for (const holder of holders)
  it.live.prop(
    `C1.7 a name that no process can have, and that ${holder} has, is answered like any other for every way to name, and the next line works, on the project and on a laptop`,
    { ...draws, name: typed },
    ({ name, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* lab(draw);
        const { noor } = f.people;
        yield* f.step("base");
        // An agent whose name no process can have never runs, and the installer's process does not answer in its place.
        if (holder === "an agent of the asker") {
          yield* f.join(noor, name);
          yield* f.alias(name, yield* f.offer("spare"));
        }
        const step = holder === "a step" ? yield* f.step(name) : undefined;
        const older = yield* f.joined(noor, (exchange) => (op) => {
          const { names: _, ...rest } = op as typeof op & { names?: true };
          return exchange(rest as typeof op);
        });
        const project = yield* f.connected([f.guest]);
        const places = { project, laptop: yield* f.joined(noor), older };
        for (const [place, prompt] of Object.entries(places)) {
          for (const { kind, line } of all) {
            const told = [place, holder, line(name)].join(", ");
            const way = ways[kind];
            // A stop ends the step, so the last place alone would find it gone.
            if (step && !way) continue;
            const before = yield* f.settled.pipe(Effect.andThen(f.rows));
            const reply = yield* prompt.line(line(name));
            if (step) expect(yield* meant(f, reply, way!.at), told).toBe(step.id);
            else {
              const said = way ? way.no(name) : words.job;
              const plain = place === "older" && naming.includes(kind) && !kind.startsWith("input");
              expect(text(reply), told).toBe(
                plain ? "The project could not accept this line." : said,
              );
              expect(yield* f.rows, told).toEqual(before);
            }
            expect(yield* prompt.line("@base note"), told).toMatchObject({ _tag: "accepted" });
          }
          expect(yield* prompt.line("bot"), place).toMatchObject({ _tag: "accepted" });
        }
        const [mention] = yield* project.post("@" + name + " hello");
        expect(mention?.to?.id, holder).toBe(
          holder === "an agent of the asker" ? undefined : step?.id,
        );
        if (step) {
          for (const [place, prompt] of Object.entries(places))
            for (const { kind, line } of controls.slice(0, 2))
              expect(yield* prompt.line(line(name)), place + ", " + kind).toMatchObject({
                _tag: "accepted",
              });
          expect(yield* places.laptop.line("stop @" + name + " --yes")).toMatchObject({
            _tag: "ending",
          });
          expect(text(yield* project.line("@" + name + " note"))).toBe(words.job);
        }
      }).pipe(Effect.scoped),
    depth,
  );

// Fixed: the whole class of names is drawn above. This is the one path through a lost connection.
it.live(
  "C1.7 scenario: a launch typed offline with a name that no process can have is refused on the reconnect, and the next line works",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      let down = false;
      const laptop = yield* f.joined(
        f.people.noor,
        (exchange) => (op) =>
          Effect.suspend(() => (down ? Effect.fail(failed("temporary")()) : exchange(op))),
      );
      for (const [index, name] of ["Nobody", "_x"].entries()) {
        down = true;
        const id = delivery("offline" + index);
        expect(text(yield* laptop.line("bot --by @" + name, id))).toBe("pending");
        down = false;
        yield* laptop.sync;
        expect(text(yield* laptop.line("bot --by @" + name, id))).toBe(
          `r${index + 1} not sent · ${words.named(name)}`,
        );
        expect(yield* laptop.line("bot")).toMatchObject({ _tag: "accepted" });
      }
    }).pipe(Effect.scoped),
);

// Fixed: one script. Plants: make a process name of the role; refuse the role before the use of the room.
it.live(
  "C1.7 scenario: a script whose role no process can fill is refused until a binding fills it",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      yield* f.step("base");
      const older = yield* f.joined(f.people.noor, (exchange) => (op) => {
        const { names: _, ...rest } = op as typeof op & { names?: true };
        return exchange(rest as typeof op);
      });
      const places = {
        project: yield* f.connected([f.guest]),
        laptop: yield* f.joined(f.people.noor),
        older,
      };
      for (const [place, { line }] of Object.entries(places)) {
        const reply = yield* line("loose");
        expect(text(reply), place).toBe(
          place === "older"
            ? "The project could not accept this line."
            : "No @Own here. Choose a process for it: with { Own: @name }.",
        );
        expect(yield* line("loose with { Own: @base }"), place).toMatchObject({ _tag: "accepted" });
      }
      // In a room that she may read and not use, she hears that, and nothing about the role.
      yield* f.add("public", "closed", "closed", "own");
      yield* f.grant("closed", "reader");
      const here = "/public/closed";
      const reading = {
        project: yield* f.connected([f.guest], here),
        laptop: yield* f.joined(f.people.noor, undefined, here),
      };
      expect(text(yield* reading.project.line("loose"))).toBe(
        "The computer cannot accept this line.",
      );
      expect(text(yield* reading.laptop.line("loose"))).toBe(
        "The project could not accept this line.",
      );
    }).pipe(Effect.scoped),
);

// Plants: ask for the agent before the job; ask for the job alone.
it.live.prop(
  "C1.8 pause, resume and stop mean a job of the room before the asker's own agent, and never the agent",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ada, noor } = f.people;
      const job = yield* f.job("scout");
      yield* f.agent(noor, "scout", "live");
      yield* f.agent(noor, "kite", "live");
      yield* f.offer("kite");
      const prompts = {
        ada: yield* f.connected([f.host]),
        noor: yield* f.connected([f.guest]),
        "ada's laptop": yield* f.joined(ada),
        "noor's laptop": yield* f.joined(noor),
      };
      for (const [who, { line }] of Object.entries(prompts)) {
        for (const word of ["pause", "resume"]) {
          const reply = yield* line(word + " @scout");
          expect(reply, who + ", " + word).toMatchObject({ _tag: "accepted" });
          const held = (yield* read(f.ledger, "os/pauses")).at(-1)!;
          expect(JSON.stringify(held.body), who + ", " + word).toContain(job.id);
          if (who.startsWith("noor"))
            expect(text(yield* line(word + " @kite")), who + ", " + word).toBe(words.job);
        }
        const stop = yield* line("stop @scout");
        expect(JSON.stringify(stop), who).toContain("Job " + job.id);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: check `use` for a start alone; take every message called `edge` for a connection.
it.live.prop(
  "C1.9 an argument, a binding and an input need the use of the process they name, and a connection joins no process outside the room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const base = yield* f.step("base");
      yield* f.add("public", "closed", "closed", "own");
      const hidden = yield* f.offer("hidden", "closed");
      yield* f.grant("closed", "reader");
      const places = {
        project: yield* f.connected([f.guest]),
        laptop: yield* f.joined(f.people.noor),
      };
      for (const may of [false, true]) {
        if (may) yield* f.grant("closed", "user");
        for (const [place, prompt] of Object.entries(places))
          for (const kind of kinds) {
            const { line, at } = ways[kind]!;
            const told = [place, kind, may ? "may use" : "may read"].join(", ");
            const before = yield* f.settled.pipe(Effect.andThen(f.jobs));
            const mail = yield* read(f.ledger, "inbox/" + base.name);
            const reply = yield* prompt.line(line("hidden"));
            if (may && !ends.includes(kind)) {
              expect(yield* meant(f, reply, at), told).toBe(hidden.id);
              continue;
            }
            expect(reply, told).toMatchObject({ _tag: "refused" });
            if (ends.includes(kind)) expect(text(reply), told).toBe(outside.text);
            expect(yield* f.settled, told).toEqual(before);
            expect(yield* read(f.ledger, "inbox/" + base.name), told).toEqual(mail);
          }
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: ask for the agent before the step that is gone; take the agent for an end of a connection.
it.live.prop(
  "C1.10 a connection joins steps of the room alone: a step that is gone tells its own story, also to one who has an agent of its name, and an agent is no end",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      yield* f.step("base");
      yield* f.step("scout");
      yield* f.quit("scout");
      yield* f.agent(f.people.noor, "scout", "live");
      yield* f.agent(f.people.noor, "kite", "live");
      const places = {
        ada: yield* f.connected([f.host]),
        noor: yield* f.connected([f.guest]),
        "noor's laptop": yield* f.joined(f.people.noor),
      };
      const before = yield* f.settled.pipe(Effect.andThen(f.rows));
      for (const [place, { line }] of Object.entries(places)) {
        // From a laptop the project answers a finished source with its plain refusal, whoever asks.
        expect(text(yield* line("@scout: told -> @base.note")), place).toMatch(
          place === "noor's laptop"
            ? /^The project could not accept this line\.$/u
            : /^not connected · @scout already finished\./u,
        );
        const others = [ways["from"]!, ways["to"]!].map((way) => way.line("kite"));
        for (const other of others)
          expect(text(yield* line(other)), place + ", " + other).toBe(
            place === "ada" ? words.job : outside.text,
          );
        expect(yield* f.rows, place).toEqual(before);
      }
    }).pipe(Effect.scoped),
  depth,
);
