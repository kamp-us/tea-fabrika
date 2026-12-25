/**
 * What a chat may be sent: one text, and it begins with the project's own words. Claude Code can read a command where a text
 * begins with one, or in the last of several texts. Only a run on the image could show that it reads none behind these words,
 * so this does not show that no command of Claude Code runs. That requirement is not met.
 */
import type { ContentBlock } from "@agentclientprotocol/sdk";

/** The id of a person, or the name of an agent, as `@kalfa/identity` has them. Neither can hold a space or a `/`. */
const NAME = "[A-Za-z0-9_-]{1,64}";
/** The first line of `fixedText` in `MentionTurns.ts` of `@kalfa/os`. A law there holds the two together. */
const OPENING = new RegExp(
  `^${NAME}(?:, an agent of ${NAME},)? mentioned you in a room of a project\\. The message follows\\.\\n`,
  "u",
);

/** Whether this whole prompt has the one shape. */
export const opens = (prompt: ReadonlyArray<ContentBlock>): boolean => {
  const [only, ...more] = prompt;
  return (
    only?.type === "text" &&
    more.length === 0 &&
    Object.keys(only).length === 2 &&
    OPENING.test(only.text)
  );
};
