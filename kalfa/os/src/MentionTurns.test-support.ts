import { expect } from "@effect/vitest";
import { RoomId } from "@kalfa/kernel";
import { Ledger, Revision } from "@kalfa/ledger";
import { Context, Effect, Option, Result, Schema } from "effect";

import { agentRooms } from "./AgentRoom.ts";
import { setup } from "./Mentions.test-support.ts";
import { mentionRules, mentionTurns, type Place } from "./MentionTurns.ts";
import { ids, type Ids } from "./PaidTurns.test-support.ts";
import { PaidTurns } from "./PaidTurns.ts";
import { request } from "./Pause.test-support.ts";
import { decidePause } from "./Pause.ts";
import { history } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { PostAttempt, PostDecision, type Pull } from "./RoutingLedger.ts";
import { read, wrap } from "./Send.test-support.ts";
import { keyOf, readAddress } from "./Send.ts";
import { stamped } from "./Writers.ts";

const Decided = Schema.Struct({
  request: PostAttempt,
  decision: PostDecision,
  fingerprint: Schema.String,
});
const Said = Schema.Struct({ _tag: Schema.String, data: Schema.JsonObject });
type World = Effect.Success<ReturnType<typeof setup>>;
type Posted = Effect.Success<ReturnType<World["post"]>>;
type Chain = NonNullable<Parameters<World["session"]>[0]>;

/**
 * Ada is `guest`, a member who summoned Scout. Noor is `host`, whose command key opened the project. Beside Scout's own room are two
 * shared ones, where all three may read, write and use.
 */
