import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect } from "effect";

import { connect, type Link } from "./Connection.ts";
import { bin, create, personalHost } from "./Files.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { wire } from "./Routing.test-support.ts";
import type { Operation } from "./RoutingLedger.ts";
import { id } from "./Send.test-support.ts";
import type { Recipient } from "./Share.ts";

export const setup = Effect.fnUntraced(function* (
  draw: Parameters<typeof personalHost>[0] & { text: string },
) {
  const local = yield* personalHost(draw);
  const { f, issuer, senders, run, session, home, prepared } = local;
  const agent = yield* f.summon;
  const start = id();
  const process = Process.Name.make(agent.actsFor + "/" + agent.name);
  const life = {
    process,
    place: f.computer,
    id: start,
    program: "agent",
    journal: process + "#" + start,
  };
  const emit = (body: import("effect").Schema.Json & { _tag: string }) =>
    f.runner.append("processes/" + process, EntryId.make(crypto.randomUUID()), {
      type: body._tag,
      body,
    });
  const pid = Process.Pid.make(crypto.randomUUID());
  yield* emit({ ...life, _tag: "starting", shutdown: 5, request: JSON.stringify(["app", start]) });
  yield* emit({ ...life, _tag: "started", pid });
  const target = { agent, start, room: "settings", requires: ["program"] };
  for (const room of ["settings", "program", "source"]) yield* f.add("public", room, room);
  const reference = crypto.randomUUID();
  const original = {
    project: f.project,
    issuer,
    agent,
    start,
    senders,
    requester: f.member,
    room: "source",
    name: "land",
    role: "builder",
    job: "job" + draw.id,
    session: "session" + draw.id,
    turn: "turn" + draw.id,
    caller: "caller" + draw.word,
    reference,
    delivery: delivery("edit" + draw.word),
  };
  const state: {
    other?: Recipient;
    current: Recipient | undefined;
    live: boolean;
    before: Effect.Effect<void>;
  } = { current: original, live: true, before: Effect.void };
  const provider = (key: string) =>
    Effect.gen(function* () {
      yield* state.before;
      const value = state.other?.reference === key ? state.other : state.current;
      return value?.reference === key ? { value, active: () => state.live } : undefined;
    });
  const content = memoryContent();
  const install = Effect.fnUntraced(function* (ledger = f.ledger, targets = [target]) {
    const host = yield* projectHost(
      ledger,
      { project: f.project, place: f.computer },
      f.root,
      f.programs,
      undefined,
      content,
    );
    const take = host.bindShares(provider, targets, () =>
      state.other ? [reference, state.other.reference] : [reference],
    );
    return { host, take };
  });
  const { host, take } = yield* install();
  const binding = yield* host.register(prepared);
  const responses: string[] = [];
  const real = yield* connect(
    yield* wire(host, (frame) => {
      responses.push(frame);
      return frame;
    }),
    prepared,
    yield* home.signer(prepared),
  );
  const sent: Operation[] = [];
  const link: Link = {
    ...real,
    exchange: (op) =>
      Effect.suspend(() => {
        sent.push(op);
        return real.exchange(op);
      }),
  };
  const attach = (other = link, source = session) => source.shares(other, binding);
  const shares = attach();
  const saved = yield* local.save(create(bin(original.name), draw.text));
  const preview = (key: string = reference, file = saved) => run(shares.preview(key, file));
  const choose = (offer: string, client = shares) => run(client.choose({ _tag: "share", offer }));
  const cancel = (offer: string) => run(shares.choose({ _tag: "cancel", offer }));
  const lookup = (offer: string, client = shares) => run(client.lookup(offer));
  const consume = () => take(reference, original.session, original.turn);
  return {
    ...local,
    localContent: local.content,
    target,
    content,
    install,
    original,
    reference,
    state,
    host,
    take,
    binding,
    responses,
    sent,
    link,
    attach,
    shares,
    saved,
    preview,
    choose,
    cancel,
    lookup,
    consume,
  };
});
