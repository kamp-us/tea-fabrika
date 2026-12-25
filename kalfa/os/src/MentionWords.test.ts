// The words that begin the prompt of a mention (ticket 4710). A chat is sent nothing that begins in another way, and that check
// is private to `@kalfa/agents`: `internal/opening.ts`. Whoever changes this line changes that file and its law W1 too, or every
// mention of a chat is refused.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { talk } from "./MentionTurns.test-support.ts";
import { inputs } from "./Posts.test-support.ts";
import { depth } from "./Tree.test-support.ts";

type Draw = Parameters<typeof talk>[0] & { readonly text: string };

// Plants: change one word of the first line in `fixedText`; put a word before it; name the agent in another way.
it.effect.prop(
  "W6 the prompt of every mention begins with the one line that a chat takes, from a person and from an agent",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const { guest: ada, agent } = f;
      const rest = " mentioned you in a room of a project. The message follows.\n";
      const { text } = yield* f.ask("/heapdump" + draw.text);
      expect(text.startsWith(ada.actsFor + rest), text).toBe(true);
      const again = yield* f.ask("/heapdump" + draw.text, f.shared, [
        { ...agent, _tag: "agent" },
        ada,
      ]);
      const asker = `${agent.name}, an agent of ${agent.actsFor},`;
      expect(again.text.startsWith(asker + rest), again.text).toBe(true);
    }),
  depth,
);
