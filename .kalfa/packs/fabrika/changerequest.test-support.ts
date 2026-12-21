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
  type Why,
  type Writer,
} from "./changerequest.fab.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 3828;

type DeliveryId = typeof Program.DeliveryId.Type;
type Proposal = Extract<Message, { _tag: "propose" }>["data"];
type Addition = Extract<Message, { _tag: "push" }>["data"];
type NewCommit = Proposal["commits"][number];
type Edit = NewCommit["edits"][number];

export const id = (text: string): DeliveryId => Program.DeliveryId.make(text);

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. A choice listed twice comes twice as often. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => choices[index]!));

export const args: Args = {
  repository: "kamp-us/tea-fabrika",
  branch: "fabrikalfa/42-tea",
  target: "main",
};

/** The commit the target branch is at: the base of a first `propose`. */
export const BASE = "m0";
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

/** A plain edit the writer has no reason to refuse. */
const plain = (path: string, text: string): Extract<Edit, { _tag: "write" }> => ({
  _tag: "write",
  path,
  base64: Buffer.from(text).toString("base64"),
});

/** `count` commits with no fault. Each writes one path and removes another. */
export const goodCommits = (count: number, tag: string): ReadonlyArray<NewCommit> =>
  Array.from({ length: count }, (_, n) => ({
    message: `${tag} ${n + 1}`,
    edits: [plain(`${tag}/a.ts`, `${tag}${n}`), { _tag: "remove", path: `${tag}/b.ts` }],
  }));

interface Asker {
  readonly job: string;
  readonly turn: string;
}

export const propose = (
  asker: Asker,
  base: string,
  commits: Proposal["commits"],
): Extract<Message, { _tag: "propose" }> => ({
  _tag: "propose",
  data: { ...asker, base, title: "Brew tea", description: "", commits },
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

/** Every reason the model has to refuse a request, whatever order they are checked in. None means it must be published. */
export const faultsOf = (model: Model, message: Message): ReadonlyArray<Why> => {
  const faults: Array<Why> = [];
  const commits: ReadonlyArray<NewCommit> = message.data.commits;
  const head = model.heads.at(-1);
  for (const { edits } of commits) {
    if (edits.some((edit) => "needs" in edit)) faults.push("mode");
    const paths = edits.map((edit) => edit.path);
    if (paths.some((path, at) => paths.indexOf(path) !== at)) faults.push("repeated");
  }
  if (message._tag === "propose" && model.opened) faults.push("exists");
  else if (message._tag === "push" && !model.opened) faults.push("none");
  else if (head === undefined ? commits.length === 0 : parentOf(message) !== head)
    faults.push(head === undefined ? "empty" : "stale");
  if (model.waiting !== undefined) faults.push("busy");
  if (model.moved !== null) faults.push("moved");
  return faults;
};

/** The model after a message. */
const after = (model: Model, msg: Msg): Model => {
  if (msg._tag === "Asked")
    return faultsOf(model, msg.message).length > 0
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
  return answer._tag === "refused"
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
const hostWhys = ["exists", "empty", "path", "denied", "host"] as const satisfies readonly Why[];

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
  bad: between(0, 9).pipe(Arbitrary.map((one) => one === 0)),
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
  const commits: ReadonlyArray<NewCommit> = model.waiting?.message.data.commits ?? [];
  const head = model.heads.at(-1) ?? null;
  // A `propose` with no commits opens the change on the commit the branch is at.
  const landed = commits.length === 0 && head !== null ? head : `c${at}`;
  switch (reply) {
    case "pushed":
      return {
        _tag: "pushed",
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
        expected: head,
        found: skipped === 0 ? null : `x${at}`,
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
  const parent = parentFor(model, one.parent, `u${at}`);
  const good = goodCommits(one.count, `d${at}`);
  const commits: ReadonlyArray<NewCommit> = one.bad
    ? spoiled(good, one.count - 1, "symlink", "last")
    : good;
  const pushing = one.kind === "misfit" ? !model.opened : model.opened;
  return {
    _tag: "Asked",
    request: id(`d${at}`),
    message: pushing
      ? push(one.asker, parent, nonEmpty(commits.length === 0 ? goodCommits(1, `d${at}`) : commits))
      : propose(one.asker, parent, commits),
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
export const started = () => {
  const { ports, take } = recording();
  let model = fresh;
  let writer = empty;
  const past: Array<DeliveryId> = [];
  const send = (msg: Msg): Effect.Effect<Played> =>
    Effect.gen(function* () {
      const before = writer;
      const held = model;
      writer = yield* step(ports, args, writer, msg);
      model = after(model, msg);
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
  commits: ReadonlyArray<NewCommit>,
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
          ? { _tag: "refused", why: "host", head: "s1" }
          : { _tag: "pushed", change: CHANGE, patchSet: 1, commit: "s2", account: "fabrika-bot" },
    });
    return made;
  });

// ---- (e) commits with one bad edit

type Fault = "executable" | "symlink" | "written twice" | "written and removed";

/** The commits with one fault put into the commit at `at`, before or after its other edits. */
export const spoiled = (
  commits: ReadonlyArray<NewCommit>,
  at: number,
  fault: Fault,
  inside: "first" | "last",
): ReadonlyArray<NewCommit> =>
  commits.map((commit, n) => {
    if (n !== at) return commit;
    const [{ path }] = commit.edits;
    const bad: Edit =
      fault === "written twice"
        ? plain(path, "again")
        : fault === "written and removed"
          ? { _tag: "remove", path }
          : { ...plain("odd", "x"), needs: fault };
    return {
      ...commit,
      edits: inside === "first" ? [bad, ...commit.edits] : [...commit.edits, bad],
    };
  });

/** The commits as JSON, with the commit at `at` broken so that no schema may take it: no edits, or bytes that are not base64. */
export const malformed = (
  commits: ReadonlyArray<NewCommit>,
  at: number,
  edits: "none" | { readonly base64: string },
): ReadonlyArray<Schema.Json> =>
  commits.map(({ message, edits: good }, n) => ({
    message,
    edits:
      n !== at
        ? good
        : edits === "none"
          ? []
          : [...good, { _tag: "write", path: "odd", base64: edits.base64 }],
  }));

/** Text that is not base64: a letter outside its alphabet, the URL-safe one's included, a letter short, or padding inside. */
export const notBase64: Arbitrary.Arbitrary<string> = Arbitrary.all({
  bytes: Arbitrary.schema(Schema.String),
  wrong: pick(["*tea", "te-a", "te_a", "t a=", "tea", "t", "te==tea=", "\u00e9tea"]),
  before: Arbitrary.schema(Schema.Boolean),
}).pipe(
  Arbitrary.map(({ bytes, wrong, before }) => {
    // Whole groups of four, so the added text is the only fault.
    const good = Buffer.from(bytes).toString("base64").replaceAll("=", "A");
    return before ? wrong + good : good + wrong;
  }),
);

// ---- (r) receipts

/** For each field of a receipt, that field with another value. */
export const changed = (
  receipt: PushReceipt,
): { readonly [K in keyof PushReceipt]: Pick<PushReceipt, K> } => ({
  repository: { repository: `${receipt.repository}x` },
  change: { change: receipt.change + 1 },
  patchSet: { patchSet: receipt.patchSet + 1 },
  commit: { commit: `${receipt.commit}x` },
  job: { job: `${receipt.job}x` },
  request: { request: id(`${receipt.request}x`) },
  turn: { turn: `${receipt.turn}x` },
});
