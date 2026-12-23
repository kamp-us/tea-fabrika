// What the change request writer's laws share: recording ports, a small model of what the writer must hold, and (m), runs of messages
// picked move by move from what the model holds at that point.
import { Program } from "@kalfa/program";
import { Arbitrary, Effect, Schema } from "effect";

import {
  type Answer,
  type Args,
  type Ask,
  empty,
  type Event,
  type Message,
  type Msg,
  type Ports,
  type PushReceipt,
  step,
  type turn,
  type Watched,
  type Why,
  type Writer,
} from "./changerequest.fab.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 3828;

type DeliveryId = typeof Program.DeliveryId.Type;
type Proposal = Extract<Message, { _tag: "propose" }>["data"];
type Addition = Extract<Message, { _tag: "push" }>["data"];

export const id = (text: string): DeliveryId => Program.DeliveryId.make(text);

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. A choice listed twice comes twice as often. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => choices[index]!));

export const args = {
  repository: "kamp-us/tea-fabrika",
  branch: "fabrikalfa/42-tea",
  target: "main",
} satisfies Args;
/** Where the app publishes, whatever a writer was started with. Another name than the one above, so a law sees which of them an event has. */
export const HOME = "kamp-us/home";
const { repository, branch, target } = args;
/** The ways to start a writer that leave something out, for the app to fill in. */
export const partly: ReadonlyArray<Args> = [
  {},
  { repository },
  { branch },
  { target },
  { repository, branch },
  { repository, target },
  { branch, target },
];

/** A change from a branch to itself. */
export const itself: Args = { ...args, target: args.branch };
/** A full commit id that holds the name, so each name has its own. */
export const commitOf = (name: string) => Buffer.from(name).toString("hex").padEnd(40, "0");

/** The commit the target branch is at: the base of a first `propose`. */
export const BASE = commitOf("m0");
/** The change request's number at the host. */
export const CHANGE = 7;

// ---- recording ports

/** Ports that note each publish and each event. */
export const recording = () => {
  const asks: Array<Ask> = [];
  const events: Array<Event> = [];
  const ports: Ports<never> = {
    publish: (ask) =>
      Effect.sync(() => {
        asks.push(ask);
      }),
    emit: (event) =>
      Effect.sync(() => {
        events.push(event);
      }),
  };
  return { ports, take: () => ({ asks: asks.splice(0), events: events.splice(0) }) };
};

// ---- requests

/** A list the schema wants non-empty. */
const nonEmpty = <A>(items: ReadonlyArray<A>): readonly [A, ...Array<A>] => {
  const [first, ...rest] = items;
  if (first === undefined) throw new Error("an empty list");
  return [first, ...rest];
};

/** `count` commits of an accepted edit, by id. */
export const goodCommits = (count: number, tag: string): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, n) => commitOf(`${tag}.${n + 1}`));

interface Asker {
  readonly job: string;
  readonly turn: string;
}

export const propose = (
  asker: Asker,
  base: string,
  /** Left out, the request holds no such key, as a typed line that names none. */
  commits?: Proposal["commits"],
): Extract<Message, { _tag: "propose" }> => ({
  _tag: "propose",
  data: { ...asker, base, title: "Brew tea", description: "", ...(commits && { commits }) },
});

const push = (
  asker: Asker,
  parent: string,
  commits: Addition["commits"],
): Extract<Message, { _tag: "push" }> => ({ _tag: "push", data: { ...asker, parent, commits } });

const parentOf = (message: Message): string =>
  message._tag === "propose" ? message.data.base : message.data.parent;

// ---- the model

/** What the writer must hold: the last commit it knows is on the branch, and everything told to it so far. */
interface Model {
  readonly opened: boolean;
  /** Every commit this writer knew to be the branch's newest, in order. */
  readonly heads: ReadonlyArray<string>;
  readonly patchSets: Writer["patchSets"];
  readonly waiting: { readonly request: DeliveryId; readonly message: Message } | undefined;
  readonly moved: Writer["moved"];
}

