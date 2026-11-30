/**
 * The one text an invite key ever signs: a fixed first line, the project, the invite and the accepting key, each ending in a line feed.
 *
 * **Details**
 *
 * Its first character is `k` and every change text's is `{`, and its first line differs from the sign-in text's, so the invite key's signature never reads as
 * a change or a sign-in proof, and no other signature reads as it. The project and the two key ids hold no line feed, so it splits back one way only.
 */
import type { KeyId, ProjectId } from "../Ids.ts";

const PREFIX = "kalfa-identity-accept\n";

/** The accept text of an invite and the key that accepts it. */
export const text = (project: ProjectId, invite: KeyId, key: KeyId): string =>
  `${PREFIX}${project}\n${invite}\n${key}\n`;
