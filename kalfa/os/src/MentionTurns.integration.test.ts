// Q1: an installed project on a real file goes on with one mention wherever it was closed. Only `openWith` proves what a host of the
// project gets, and only a file proves that nothing needed was kept in memory.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, Change, Sender } from "@kalfa/identity";
import { Door, RoomId } from "@kalfa/kernel";
import { Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Arbitrary, Context, Effect, Result, Schema } from "effect";

import { agentRooms } from "./AgentRoom.ts";
import { SendDoor, type TurnHosts } from "./index.ts";
import { mentionRows } from "./MentionRows.ts";
import { receiver } from "./Mentions.test-support.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith, type PayingHost } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { ids } from "./PaidTurns.test-support.ts";
import { read } from "./Send.test-support.ts";
import { readAddress } from "./Send.ts";
import { draws, fixture } from "./Tree.test-support.ts";

const hosts: TurnHosts = {
  current: () => Result.fail("a mention has no ticket"),
  budget: () => Result.succeed(5),
};
const Mail = Schema.Struct({ _tag: Schema.String, data: Schema.JsonObject });
const closes = Arbitrary.schema(Schema.Literals(["everywhere", "nowhere"]));

// Plants: give the installer no `mentions`; leave the states out of what a laptop reads; look the turn up in memory.
it.live.prop(
  "Q1 a project that is closed after any step of a mention goes on to one answer, and its writer reads each state",
  { ...draws, closes },
  ({ closes, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      // The one who opened the project summoned an agent of their own.
      const named = { id: AgentId.make("agent"), name: AgentName.make("helper") };
      yield* f.submit(Change.Joined.make({ project: f.project, agent: named }));
      const agent = Sender.cases.agent.make({ ...named, actsFor: f.owner });
      const own = yield* agentRooms(f.ledger, { project: f.project, sender: f.host })(agent.id);
      // The project gives an agent these three when it makes its room. That code comes with pull request 4592, so this setup does it.
      for (const relation of ["agentReader", "agentWriter", "agentUser"])
        yield* f.grant(own, relation, "agent:agent", "Write", f.host);
      const file = yield* fileOf;
      const { program } = receiver();
      const name = Process.Name.make(agent.actsFor + "/" + agent.name);
      const release = version(draw.word);
      const scope = { _tag: "agent", agent, room: RoomId.make(own), requires: [] } as const;
      const options = {
        file,
        programs: [program],
        versions: new Map([[program, release]]),
        computer: { _tag: "project", project: f.project, place: f.computer },
        senders: [f.host],
        mentionTargets: [{ name, program, room: own, scope }],
      } as const;
      let host: PayingHost | undefined;
      const open = openWith(options, (opened) => {
        host = opened;
        return Effect.succeed(Context.empty());
      });
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      const path = "/users/" + agent.actsFor + "/agents/" + agent.name;
      const { door, sendDoor } = yield* f.bind([f.host]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const project = yield* open;
          const answer = yield* project
            .start({ room: own, name, id: delivery("summon") }, { name, program, version: release })
            .pipe(Effect.provideService(Door, door));
          expect(answer._tag).toBe("started");
        }),
      );
      const life = Effect.gen(function* () {
        const project = yield* open;
        const prompt = project.fabsh({});
        const at = <A, E, R>(run: Effect.Effect<A, E, R>) =>
          Effect.provideService(run, SendDoor, sendDoor);
        /** What a prompt shows of the room, though its person never joined it. */
        const shown = Effect.gen(function* () {
          const { display } = yield* prompt.prompt(path);
          const { pin, page } = yield* display;
          const pull = { read: pin, after: Revision.make(0), answers: true } as const;
          const { rows } = yield* page!({ _tag: "personal", ...pull });
          return {
            lines: rows.flatMap(mentionRows).map(({ text }) => text),
            said: rows.flatMap(({ author, words }) => (author._tag === "agent" ? [words] : [])),
          };
        }).pipe(at, Effect.scoped);
        const { own: mine } = host!.turns(hosts);
        return {
          say: (words: string) => at(prompt.exec(path, "#" + words)),
          shown,
          turns: mine!,
          ledger: host!.ledger,
        };
      });
      type Life = Effect.Success<typeof life>;
      const words = "@" + agent.name + " which rooms?";
      let held: { readonly reference: string } & Schema.JsonObject = { reference: "" };
      let mine = ids();
      const steps: readonly (readonly [string, (now: Life) => Effect.Effect<unknown, unknown>])[] =
        [
          [
            "received",
            ({ say, ledger }) =>
              Effect.gen(function* () {
                expect(yield* say(words)).toMatchObject({ _tag: "accepted" });
                yield* ledger.wait("inbox/" + name, Revision.make(0));
                const [mail] = yield* read(ledger, "inbox/" + name);
                const { send, message } = readAddress(mail!.body);
                const { data } = Schema.decodeUnknownSync(Mail)(message);
                const { local: reference } = send;
                held = { agent: agent.id, delivery: mail!.id, reference, ...data };
                mine = ids(reference);
              }),
          ],
          ["received", ({ turns }) => turns.mentions.ask(held)],
          ["is working", ({ turns }) => turns.admit(mine)],
          [
            "is working",
            ({ turns }) =>
              Effect.map(turns.mentions.words(mine), (said) => expect(said).toBe(words)),
          ],
          [
            "is working",
            ({ turns }) => turns.record({ _tag: "ended", ...mine, reason: "end_turn" }),
          ],
          [
            "",
            ({ turns }) =>
              turns.mentions.answer(held.reference, {
                reason: "end_turn",
                text: "@nobody None.",
                whole: true,
              }),
          ],
        ];
      const go = Effect.fnUntraced(function* (now: Life, [line, step]: (typeof steps)[number]) {
        yield* step(now);
        expect((yield* now.shown).lines).toEqual(line ? ["@" + agent.name + " " + line] : []);
      });
      if (closes === "nowhere")
        yield* Effect.scoped(
          Effect.flatMap(life, (now) => Effect.forEach(steps, (step) => go(now, step))),
        );
      else
        for (const step of steps)
          yield* Effect.scoped(Effect.flatMap(life, (now) => go(now, step)));
      yield* Effect.scoped(
        Effect.gen(function* () {
          const now = yield* life;
          for (const text of ["second", "third"])
            yield* now.turns.mentions.answer(held.reference, {
              reason: "end_turn",
              text,
              whole: true,
            });
          expect(yield* now.shown).toEqual({ lines: [], said: ["@nobody None."] });
          expect(yield* read(now.ledger, "inbox/" + name)).toHaveLength(1);
          const kinds = (yield* read(now.ledger, "os/turns")).map(({ type }) => type);
          expect(kinds).toEqual(["mention", "yes", "told"]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 4 }, timeout: 60_000 },
);
