// What counts as an answer on the screen of a room prompt. Nothing here types or waits.
import { randomInt } from "node:crypto";

/** One row of a room as the prompt writes it: `13:45  a        #   words`. A talk row has the sign `#`. */
export interface Row {
  readonly by: string;
  readonly sign: string;
  readonly text: string;
}
const row = /^\d\d:\d\d {2}(.+?) {2,}([#>+·!?])(?: +(.*))?$/u;
export const rowsOf = (screen: string): readonly Row[] =>
  screen.split("\n").flatMap((line) => {
    const [, by, sign, text = ""] = row.exec(line.trimEnd()) ?? [];
    return by && sign ? [{ by, sign, text }] : [];
  });

export interface Question {
  /** The post that was typed last, by whom. Only what is below it can answer. */
  readonly post: { readonly by: string; readonly text: string };
  /** Who answers. The answer of a job is by the job. */
  readonly by: string;
  readonly answer: string;
}
/** `lost`: the post is not on the screen, so nobody can say what is below it. */
export type Found = "answered" | "no answer" | "lost";
export const look = (screen: string, { post, by, answer }: Question): Found => {
  const rows = rowsOf(screen);
  const at = rows.findLastIndex(
    (one) => one.sign === "#" && one.by === post.by && one.text === post.text,
  );
  if (at < 0) return "lost";
  return rows.slice(at + 1).some((one) => one.by === by && one.text === answer)
    ? "answered"
    : "no answer";
};
/** Whether this text was there before anybody could answer. Then it proves nothing. */
export const known = (answer: string, typed: readonly string[], screen: string) =>
  [screen, ...typed].some((text) => text.includes(answer));

/** A new word for one question. */
export const word = () =>
  Array.from({ length: 12 }, () => String.fromCharCode(97 + randomInt(26))).join("");
