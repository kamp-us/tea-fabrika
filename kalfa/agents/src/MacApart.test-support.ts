// The usual world of the Mac laws, with the project's half behind a door that a law can shut.
import { Unreachable } from "@kalfa/ledger";
import { Effect, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { unavailable } from "./ledger/history.ts";
import { fixture, type Install } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { type Mentions, withMentions } from "./program.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
type People = Omit<Effect.Success<ReturnType<Mac.Sessions["current"]>>, "refuse">;
/** Time for one more look at every turn that waits. */
export const look = Effect.andThen(TestClock.adjust("5 seconds"), rest);
export const minute = Effect.gen(function* () {
  yield* TestClock.adjust("56 seconds");
  yield* rest;
  yield* look;
  yield* look;
});
const shut = unavailable(new Unreachable({ cause: Redacted.make("the project is away") }));

/** One question to the project. Only `allowed` has an action. */
export interface Question {
  readonly what: keyof Mac.ProjectSide | "lookup" | "send";
  readonly action?: Mac.Ask["action"];
}

type Words = NonNullable<Parameters<Install>[1]["project"]["words"]>;
/** The usual world, with the project behind a door. */
export const apart = Effect.fnUntraced(function* (
  draw: Draw,
  script?: Parameters<typeof fixture>[1],
  /** What the project knows of posts, when a law mentions the agent. */
  posts?: Mentions & { readonly words?: Words },
) {
  const door = {
    /** The questions whose answer does not arrive. */
    shut: [] as (keyof Mac.ProjectSide)[],
    /** Whether this one answer is lost: the project is away for a moment, or something of ours broke. */
    lost: undefined as ((question: Question) => "away" | "a fault" | undefined) | undefined,
    /** Who stands behind a request, when a law gives each request people of its own. */
    people: undefined as ((ask: Mac.Ask, usual: People) => People) | undefined,
    /** While false, the agent's own process has not come back yet. */
    up: true,
    asks: [] as Mac.Ask[],
    /** What the question about rooms was asked about: a job's room, and the agent whose own room counts too. */
    rooms: [] as { readonly room: string; readonly agent: string }[],
    /** Each sentence as it arrived. */
    told: [] as { readonly reference: string; readonly why: string }[],
    /** How many of the next sentences do not arrive. */
    lose: 0,
    /** Runs once a sentence arrived. */
    arrived: undefined as (() => void) | undefined,
    side: undefined as Omit<Mac.ProjectSide, "refuse"> | undefined,
  };
  const through = <A, E, R>(
    what: Question["what"],
    answer: Effect.Effect<A, E, R>,
    action?: Mac.Ask["action"],
  ) =>
    Effect.suspend((): Effect.Effect<A, E | typeof shut, R> => {
      const lost = door.lost?.({ what, ...(action ? { action } : {}) });
      if (lost === "a fault") return Effect.die(new Error("a fault of ours"));
      return lost || door.shut.some((one) => one === what) ? shut : answer;
    });
  const install: Install = Effect.fnUntraced(function* (book, host, { current, mayUse, ...local }) {
    const side = yield* Mac.projectSide({
      current: (ask) =>
        Effect.map(current(ask.origin, ask.action), ({ origin, senders, owner, payer }) => {
          const usual = { origin, senders, owner, payer };
          return door.people ? door.people(ask, usual) : usual;
        }),
      mayUse: (sender, origin) =>
        Effect.suspend(() => {
          door.rooms.push({ room: origin.work.room, agent: origin.work.agent });
          return mayUse(sender, origin);
        }),
    });
    door.side = side;
    const asked: typeof host = {
      ...host,
      lookup: (input) => through("lookup", host.lookup(input)),
      send: (receipt, message) => through("send", host.send(receipt, message)),
      project: { ...host.project, ...(posts?.words ? { words: posts.words } : {}) },
    };
    const worker = yield* Mac.makeApart(book, asked, local, {
      allowed: (ask) =>
        through(
          "allowed",
          Effect.suspend(() => {
            door.asks.push(ask);
            return Effect.map(side.allowed(ask), (is) => ({ ...is, up: is.up && door.up }));
          }),
          ask.action,
        ),
      summoned: (ask) =>
        through(
          "summoned",
          Effect.map(
            side.summoned(ask),
            Option.map((one) => (one.life === "up" && !door.up ? { ...one, life: "down" } : one)),
          ),
        ),
      refuse: (told) =>
        through(
          "refuse",
          Effect.suspend(() => {
            if (door.lose > 0) {
              door.lose--;
              return shut;
            }
            return Effect.sync(() => {
              door.told.push(told);
              door.arrived?.();
            });
          }),
        ),
    });
    return posts ? { ...worker, provider: withMentions(worker, posts) } : worker;
  });
  const f = yield* fixture(draw, script, 2, "window", undefined, install);
  const prompts = () => f.p.calls.filter((c) => c.method === "session/prompt").length;
  /** What this side told the step of one request. */
  const answers = (reference: string) =>
    f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
  return { ...f, door, prompts, answers, harness: f.answers };
});
