// One agent that people mention in posts. The project here knows the posts, and keeps what it saved while an agents process dies.
import { createHash } from "node:crypto";

import { Unreachable } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Effect, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";

import { NoSession } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { unavailable } from "./ledger/history.ts";
import { apart } from "./MacApart.test-support.ts";
import type { Wire } from "./Peer.test-support.ts";
import type { Answer, Mentions, Origin } from "./program.ts";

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
) {
  const posts = new Map<string, { readonly words: string; readonly origin: Origin }>();
  const removed = new Set<string>();
  const asked = new Map<string, { readonly origin: Origin; readonly text: string }>();
  /** Each post that answers a mention, by the mention. */
  const answered = new Map<string, Answer>();
  const calls: { readonly what: Call; readonly reference: string }[] = [];
  const world: { f?: World } = {};
  const at: {
    /** Runs as the project gets a call, or once it saved what the call is for. */
    hook?: (what: Call, when: "before" | "after", reference: string) => Effect.Effect<void>;
    /** Whether the answer to this one call is lost. The project did its part. */
    lost?: (what: Call, reference: string) => boolean;
    /** What the fixed text is now. Another build can have another one. */
    text: string;
  } = { text: fixed };
  const call = Effect.fnUntraced(function* <A>(what: Call, reference: string, run: () => A | "no") {
    calls.push({ what, reference });
    if (at.hook) yield* at.hook(what, "before", reference);
    const answer = run();
    if (at.hook) yield* at.hook(what, "after", reference);
    if (at.lost?.(what, reference)) return yield* away;
    return answer === "no" ? yield* new NoSession() : answer;
  });
  const project: Mentions & { readonly words: NonNullable<Parameters<typeof apart>[2]>["words"] } =
    {
      ask: ({ reference }) =>
        call("ask", reference, () => {
          const post = posts.get(reference);
          const before = asked.get(reference);
          if (before) return { ...before, text: at.text };
          if (!post || removed.has(reference)) return "no";
          const row = { origin: post.origin, text: at.text };
          asked.set(reference, row);
          world.f!.origins.set(reference, post.origin);
          return row;
        }),
      words: ({ reference }) =>
        call("words", reference, () =>
          removed.has(reference) ? "no" : (posts.get(reference)?.words ?? "no"),
        ),
      answer: (reference, answer) =>
        call("answer", reference, () => {
          if (!answered.has(reference)) answered.set(reference, answer);
        }),
    };
  const f = yield* apart(draw, script, project);
  world.f = f;
  /** Saves a post that names the agent. Its mail is not sent yet. */
  const write = (words: string, work = f.work) => {
    const reference = SecureRandom.uuidV4Unsafe();
    posts.set(reference, { words, origin: { ...f.origin, work } });
    return reference;
  };
  /** The mail of a post, as `Mentions.ts` of `@kalfa/os` sends it: under the mention's id, and without the words. */
  const mail = (reference: string) => {
    const { words, origin } = posts.get(reference)!;
    const data = {
      project: f.request.project,
      room: origin.work.room,
      post: { issuer: f.origin.start, local: Program.DeliveryId.make("post-" + reference) },
      content: createHash("sha256").update(words).digest("hex"),
    };
    return f.process.send(f.address, { _tag: "mention", data }, { id: reference });
  };
  const mention = (words: string, work = f.work) => {
    const reference = write(words, work);
    return Effect.as(mail(reference), reference);
  };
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
    at,
    posts,
    removed,
    asked,
    answered,
    project: calls,
    write,
    mail,
    mention,
    texts,
    opened,
  };
});
export type Mentioned = Effect.Success<ReturnType<typeof mentions>>;
