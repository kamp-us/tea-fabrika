import { expectTypeOf, it } from "@effect/vitest";
import type { Row, runWithCompletion } from "@kalfa/fabsh/terminal";
import { Effect, type PlatformError, Stream, type Terminal } from "effect";

import type { Fabsh, SendDoor, SendFailed } from "./index.ts";
import { terminal } from "./node.ts";

type Shell = Parameters<typeof terminal>[0];
type Prompt = Effect.Success<ReturnType<Shell["prompt"]>>;
type Display = Effect.Success<Prompt["display"]>;
type Remote = NonNullable<Fabsh["remote"]>;
type Mounted = Effect.Effect<void, PlatformError.PlatformError | SendFailed, SendDoor>;

it("U9 type: remote and display adapters from before read marks still mount", () => {
  type Posts = Pick<
    Remote["posts"],
    | "issuer"
    | "open"
    | "submit"
    | "read"
    | "lookup"
    | "remove"
    | "sync"
    | "membership"
    | "change"
    | "page"
    | "pages"
  >;
  expectTypeOf<Posts>().toExtend<Remote["posts"]>();
  expectTypeOf<Omit<Remote, "posts"> & { posts: Posts }>().toExtend<Remote>();
  type Joined = Pick<
    Display,
    "pin" | "issuer" | "answered" | "read" | "membership" | "change" | "page"
  >;
  const joined = (prompt: Pick<Prompt, "line" | "postId">, display: Joined) =>
    terminal(
      { prompt: () => Effect.succeed({ ...prompt, display: Effect.succeed(display) }) },
      "/public",
      Stream.empty,
    );
  expectTypeOf<ReturnType<typeof joined>>().toEqualTypeOf<Mounted>();
});

it("U9 type: a frame writer from before read marks needs no display evidence", () => {
  type Before<E, R> = {
    readonly membership: { readonly joined: boolean; readonly revision: number };
    readonly rows: readonly Row[];
    readonly peers: ReadonlySet<string>;
    readonly current: Effect.Effect<boolean, E, R>;
    readonly applied: (result: "covered" | "held" | "stale") => Effect.Effect<void>;
  };
  type Options = Parameters<typeof runWithCompletion<SendFailed, SendDoor>>[0];
  type Frames = Stream.Stream<Before<SendFailed, SendDoor>, SendFailed, SendDoor>;
  type Host = Pick<Options, "label" | "project" | "room" | "reader" | "senders" | "submit"> & {
    readonly frames: Frames;
    readonly membership: { readonly joined: boolean; readonly revision: number };
    readonly roomAction: (
      action: "join" | "leave" | "history" | "resume",
      revision: number,
    ) => Effect.Effect<void>;
  };
  expectTypeOf<Host>().toExtend<Options>();
  expectTypeOf<
    Effect.Services<ReturnType<typeof runWithCompletion<never, never>>>
  >().toEqualTypeOf<Terminal.Terminal>();
});
