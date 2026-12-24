// P2 for variables (ticket 4710). It is a file of its own, since every file of the package has to load with them in place.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";

import { ASKER, REVIEW, ways } from "./Chat.test-support.ts";
import { chat, refused } from "./ChatWorld.test-support.ts";
import { image } from "./Containers.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";

/** Every variable that nobody set has this value, whatever its name. */
const all = vi.hoisted(() => {
  const all = { value: "sha256:" + "a".repeat(64), asked: 0 };
  process.env = new Proxy(process.env, {
    get: (env, name) => {
      const own: unknown = Reflect.get(env, name);
      if (own !== undefined || typeof name !== "string") return own;
      all.asked++;
      return all.value;
    },
  });
  return all;
});

// Plants: read the digest from a variable in `chat.ts`, in `guard.ts`, as a default, or while a file loads.
for (const [way, make] of Object.entries(ways))
  it.effect.prop(
    `P2 ${way}: no variable says which image was reviewed, whatever its name and whichever file reads it`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        expect(process.env["ANY_NAME"]).toBe(all.value);
        expect(image.endsWith(all.value)).toBe(true);
        for (const value of [image.split("@")[1]!, image, REVIEW]) {
          all.value = value;
          yield* Effect.gen(function* () {
            yield* refused(yield* chat(draw, { make, selected: image }), ASKER);
          }).pipe(Effect.scoped, Effect.provide(services));
        }
        all.value = image.split("@")[1]!;
      }),
    { arbitrary: { runs: 2 } },
  );
