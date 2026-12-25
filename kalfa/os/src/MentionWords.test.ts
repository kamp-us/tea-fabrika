// The words that begin the prompt of a mention, and what a chat may be sent (ticket 4710). They are in two packages, so this
// law holds them together. Whoever changes `fixedText` changes `internal/opening.ts` of `@kalfa/agents` too.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { opens } from "../../agents/src/internal/opening.ts";
import { talk } from "./MentionTurns.test-support.ts";
import { inputs } from "./Posts.test-support.ts";
import { depth } from "./Tree.test-support.ts";

type Draw = Parameters<typeof talk>[0] & { readonly text: string };
const prompt = (text: string) => opens([{ type: "text", text }]);

// Plants: change one word of the first line in `fixedText`, or its order.
it.effect.prop(
  "W6 a chat takes the prompt of every mention, from a person and from an agent, and not the post alone",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const agent = { ...f.agent, _tag: "agent" as const };
      for (const chain of [undefined, [agent, f.guest] as const]) {
        const { text } = yield* f.ask("/heapdump" + draw.text, f.shared, chain);
        expect(prompt(text + "\n\n/heapdump" + draw.text), text).toBe(true);
        expect(prompt("/heapdump" + draw.text)).toBe(false);
      }
    }),
  depth,
);