const fresh: Model = {
  opened: false,
  heads: [],
  patchSets: [],
  waiting: undefined,
  moved: null,
};

/** The writer the model describes. */
export const writerOf = ({ opened, heads, patchSets, waiting, moved }: Model): Writer => ({
  change: opened ? CHANGE : null,
  head: heads.at(-1) ?? null,
  patchSets,
  unsettled:
    waiting === undefined
      ? null
      : {
          job: waiting.message.data.job,
          turn: waiting.message.data.turn,
          request: waiting.request,
          parent: parentOf(waiting.message),
        },
  moved,
});

/**
 * Every reason the model has to refuse a request, whatever order they are checked in. None means it must be published. A writer that knows no
 * commit of its own cannot say what the branch holds, so it judges no commit a request builds on, and no request that names none.
 */
export const faultsOf = (model: Model, message: Message, on: Args = args): ReadonlyArray<Why> => {
  const faults: Array<Why> = [];
  const head = model.heads.at(-1);
  if (message._tag === "propose" && model.opened) faults.push("exists");
  else if (message._tag === "push" && !model.opened) faults.push("none");
  else if (head !== undefined && parentOf(message) !== head) faults.push("stale");
  // Only a writer that was told both knows that they are one.
  if (message._tag === "propose" && on.branch !== undefined && on.branch === on.target)
    faults.push("target");
  if (model.waiting !== undefined) faults.push("busy");
  if (model.moved !== null) faults.push("moved");
  return faults;
};

/** The model after a message. */
const after = (model: Model, msg: Msg, on: Args): Model => {
  if (msg._tag === "Asked")
    return faultsOf(model, msg.message, on).length > 0
      ? model
      : { ...model, waiting: { request: msg.request, message: msg.message } };
  const { waiting } = model;
  if (waiting === undefined || waiting.request !== msg.request) return model;
  const asker = {
    job: waiting.message.data.job,
    turn: waiting.message.data.turn,
    request: waiting.request,
  };
  const { answer } = msg;
  const settled = { ...model, waiting: undefined };
  if (answer._tag === "pushed")
    return {
      ...settled,
      opened: true,
      heads: [...model.heads, answer.commit],
      patchSets: [
        ...model.patchSets,
        {
          ...asker,
          patchSet: answer.patchSet,
          commit: answer.commit,
          parent: parentOf(waiting.message),
        },
      ],
    };
  const heads = answer.head === null ? model.heads : [...model.heads, answer.head];
  // A move on a branch where this writer has no commit took nothing of its own, so it stops nobody.
  return answer._tag === "refused" || heads.length === 0
    ? { ...settled, heads }
    : { ...settled, heads, moved: { ...asker, expected: answer.expected, found: answer.found } };
};

// ---- (m) runs, with (p) parents and (q) answers

/** (p) what a request builds on: the head, an older head of ours, the first base, or a commit nobody knows. */
const Parent = ["head", "head", "head", "head", "older", "base", "unknown"] as const;
/** (q) which request an answer is for: the one waiting, one settled earlier, or one never asked. */
const Target = ["waiting", "earlier", "earlier", "unknown"] as const;
const Reply = [
  "pushed",
  "pushed",
  "pushed",
  "pushed",
  "refused",
  "partly",
  "partly",
  "moved",
] as const;
/** What a host can refuse with. */
const hostWhys = [
  "exists",
  "empty",
  "path",
  "denied",
  "host",
  "mode",
  "stale",
  "edit",
  "gone",
] as const satisfies readonly Why[];

const asker: Arbitrary.Arbitrary<Asker> = Arbitrary.all({
  job: pick(["J1", "J2", "J3"]),
  turn: pick(["t1", "t2"]),
});

const move = Arbitrary.all({
  /** `next` is what moves the writer on: the answer to what waits, else a request. The others come at any time. */
  kind: pick(["next", "next", "next", "next", "next", "ask", "answer", "misfit"] as const),
  asker,
  parent: pick(Parent),
  count: pick([0, 1, 1, 2, 3]),
  target: pick(Target),
  reply: pick(Reply),
  why: pick(hostWhys),
  skipped: between(0, 2),
  account: pick(["fabrika-bot", "someone"]),
});
type Move = typeof move extends Arbitrary.Arbitrary<infer A> ? A : never;

