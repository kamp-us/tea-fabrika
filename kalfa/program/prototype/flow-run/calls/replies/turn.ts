// Simulated local result of one builder turn. No caller is chosen here.
import { Schema } from "effect";

import { type BuildReply, Commit, type Turn } from "./Build.ts";

export const pushed = (head: string): BuildReply => ({
  _tag: "pushed",
  head: Schema.decodeUnknownSync(Commit)(head),
});

export const scriptedTurn =
  (...results: Array<BuildReply>): Turn =>
  () => {
    const result = results.shift();
    if (!result) throw new Error("No scripted turn result");
    return result;
  };
