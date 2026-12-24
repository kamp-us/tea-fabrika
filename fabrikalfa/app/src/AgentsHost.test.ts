// What the project does with a no of its agents process, through its own real paid turns to the line under the post (ticket 4710).
// The project is a real one on a temporary file, as in the laws of `@kalfa/os` that it borrows. No socket, harness or container.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Mac from "@kalfa/agents/mac";
import { AgentId, AgentName, Change, Sender } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { SendDoor, type TurnHosts } from "@kalfa/os";
import { openWith, type PayingHost } from "@kalfa/os/node";
import { Process } from "@kalfa/program";
import { Context, Effect, Result, Schema } from "effect";

import { Door, RoomId } from "../../../kalfa/kernel/src/index.ts";
import { agentRooms } from "../../../kalfa/os/src/AgentRoom.ts";
import { mentionRows } from "../../../kalfa/os/src/MentionRows.ts";
import { receiver } from "../../../kalfa/os/src/Mentions.test-support.ts";
import { ReadsSignedOut } from "../../../kalfa/os/src/MentionTurns.ts";
import { delivery, fileOf, seed } from "../../../kalfa/os/src/node.test-support.ts";
import { version } from "../../../kalfa/os/src/Pack.test-support.ts";
import { ids } from "../../../kalfa/os/src/PaidTurns.test-support.ts";
import { read } from "../../../kalfa/os/src/Send.test-support.ts";
import { readAddress } from "../../../kalfa/os/src/Send.ts";
import { draws, fixture } from "../../../kalfa/os/src/Tree.test-support.ts";
import { refusing } from "./AgentsHost.ts";

const hosts: TurnHosts = {
  current: () => Result.fail("a mention has no ticket"),
  budget: () => Result.succeed(5),
};
const Mail = Schema.Struct({ _tag: Schema.String, data: Schema.JsonObject });
/** The one no that the line under a post says. */
const SIGNED_OUT = "The agent did not start: it is not signed in to Claude.";

// Plants: keep every no; keep none; give the installer a `signedOut` that does nothing.
it.live.prop(
  "H17 of every no of this computer, the line under the post says the signed-out one alone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const named = { id: AgentId.make("agent"), name: AgentName.make("helper") };
      yield* f.submit(Change.Joined.make({ project: f.project, agent: named }));
      const agent = Sender.cases.agent.make({ ...named, actsFor: f.owner });
      const own = yield* agentRooms(f.ledger, { project: f.project, sender: f.host })(agent.id);
      const file = yield* fileOf;
      const { program } = receiver();
      const name = Process.Name.make(agent.actsFor + "/" + agent.name);
      const release = version(draw.word);
      const scope = { _tag: "agent", agent, room: RoomId.make(own), requires: [] } as const;
      let host: PayingHost | undefined;
      const open = openWith(
        {
          file,
          programs: [program],
          versions: new Map([[program, release]]),
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.host],
          mentionTargets: [{ name, program, room: own, scope }],
        },
        (opened) => {
          host = opened;
          return Effect.succeed(Context.empty());
        },
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      const path = "/users/" + agent.actsFor + "/agents/" + agent.name;
      const { door, sendDoor } = yield* f.bind([f.host]);
      const project = yield* open;
      const started = yield* project
        .start({ room: own, name, id: delivery("summon") }, { name, program, version: release })
        .pipe(Effect.provideService(Door, door));
      expect(started._tag).toBe("started");
      const prompt = project.fabsh({});
      const at = <A, E, R>(run: Effect.Effect<A, E, R>) =>
        Effect.provideService(run, SendDoor, sendDoor);
      /** The lines under the posts, as a prompt that reads the new word gets them. */
      const shown = Effect.gen(function* () {
        const { display } = yield* prompt.prompt(path);
        const { pin, page } = yield* display;
        const { rows } = yield* page!({
          _tag: "personal",
          read: pin,
          after: Revision.make(0),
          answers: true,
        });
        return rows.flatMap(mentionRows).map(({ text }) => text);
      }).pipe(at, Effect.provideService(ReadsSignedOut, true), Effect.scoped);
      const turns = host!.turns(hosts).own!;
      const refuse = refusing(turns.mentions);
      const inbox = "inbox/" + name;
      const expected: string[] = [];
      for (const [nth, why] of Mac.Sentence.literals.entries()) {
        const words = "@" + agent.name + " which rooms?";
        expect(yield* at(prompt.exec(path, "#" + words))).toMatchObject({ _tag: "accepted" });
        yield* host!.ledger.wait(inbox, Revision.make(nth));
        const mail = (yield* read(host!.ledger, inbox)).at(-1)!;
        const { send, message } = readAddress(mail.body);
        const { data } = Schema.decodeUnknownSync(Mail)(message);
        const { local: reference } = send;
        yield* turns.mentions.ask({ agent: agent.id, delivery: mail.id, reference, ...data });
        yield* refuse({ reference, why });
        const { turn, attempt } = ids(reference);
        yield* turns.record({ _tag: "refused", reference, turn, attempt });
        expected.push(
          "@" +
            agent.name +
            (why === SIGNED_OUT
              ? " is not signed in, so it did not start. Nothing was paid."
              : " could not start. Nothing was paid."),
        );
        expect(yield* shown, why).toEqual(expected);
      }
      expect(expected.filter((line) => line.includes("not signed in"))).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 2 }, timeout: 60_000 },
);
