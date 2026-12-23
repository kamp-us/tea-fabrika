import { expect, it } from "@effect/vitest";
import type { Reply } from "@kalfa/fabsh";
import { type ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema } from "effect";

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
import { depth, draws } from "./Tree.test-support.ts";

const fixed = { id: 5, word: 7, order: false };
const kinds = Object.keys(ways);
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
    case "unregistered":
    case "ended":
      return "nobody";
    case "none":
    case "left":
      return top?.id ?? "nobody";
  }
};

// Plants: drop the asker; swap the step and the agent; go on after an agent that cannot be reached; keep the old order in Posts.ts.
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
      const half = states.length / 2;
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
            expect(got, told + ", as " + kind).toBe(want === "nobody" ? no(name) : want);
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
          expect(yield* meant(f, yield* prompt.line(line("scout")), at), kind).toBe(scout.id);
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

const controls = ["pause", "resume", "stop"].map((word) => ({
  kind: word,
  line: (name: string) => `${word} @${name}${word === "stop" ? " --yes" : ""}`,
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
