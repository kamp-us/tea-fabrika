// What a chat may be sent (ticket 4710): one text that begins with the project's own words. Everything else is refused before
// it is sent, and an ordinary harness is not asked. A computer in memory stands in for the containers, and a scripted peer for
// the adapter. So this says nothing about what Claude Code does with a text that it gets.
import { readFileSync } from "node:fs";

import type { ContentBlock } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { AgentName, HumanId } from "@kalfa/identity";
import { type Cause, Effect, Schema } from "effect";

import { OPENING, REVIEW, right as files, textOf } from "./Chat.test-support.ts";
import { answered, chat } from "./ChatWorld.test-support.ts";
import { scripted } from "./Claude.test-support.ts";
import { opens } from "./internal/opening.ts";
import { minute } from "./MacApart.test-support.ts";
import { mentions, speak } from "./MacMention.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";
import { reach } from "./ProgramTurn.test-support.ts";

const runs = { arbitrary: { runs: 8 } };
/** What can stand before a command: nothing, spaces, line breaks, and signs that nobody sees. */
const Before = Schema.Literals([
  "",
  " ",
  "\t",
  "\n",
  "\r\n\n",
  "\u00a0",
  "\u200b",
  "\ufeff",
  "\u2060",
  "\u202e",
]);
const Command = Schema.Literals(["/heapdump", "/mcp", "! cat x", "/", ""]);
/** Texts that begin with a person's words, or with words of the project that are not these. */
const starts = {
  "a command": (before: string, command: string) => before + command,
  "a command before the project's words": (before: string, command: string) =>
    `${before}${command || "x "}\n${OPENING}`,
  "a sign before the project's words": (before: string) => (before || " ") + OPENING,
  "the words of another version": (before: string, command: string) =>
    `ada wrote to you in a room of a project. The message follows.\n\n${before}${command}`,
  "the project's words cut short": () => OPENING.trimEnd(),
  "a name that is a command": (_: string, command: string) => (command || "/x") + OPENING.slice(3),
} as const;
const Start = Schema.Literals(Object.keys(starts) as (keyof typeof starts)[]);
const bad = { how: Start, before: Before, command: Command };
const textOfBad = (draw: { how: keyof typeof starts; before: string; command: string }) =>
  starts[draw.how](draw.before, draw.command);
/** What a person can write behind the project's words. */
const words = { before: Before, command: Command, long: Schema.Boolean };
const wordsOf = (draw: { before: string; command: string; long: boolean }) =>
  draw.before + draw.command + (draw.long ? "word ".repeat(200_000) : "");

const text = (text: string): ContentBlock => ({ type: "text", text });

// Plants: take any text; look for the words anywhere; allow a second part; look at the first part alone; let a name be of any
// length; ignore the case of letters, which lets the Kelvin sign in as a K too.
it.effect.prop(
  "W1 only one text that begins with the project's words has the shape, whoever asks and whatever follows",
  { ...bad, asker: HumanId, name: AgentName, person: HumanId, more: Schema.String },
  (draw) =>
    Effect.sync(() => {
      const behind = `mentioned you in a room of a project. The message follows.\n${draw.more}`;
      const good = [
        `${draw.asker} ${behind}`,
        `${draw.name}, an agent of ${draw.person}, ${behind}`,
      ];
      for (const one of good) {
        expect(opens([text(one)])).toBe(true);
        const others: ContentBlock[] = [
          text(""),
          text(one),
          { type: "resource_link", uri: "/heapdump", name: "x" },
          { type: "resource", resource: { uri: "file:///x", text: "x" } },
          { type: "image", data: "", mimeType: "image/png" },
          { type: "audio", data: "", mimeType: "audio/wav" },
        ];
        for (const other of others) {
          expect(opens([text(one), other])).toBe(false);
          expect(opens([other, text(one)])).toBe(false);
        }
        // A kind that a later version of the protocol may bring.
        others.push({ type: "later", text: one } as unknown as ContentBlock);
        for (const other of others.slice(2)) expect(opens([other])).toBe(false);
        expect(opens([{ type: "text", text: one, annotations: { priority: 1 } }])).toBe(false);
      }
      for (const no of ["a".repeat(65), "\u212a"])
        for (const one of [no, `${no}, an agent of ada,`, `ada, an agent of ${no},`])
          expect(opens([text(`${one} ${behind}`)]), one).toBe(false);
      expect(opens([text(OPENING.toUpperCase())])).toBe(false);
      expect(opens([])).toBe(false);
      expect(opens([text(textOfBad(draw))]), draw.how).toBe(false);
    }),
  { arbitrary: { runs: 100 } },
);

/** The kinds of failure that the private log was told. */
const kinds = (errors: readonly Cause.Cause<unknown>[]) =>
  errors.flatMap(({ reasons }) =>
    reasons.map((reason) => (reason._tag === "Fail" ? Object(reason.error)._tag : reason._tag)),
  );

