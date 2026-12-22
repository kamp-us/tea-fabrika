import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, Change } from "@kalfa/identity";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { removal } from "./MiniMember.ts";
import { failed } from "./ProjectFile.ts";
import { type Computer, world, type World } from "./Removal.test-support.ts";
import { removing } from "./RemovalCommand.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Link = Effect.Success<ReturnType<World["enter"]>>;
type Options = Parameters<typeof removing>[1];
const terminal =
  (link: Pick<Link, "exchange">, { device, prepared }: Computer, changes: Partial<Options> = {}) =>
  (line: string) =>
    removing(line, {
      exchange: link.exchange,
      device: Effect.succeed(device),
      prepared,
      ...changes,
    });
// Every line below is the owner's approved text, letter for letter.
it.effect.prop(
  "format: the approved lines say what leaves, who may do it and how it ended, and never a key",
  draws,
  (draw) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 11, 22, 12));
      const w = yield* world({ ...draw, order: true }, { a: 1, b: 2 });
      const [a] = w.of("a") as [Computer];
      const [b2, b3] = w.of("b") as [Computer, Computer];
      expect([a.number, b2.number, b3.number]).toEqual([1, 2, 3]);
      const summon = (name: string, by: Computer) =>
        w.submit(
          Change.Joined.make({
            project: w.project,
            agent: { id: AgentId.make("agent:" + name), name: AgentName.make(name) },
          }),
          by.device,
        );
      yield* summon("scout", b2);
      for (const name of ["scout3", "forge", "scribe"]) yield* summon(name, b3);
      const before = yield* w.changes();
      const link = yield* w.enter(w.host, a);
      const ask = terminal(link, a);
      const said: string[] = [];
      const says = Effect.fnUntraced(function* (
        command: Effect.Effect<{ say: readonly string[] } | undefined>,
        ...lines: string[]
      ) {
        const reply = yield* command;
        expect(reply?.say).toEqual(lines);
        said.push(JSON.stringify(reply));
      });
      yield* says(
        ask("computers"),
        "1 · a · added 22 December 2026 · connected now · this computer",
        "2 · b · added 22 December 2026",
        "3 · b · added 22 December 2026",
      );
      yield* says(
        ask("remove 2"),
        "Remove computer 2, b's? It can't connect again. 1 agent leaves with it: scout.",
        "Type remove 2 yes to do it.",
      );
      yield* says(
        ask("remove 3"),
        "Remove computer 3, b's? It can't connect again. 3 agents leave with it: scout3, forge, scribe.",
        "Type remove 3 yes to do it.",
      );
      for (const end of ["", " yes"]) {
        yield* says(
          ask("remove 1" + end),
          "This is the computer you're using. To remove it, type revoke-self.",
        );
        yield* says(
          ask("remove 7" + end),
          "There is no computer 7. Type computers to see the list.",
        );
        for (const change of [
          { device: Effect.fail(failed("storage")()) },
          { device: Effect.succeed(b2.device) },
        ])
          yield* says(
            terminal(link, a, change)("remove 2" + end),
            "This computer can't sign a removal. Use the one you set up first.",
          );
      }
      const mine = yield* w.enter(w.host, b3);
      yield* says(
        terminal(mine, b3)("remove 1 yes"),
        "Only the project's owner can remove computer 1.",
      );
      // Nothing asked so far changed anything.
      expect(yield* w.changes()).toEqual(before);

      // The reply is lost after the project saved it. The same line again tells.
      const lost: Pick<Link, "exchange"> = {
        exchange: (op) =>
          op._tag === "removeComputer"
            ? link.exchange(op).pipe(Effect.andThen(Effect.fail(failed("temporary")())))
            : link.exchange(op),
      };
      yield* says(
        terminal(lost, a)("remove 2 yes"),
        "Can't tell yet. Type the same line again to see.",
      );
      for (const line of ["remove 2 yes", "remove 2"])
        yield* says(ask(line), "Computer 2 was already removed.");
      yield* says(
        ask("computers"),
        "1 · a · added 22 December 2026 · connected now · this computer",
        "2 · b · added 22 December 2026 · removed 22 December 2026",
        "3 · b · added 22 December 2026 · connected now",
      );
      yield* says(ask("remove 3 yes"), "Computer 3 is removed.");
      // A removed laptop keeps the line it has today.
      for (const line of ["computers", "remove 1", "remove 1 yes"])
        yield* says(
          terminal(mine, b3)(line),
          "Check this laptop’s access on the project computer. [os.access]",
        );
      const offline = terminal({ exchange: () => Effect.fail(failed("temporary")()) }, a);
      for (const line of ["computers", "remove 2 yes"])
        yield* says(offline(line), "Waiting for the project.");
      expect(said.join("")).not.toMatch(/ed25519:|signature/u);
      for (const line of [
        "computer",
        "computers now",
        "remove",
        "remove two",
        "remove 02",
        "remove 2 no",
        "remove 2 yes yes",
        "remove -2",
        "removed 2",
      ])
        expect(yield* ask(line)).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "format: a computer that ended its own access is removed with the same lines, and then was already",
  draws,
  (draw) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 11, 22, 12));
      const w = yield* world({ ...draw, order: true }, { a: 1, b: 1, c: 1 });
      const [a] = w.of("a") as [Computer];
      const [b] = w.of("b") as [Computer];
      const [c] = w.of("c") as [Computer];
      yield* w.submit(
        Change.Joined.make({
          project: w.project,
          agent: { id: AgentId.make("agent:scout"), name: AgentName.make("scout") },
        }),
        b.device,
      );
      yield* removal(w.members, b.prepared, yield* w.revoke(b.prepared.key, b.device));
      const ask = terminal(yield* w.enter(w.host, a), a);
      const other = terminal(yield* w.enter(w.host, c), c);
      const row = "2 · b · added 22 December 2026 · removed 22 December 2026";
      expect((yield* ask("computers"))?.say[1]).toBe(row);
      for (const line of ["remove 2", "remove 2 yes"])
        expect((yield* other(line))?.say).toEqual([
          "Only b or the project's owner can remove computer 2.",
        ]);
      expect((yield* ask("remove 2"))?.say).toEqual([
        "Remove computer 2, b's? It can't connect again. 1 agent leaves with it: scout.",
        "Type remove 2 yes to do it.",
      ]);
      expect((yield* ask("remove 2 yes"))?.say).toEqual(["Computer 2 is removed."]);
      for (const each of [ask, other])
        for (const line of ["remove 2", "remove 2 yes"])
          expect((yield* each(line))?.say).toEqual(["Computer 2 was already removed."]);
      expect((yield* ask("computers"))?.say[1]).toBe(row);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "format: another member's computer names who can remove it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world({ ...draw, order: true }, { a: 1, b: 1, c: 1 });
      const [c] = w.of("c") as [Computer];
      const link = yield* w.enter(w.host, c);
      for (const end of ["", " yes"])
        expect((yield* terminal(link, c)("remove 2" + end))?.say).toEqual([
          "Only b or the project's owner can remove computer 2.",
        ]);
    }).pipe(Effect.scoped),
  depth,
);