/** (m) runs of 1 to 12 moves. A move becomes a message only when it is played, from what the model holds then. */
export const moves: Arbitrary.Arbitrary<ReadonlyArray<Move>> = Arbitrary.all({
  // A drawn length, since a drawn array is mostly short and a short run never reaches a second job's push.
  length: between(1, 12),
  all: Arbitrary.array(move, { minLength: 12, maxLength: 12 }),
}).pipe(Arbitrary.map(({ length, all }) => all.slice(0, length)));

const parentFor = (model: Model, parent: Move["parent"], unknown: string): string => {
  const head = model.heads.at(-1) ?? BASE;
  switch (parent) {
    case "head":
      return head;
    case "older":
      return model.heads.findLast((one) => one !== head) ?? unknown;
    case "base":
      return BASE;
    case "unknown":
      return unknown;
  }
};

/** An answer a host could give to the waiting request, as the plan's contract allows. */
const answerFor = (model: Model, at: number, { reply, why, skipped, account }: Move): Answer => {
  const asked = model.waiting?.message;
  const head = model.heads.at(-1) ?? null;
  // A `propose` with no commits opens the change on the commit the branch is at: the one it names.
  const on = asked && !asked.data.commits?.length ? parentOf(asked) : undefined;
  const landed = on ?? commitOf(`c${at}`);
  switch (reply) {
    case "pushed":
      return {
        _tag: "pushed",
        repository: HOME,
        change: CHANGE,
        patchSet: (model.patchSets.at(-1)?.patchSet ?? 0) + 1 + skipped,
        commit: landed,
        account,
      };
    case "refused":
      return { _tag: "refused", why, head: null };
    case "partly":
      return { _tag: "refused", why, head: landed };
    case "moved":
      return {
        _tag: "moved",
        expected: head ?? on ?? null,
        found: skipped === 0 ? null : commitOf(`x${at}`),
        head: skipped === 1 ? landed : null,
      };
  }
};

/** The message a move stands for at this point. */
const messageOf = (model: Model, at: number, past: ReadonlyArray<DeliveryId>, one: Move): Msg => {
  const unknown = id(`never${at}`);
  const next = one.kind === "next" && model.waiting !== undefined;
  if (next || one.kind === "answer") {
    const earlier = past.findLast((request) => request !== model.waiting?.request);
    const request =
      next || one.target === "waiting"
        ? (model.waiting?.request ?? earlier ?? unknown)
        : one.target === "earlier"
          ? (earlier ?? unknown)
          : unknown;
    return { _tag: "Answered", request, answer: answerFor(model, at, one) };
  }
  const parent = parentFor(model, one.parent, commitOf(`u${at}`));
  const commits = goodCommits(one.count, `d${at}`);
  const pushing = one.kind === "misfit" ? !model.opened : model.opened;
  return {
    _tag: "Asked",
    request: id(`d${at}`),
    message: pushing
      ? push(one.asker, parent, nonEmpty(commits.length === 0 ? goodCommits(1, `d${at}`) : commits))
      : propose(one.asker, parent, commits.length === 0 && one.skipped > 0 ? undefined : commits),
  };
};

/** One message as it was played: what the model and the writer were before and after, and what the writer did. */
export interface Played {
  readonly msg: Msg;
  readonly model: Model;
  readonly next: Model;
  readonly before: Writer;
  readonly after: Writer;
  readonly asks: ReadonlyArray<Ask>;
  readonly events: ReadonlyArray<Event>;
}

/** Whether a played message is the answer to the request that was waiting. */
export const counts = ({ msg, model }: Played): boolean =>
  msg._tag === "Answered" && msg.request === model.waiting?.request;