// Plants: ask nobody; ask after the prompt is sent; answer as a harness that failed, so the turn is paid or unknown.
it.effect.prop(
  "W2 a chat is sent nothing else: the turn never started and cost nothing, also after a restart, and the talk goes on",
  { ...inputs, ...bad },
  ({ how, before, command, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const sent = () => f.p.calls.filter(({ method }) => method === "session/prompt").length;
      const right = yield* f.send();
      yield* answered(f, right);
      const wrong = textOfBad({ how, before, command });
      const reference = yield* f.issue(f.work, wrong);
      yield* f.deliver(reference);
      yield* reach("the end of the turn", () => f.outcomes(reference).length > 0);
      expect(f.outcomes(reference)).toEqual(["refused"]);
      expect(sent()).toBe(1);
      const { ends, cost } = f.paid.shown(reference);
      expect(ends).toEqual(["refused"]);
      expect(cost ?? null).toBeNull();
      // One line for the person at this computer, and none of the words.
      expect(kinds(f.errors)).toEqual(["NoSession"]);
      expect(f.refusals).toEqual([]);
      const now = yield* f.life();
      yield* now.moved;
      yield* minute;
      // Its step asks again after a restart, and hears the same.
      expect(new Set(f.outcomes(reference))).toEqual(new Set(["refused"]));
      // As after any turn that was lost, a job goes on once somebody opens it again. A mention does so by itself, as W3 says.
      yield* now.host.reopen(f.origin, right);
      yield* answered(f, yield* f.send());
      expect(sent()).toBe(2);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 24 } },
);

// Plants: cut the words; trim them; ask about the words of the post and not of the whole prompt.
it.effect.prop(
  "W3 a mention reaches a chat whole, whatever its post says, and one with an older version's words does not",
  { ...inputs, ...words, restart: Schema.Boolean },
  ({ before, command, long, restart, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      f.parts.chat = true;
      f.parts.image = REVIEW;
      f.box.rebuild(REVIEW);
      f.box.inside.look = () => Effect.succeed(textOf(files()));
      const peer = scripted(undefined, () => f.job.p.row);
      f.box.inside.spawn = () => (command) => peer.spawner.spawn(command);
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      const bare = { transport: () => Effect.succeed([]) };
      const one = yield* f.life(undefined, bare);
      const post = wordsOf({ before, command, long });
      f.at.text = OPENING;
      // With a restart the prompt was issued, and the process ended before it was sent.
      f.door.up = !restart;
      const first = yield* f.mention(post);
      yield* minute;
      if (restart) {
        expect(f.texts()).toEqual([]);
        one.end();
        const two = yield* f.life(undefined, bare);
        yield* two.host.takeUp;
        f.door.up = true;
        yield* minute;
        yield* minute;
      }
      expect(f.answers(first)).toEqual(["ended"]);
      const again = yield* f.mention("again");
      yield* minute;
      expect(f.answers(again)).toEqual(["ended"]);
      const sent = [post, "again"].map((words) => OPENING + "\n\n" + words);
      expect(f.texts()).toEqual(sent);
      f.at.text = "You were mentioned in a room.";
      const older = yield* f.mention(post);
      yield* minute;
      expect(f.answers(older)).toEqual(["refused"]);
      expect(f.answered.has(older)).toBe(false);
      expect(f.texts()).toEqual(sent);
      f.at.text = OPENING;
      const last = yield* f.mention("last");
      yield* minute;
      expect(f.answers(last)).toEqual(["ended"]);
      expect(f.texts()).toEqual([...sent, OPENING + "\n\nlast"]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 16 } },
);

// Plant: ask for every harness.
it.effect.prop(
  "W4 it is off for every harness but a chat: the same texts reach a script as they are",
  { ...inputs, ...bad },
  ({ how, before, command, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw, { script: true });
      const wrong = textOfBad({ how, before, command });
      const reference = yield* f.issue(f.work, wrong);
      yield* f.deliver(reference);
      yield* reach("the end of the turn", () => f.outcomes(reference).length > 0);
      expect(f.outcomes(reference)).toEqual(["ended"]);
      const prompts = f.p.calls.filter(({ method }) => method === "session/prompt");
      expect(prompts.map(({ params }) => Object(params).prompt)).toEqual([[text(wrong)]]);
      expect(f.errors).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: export it from an entry.
it("W5 no entry of the package gives the check away", async () => {
  const { exports } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const entry of Object.keys(exports).filter((one) => !one.endsWith(".json"))) {
    const all: object = await import(entry.replace(/^\./, "@kalfa/agents"));
    expect(Object.values(all), entry).not.toContain(opens);
  }
});
