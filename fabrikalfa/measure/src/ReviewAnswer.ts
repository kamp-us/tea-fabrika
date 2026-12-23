/** What a comment says as a review answer. Pure: the one place that reads a comment's text, and it gives none of it on. */
import type { Option } from "effect";

import type { Answered } from "./Snapshot.ts";

export const readAnswer = (_body: string): Option.Option<Pick<Answered, "says" | "commit">> => {
  throw new Error("not built");
};