/** A writer on recording ports, beside its model. */
export const started = (on: Args = args) => {
  const { ports, take } = recording();
  let model = fresh;
  let writer = empty;
  const past: Array<DeliveryId> = [];
  const send = (msg: Msg): Effect.Effect<Played> =>
    Effect.gen(function* () {
      const before = writer;
      const held = model;
      writer = yield* step(ports, on, writer, msg);
      model = after(model, msg, on);
      if (msg._tag === "Asked") past.push(msg.request);
      return { msg, model: held, next: model, before, after: writer, ...take() };
    });
  let at = 0;
  /** Plays a run of moves, each made into a message from the model as it is then. */
  const play = (run: ReadonlyArray<Move>) =>
    Effect.forEach(run, (one) => {
      at += 1;
      return send(messageOf(model, at, past, one));
    });
  return { send, play, model: () => model, writer: () => writer };
};

// ---- writers at rest, and requests that fit them

/** Where a writer can stand with nothing in flight: before its first request, after a first publish that stopped halfway, or open. */
export const Standing = ["fresh", "halfway", "opened"] as const;

/** A request that fits a writer at rest, on the commit it holds: a `push` once there is a change request, a `propose` before. */
export const requestOn = (
  { change, head }: Writer,
  from: Asker,
  commits: ReadonlyArray<string>,
): Message =>
  change === null
    ? propose(from, head ?? BASE, commits)
    : push(from, head ?? BASE, nonEmpty(commits));

/** A writer brought to one of those places. */
export const standing = (from: (typeof Standing)[number]) =>
  Effect.gen(function* () {
    const made = started();
    if (from === "fresh") return made;
    const request = id("first");
    const message = propose({ job: "J0", turn: "t0" }, BASE, goodCommits(2, "s"));
    yield* made.send({ _tag: "Asked", request, message });
    yield* made.send({
      _tag: "Answered",
      request,
      answer:
        from === "halfway"
          ? { _tag: "refused", why: "host", head: commitOf("s1") }
          : {
              _tag: "pushed",
              repository: HOME,
              change: CHANGE,
              patchSet: 1,
              commit: commitOf("s2"),
              account: "fabrika-bot",
            },
    });
    return made;
  });

// ---- (r) receipts

/** For each field of a receipt, that field with another value. */
export const changed = (
  receipt: PushReceipt,
): { readonly [K in keyof PushReceipt]: Pick<PushReceipt, K> } => ({
  repository: { repository: `${receipt.repository}x` },
  change: { change: receipt.change + 1 },
  patchSet: { patchSet: receipt.patchSet + 1 },
  commit: { commit: (receipt.commit.startsWith("a") ? "b" : "a") + receipt.commit.slice(1) },
  job: { job: `${receipt.job}x` },
  request: { request: id(`${receipt.request}x`) },
  turn: { turn: `${receipt.turn}x` },
});

// ---- (w) runs of a writer whose change people push to as well

const watchMove = Arbitrary.all({
  /** Ours, ours with the answer after the next request, news of the change, or news from a watch that a newer push replaced. */
  kind: pick(["own", "late", "late alone", "news", "news", "news", "replaced"] as const),
  asker,
  /** How many sets people made since the last move, which nobody has told yet. */
  outside: between(0, 3),
  /** Whether the host tells older sets again. */
  again: pick([true, false]),
  over: pick([true, false, false]),
  account: pick(["octocat", null]),
});
export const watched = Arbitrary.all({
  length: between(1, 8),
  all: Arbitrary.array(watchMove, { minLength: 8, maxLength: 8 }),
}).pipe(Arbitrary.map(({ length, all }) => all.slice(0, length)));

/** One message to a watching writer, with every event it must tell and every watch it must ask for. */
interface Heard {
  readonly msg: Msg | Watched;
  /** What the host says when it is asked how a request ended. */
  readonly known: ReadonlyMap<string, Answer>;
  readonly events: ReadonlyArray<Event>;
  readonly asks: ReadonlyArray<Parameters<Parameters<typeof turn>[0]["watch"]>[0]>;
}