export const talk = Effect.fnUntraced(function* (draw: Parameters<typeof setup>[0]) {
  const f = yield* setup(draw);
  const agent = yield* f.summon;
  const subject = "agent:" + encodeURIComponent(agent.id);
  const own = yield* agentRooms(f.ledger, { project: f.project, sender: f.host })(agent.id);
  // The project gives an agent these three when it makes its room. That code comes with pull request 4592, so this setup does it.
  const agentRights = ["agentReader", "agentWriter", "agentUser"] as const;
  for (const relation of agentRights) yield* f.grant(own, relation, subject, "Write", f.guest);
  // Noor may ask Ada's agent.
  yield* f.grant(own, "user", f.me, "Write", f.guest);
  const share = Effect.fnUntraced(function* (room: string) {
    yield* f.add("public", room, room, "own");
    yield* f.setup(room);
    for (const relation of ["reader", "writer", "user"]) yield* f.grant(room, relation);
    for (const relation of agentRights) yield* f.grant(room, relation, subject);
    return { room, path: "/public/" + room };
  });
  const shared = yield* share("team");
  const elsewhere = yield* share("elsewhere");
  const home = { room: own, path: "/users/" + agent.actsFor + "/agents/" + agent.name };
  /** Starts Scout's process. It can be started again once the first one released its name. */
  const launch = Effect.gen(function* () {
    const started = yield* f.start(
      agent.actsFor + "/" + agent.name,
      own,
      f.good.registration,
      false,
      { _tag: "agent", agent, room: RoomId.make(own), requires: [] },
    );
    f.targets.set("scout", started.binding);
    return started;
  });
  const scout = yield* launch;
  /** The project's own setting. The tests move it by hand. */
  const money: { budget: number | undefined; fail?: unknown } = { budget: 30 };
  /** Whether nobody is there to run a turn, as the app would say it. Nothing at first, as an app that says nothing. */
  const link: { away?: boolean } = {};
  const place: Place = {
    project: f.project,
    root: f.root,
    content: f.content,
    limit: 2000,
    as: (by) =>
      Effect.map(Effect.scoped(stamped(Context.make(Ledger, f.ledger), [by])), (w) => w.runner),
  };
  const scope = { project: f.project, computer: f.computer.place, root: f.root, own: f.host.key };
  const calls = mentionTurns(scope, f.host, place);
  const turns = PaidTurns.make(
    scope,
    {
      current: () => Result.fail("a mention has no ticket"),
      budget: () => (money.fail ? Result.fail(money.fail) : Result.succeed(money.budget)),
      away: () => link.away ?? false,
    },
    mentionRules(place),
  );
  const { runner } = yield* f.install([f.host]);
  const on = <A, E>(run: Effect.Effect<A, E, Ledger>, ledger = runner) =>
    Effect.provideService(run, Ledger, ledger);
  /** What Scout's step holds of a mention that reached its inbox. */
  const heldOf = Effect.fnUntraced(function* ({ request }: Pick<Posted, "request">, nth = 0) {
    const { send } = request.mentions[nth]!;
    const mail = (yield* read(f.ledger, scout.inbox)).find(
      ({ body }) => keyOf(readAddress(body).send) === keyOf(send),
    );
    if (!mail) return yield* Effect.die("no mail");
    const { data } = Schema.decodeUnknownSync(Said)(readAddress(mail.body).message);
    return { agent: agent.id, delivery: mail.id, reference: send.local, ...data };
  });
  /** The saved request of one turn. */
  const savedOf = Effect.fnUntraced(function* (reference: string) {
    const saved = yield* f.ledger.transaction((tx) =>
      Result.getOrThrow(PaidTurns.asked(tx, reference)),
    );
    const asked = Option.getOrThrow(saved);
    return asked._tag === "mention" ? asked : yield* Effect.die("a ticket's turn");
  });
  const say = Effect.fnUntraced(function* (
    words: string,
    at: { readonly path: string } = shared,
    chain: Chain = [f.guest],
  ) {
    return yield* (yield* f.session(chain)).post("@scout " + words, at.path);
  });
  /** One mention, from the post to the saved request. */
  const ask = Effect.fnUntraced(function* (...input: Parameters<typeof say>) {
    const posted = yield* say(...input);
    expect(yield* f.settle(posted.request)).toMatchObject([{ _tag: "received" }]);
    const held = yield* heldOf(posted);
    const { origin, text } = yield* on(calls.ask(held));
    const asked = yield* savedOf(held.reference);
    return { ...posted, held, origin, text, asked, mine: ids(held.reference) };
  });
  const admit = (input: unknown) => on(turns.admit(f.host, input));
  const words = (input: unknown, using = calls) => on(using.words(input));
  const end = (of: Ids, _tag = "ended") =>
    on(turns.record(f.host, { _tag, ...of, ...(_tag === "ended" ? { reason: "end_turn" } : {}) }));
  const cost = (of: Ids, amount: number | null) =>
    on(
      turns.record(f.host, {
        _tag: "cost",
        ...of,
        count: 0,
        cost: amount === null ? null : { amount, currency: "USD" },
      }),
    );
  const answer = (reference: string, text: string, more: object = {}) =>
    on(calls.answer(reference, { reason: "end_turn", text, whole: true, ...more }));
  /** What became of each answer, in order. */
  const answers = Effect.map(read(f.ledger, "os/post-decisions"), (rows) =>
    rows.flatMap(({ body }) => {
      const { request, decision } = Schema.decodeUnknownSync(Decided)(body);
      return request.answers ? [{ request, decision }] : [];
    }),
  );
  /** One whole turn: asked, yes, words, end, cost and the answer. */
  const run = Effect.fnUntraced(function* (
    text: string,
    amount: number | null = 1,
    at?: Parameters<typeof say>[1],
    chain?: Chain,
  ) {
    const turn = yield* ask(text, at, chain);
    expect(yield* admit(turn.mine)).toEqual({ _tag: "yes" });
    expect(yield* words(turn.mine)).toBe("@scout " + text);
    yield* end(turn.mine);
    yield* cost(turn.mine, amount);
    yield* answer(turn.held.reference, "said " + text);
    return turn;
  });
  /** A reader of the project's posts, who also gets the state of each turn. */
  const reader = Effect.fnUntraced(function* (chain: Chain = [f.guest], pageRows?: number) {
    const made = yield* f.install(chain);
    const { client, joined } = projectPosts(
      made.runner,
      f.computer.place,
      { _tag: "project", project: f.project, root: f.root },
      chain,
      f.content,
      f.options,
      f.rooms,
      undefined,
      pageRows,
      turns.states,
    );
    const pull = Effect.fnUntraced(function* (
      kind: "history" | "personal",
      path: string,
      answers = true,
      after = 0,
    ) {
      const pin = yield* client.open(path);
      const request: Pull = {
        _tag: kind,
        read: pin,
        after: Revision.make(after),
        ...(answers ? { answers: true as const } : {}),
      };
      return yield* client.page(request);
    });
    return {
      ...made,
      client,
      /** Whether a new post of a room is news to these people. */
      hears: (...input: Parameters<typeof joined>) => made.run(joined(...input)),
      pull: (...input: Parameters<typeof pull>) => made.run(pull(...input)),
    };
  });
  return {
    ...f,
    agent,
    subject,
    home,
    shared,
    elsewhere,
    scout,
    again: launch,
    money,
    link,
    /** Ada pauses Scout. */
    pause: Effect.gen(function* () {
      const { runner } = yield* f.install([f.guest]);
      const host = {
        project: f.project,
        computer: f.computer.place,
        senders: [f.guest] as const,
        identity: { _tag: "stamped", senders: [f.guest] },
        authority: undefined,
      };
      const ask = request(scout.to, "pause", "pause");
      const { answer } = yield* runner.transaction((tx) => ({
        answer: decidePause(tx, host, f.root, f.root, ask),
      }));
      expect(answer._tag).toBe("accepted");
    }).pipe(Effect.scoped),
    place,
    scope,
    calls,
    turns,
    on,
    heldOf,
    say,
    ask,
    admit,
    words,
    end,
    cost,
    answer,
    answers,
    run,
    reader,
    /** Every row of the project's Ledger. */
    everything: history(f.ledger),
    /** The rows of turns, budgets and posts. The agent's process saves others of its own at any time. */
    decided: Effect.map(history(f.ledger), (rows) =>
      rows.filter(({ stream }) => /^os\/(?:turns|budgets|post|rooms)/u.test(stream)),
    ),
    turnRows: read(f.ledger, "os/turns"),
    budgetRows: read(f.ledger, "os/budgets"),
    /** The project's Ledger with the first row of one stream lost. */
    broken: (stream: string) =>
      wrap(runner, (tx) => ({
        ...tx,
        read: (name, ...rest) => {
          const page = tx.read(name, ...rest);
          return name === stream
            ? { ...page, entries: page.entries.filter((row) => row.revision !== 1) }
            : page;
        },
      })),
  };
});
export type Talk = Effect.Success<ReturnType<typeof talk>>;
