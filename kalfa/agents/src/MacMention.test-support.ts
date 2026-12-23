// One agent that people mention in posts. The project here knows the posts, and keeps what it saved while an agents process dies.
import { createHash } from "node:crypto";

import { Unreachable } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { type Cause, Effect, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";

import { NoSession } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { unavailable } from "./ledger/history.ts";
import { apart } from "./MacApart.test-support.ts";
import type { Wire } from "./Peer.test-support.ts";
import type { Answer, Origin } from "./program.ts";

type World = Effect.Success<ReturnType<typeof apart>>;
/** The project's three calls. */
export type Call = "ask" | "words" | "answer";
/** Every prompt of a mention begins with it. */
export const fixed = "You were mentioned in a room.";
const away = unavailable(new Unreachable({ cause: Redacted.make("the project is away") }));

/** What a harness that works answers: a word of its own, and then the end. */
export const speak = (wire: Wire, text: string, end: Parameters<Wire["respond"]>[0] = normal) => {
  wire.notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  wire.respond(end);
};

export const mentions = Effect.fnUntraced(function* (
  draw: Parameters<typeof apart>[0],
  script?: Parameters<typeof apart>[1],
  /** Whether this project can give the words of a post. */
  gives = true,
) {
  const posts = new Map<string, { readonly words: string; readonly origin: Origin }>();
  const removed = new Set<string>();
  /** The mentions, which the laws name by their posts. An inbox in memory gives each mail an id of its own, and that id is the turn's. A
   * saved inbox keeps the id of the send. */
  const ids = new Map<string, string>();
  const postOf = (reference: string) =>
    [...ids].find(([, id]) => id === reference)?.[0] ?? reference;
  const asked = new Map<string, { readonly origin: Origin; readonly text: string }>();
  /** Each post that answers a mention, by the mention. */
  const answered = new Map<string, Answer>();
  /** What the project's private log hears. */
  const failures: Cause.Cause<unknown>[] = [];
  const calls: { readonly what: Call; readonly post: string }[] = [];
  const world: { f?: World } = {};
  const at: {
    /** Runs as the project gets a call, or once it saved what the call is for. */
    hook?: (what: Call, when: "before" | "after", post: string) => Effect.Effect<void>;
    /** Whether the answer to this one call is lost. The project did its part. */
    lost?: (what: Call, post: string) => boolean;
    /** What the fixed text is now. Another build can have another one. */
    text: string;
  } = { text: fixed };
  const call = Effect.fnUntraced(function* <A>(
    what: Call,
    id: string,
    run: (post: string) => A | "no",
  ) {
    const post = postOf(id);
    calls.push({ what, post });
    if (at.hook) yield* at.hook(what, "before", post);
    const answer = run(post);
    if (at.hook) yield* at.hook(what, "after", post);
    if (at.lost?.(what, post)) return yield* away;
    return answer === "no" ? yield* new NoSession() : answer;
  });
  const project = {
    ask: ({ reference, post: { local } }) => {
      const id = local.slice("post-".length);
      if (!ids.has(id)) ids.set(id, reference);
      return call("ask", reference, (post) => {
        const before = asked.get(reference);
        if (before) return { ...before, text: at.text };
        const saved = posts.get(post);
        if (!saved || removed.has(post)) return "no";
        const row = { origin: saved.origin, text: at.text };
        asked.set(reference, row);
        world.f!.origins.set(reference, saved.origin);
        return row;
      });
    },
    words: ({ reference }) =>
      call("words", reference, (post) =>
        removed.has(post) ? "no" : (posts.get(post)?.words ?? "no"),
      ),
    answer: (reference, answer) =>
      call("answer", reference, (post) => {
        if (!answered.has(post)) answered.set(post, answer);
      }),
    failure: (cause) => Effect.sync(() => void failures.push(cause)),
  } satisfies NonNullable<Parameters<typeof apart>[2]>;
  const { words: _, ...silent } = project;
  const f = yield* apart(draw, script, gives ? project : silent);
  world.f = f;
  /** Saves a post that names the agent. Its mail is not sent yet. */
  const write = (words: string, work = f.work) => {
    const post = SecureRandom.uuidV4Unsafe();
    posts.set(post, { words, origin: { ...f.origin, work } });
    return post;
  };
  /** The mail of a post, as `Mentions.ts` of `@kalfa/os` sends it: under the mention's id, and without the words. */
  const letter = (post: string) => {
    const { words, origin } = posts.get(post)!;
    const data = {
      project: f.request.project,
      room: origin.work.room,
      post: { issuer: f.origin.start, local: Program.DeliveryId.make("post-" + post) },
      content: createHash("sha256").update(words).digest("hex"),
    };
    return { _tag: "mention" as const, data };
  };
  const mail = (post: string) => f.process.send(f.address, letter(post), { id: post });
  const mention = (words: string, work = f.work) => {
    const post = write(words, work);
    return Effect.as(mail(post), post);
  };
  /** The id of a mention's turn. */
  const turnOf = (post: string) => ids.get(post) ?? post;
  /** What this side told the step of one mention. */
  const answers = (post: string) => f.answers(turnOf(post));
  /** The prompts on the wire, whole. */
  const texts = () =>
    f.jobs.flatMap((job) =>
      job.p.calls.flatMap(({ method, params }) =>
        method === "session/prompt" ? [String(Object(params).prompt[0].text)] : [],
      ),
    );
  /** How the harness's sessions were opened, in order. */
  const opened = () =>
    f.p.calls.map(({ method }) => method).filter((method) => /new|resume|load/u.test(method));
  return {
    ...f,
    answers,
    turnOf,
    at,
    posts,
    removed,
    asked,
    answered,
    failures,
    project: calls,
    write,
    letter,
    mail,
    mention,
    texts,
    opened,
  };
});
export type Mentioned = Effect.Success<ReturnType<typeof mentions>>;