/** The messages of a run to a writer started with `on`, each made from what it must hold by then. The first push of ours opens the change. */
export const play = (
  on: Args,
  run: ReadonlyArray<typeof watchMove extends Arbitrary.Arbitrary<infer A> ? A : never>,
): ReadonlyArray<Heard> => {
  const heard: Array<Heard> = [];
  const none: ReadonlyMap<string, Answer> = new Map();
  let serial = 0;
  let newest = 0;
  let head = BASE;
  let told = 0;
  /** The sets that people made, as the host gives them. */
  const outside: Array<Watched["sets"][number]> = [];
  let watch: { readonly id: DeliveryId; readonly own: number } | undefined;
  /** The own set of each watch that a newer one replaced and that has no answer yet. */
  const replaced: Array<number> = [];
  const question = () => ({
    args: on,
    repository: HOME,
    change: CHANGE,
    ...watch!,
    after: told,
  });
  const starts = (id: DeliveryId, own: number) => {
    if (watch && watch.own > own) return [];
    if (watch) replaced.push(watch.own);
    watch = { id, own };
    return [question()];
  };
  const people = (count: number, account: string | null) => {
    for (let n = 0; n < count; n++)
      outside.push({ patchSet: ++newest, commit: commitOf(`x${newest}`), account });
  };
  const request = (from: Asker) => {
    const id_ = id(`w${++serial}`);
    const commits = goodCommits(1, id_);
    const message =
      head === BASE ? propose(from, BASE, commits) : push(from, head, nonEmpty(commits));
    const answer: Extract<Answer, { _tag: "pushed" }> = {
      _tag: "pushed",
      repository: HOME,
      change: CHANGE,
      patchSet: ++newest,
      commit: commitOf(`c${newest}`),
      account: "fabrika-bot",
    };
    head = answer.commit;
    const event: Event = {
      ...answer,
      asker: { ...from, request: id_ },
    };
    const known = new Map([[String(id_), answer]]);
    return { id: id_, message, answer, event, known };
  };
  const news = (own: number, all: Watched["sets"], over: boolean): Watched => ({
    _tag: "Watched",
    own,
    sets: all,
    over,
  });
  for (const { kind, asker: from, outside: count, again, over, account } of run) {
    if (kind === "own" || kind === "late" || kind === "late alone" || (!watch && kind === "news")) {
      people(head === BASE ? 0 : count, account);
      const a = request(from);
      heard.push({
        msg: { _tag: "Asked", request: a.id, message: a.message },
        known: none,
        events: [],
        asks: [],
      });
      const answered = (one: typeof a) => ({
        msg: { _tag: "Answered", request: one.id, answer: one.answer } as const,
        known: none,
        events: [one.event],
        asks: starts(one.id, one.answer.patchSet),
      });
      if (kind === "late") {
        const b = request({ job: "J9", turn: "t9" });
        heard.push({
          msg: { _tag: "Asked", request: b.id, message: b.message },
          known: a.known,
          events: [],
          asks: [],
        });
        heard.push(answered(b));
      } else if (kind === "late alone") {
        const refused = { job: "J9", turn: "t9" };
        const id_ = id(`w${++serial}`);
        heard.push({
          msg: { _tag: "Asked", request: id_, message: propose(refused, BASE) },
          known: a.known,
          events: [{ _tag: "refused", ...refused, request: id_, why: "exists", head }],
          asks: [],
        });
      }
      heard.push(answered(a));
      continue;
    }
    if (kind === "replaced") {
      const own = replaced.shift();
      if (own === undefined) continue;
      people(count, account);
      heard.push({ msg: news(own, [...outside], over), known: none, events: [], asks: [] });
      continue;
    }
    if (!watch) continue;
    people(over ? count : Math.max(1, count), account);
    const fresh = outside.filter(({ patchSet }) => patchSet > told);
    const msg = news(watch.own, again ? [...outside] : fresh, over);
    told = fresh.at(-1)?.patchSet ?? told;
    const asks = over ? [] : [question()];
    if (over) watch = undefined;
    heard.push({
      msg,
      known: none,
      events: fresh.map((set) => ({
        _tag: "pushed",
        repository: HOME,
        change: CHANGE,
        asker: null,
        ...set,
      })),
      asks,
    });
  }
  return heard;
};
