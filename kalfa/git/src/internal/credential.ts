/**
 * How a credential reaches git for one fetch, and how it is taken out of what git says: the credential helper git runs, the bytes the helper reads,
 * and the scrub of git's stderr.
 *
 * **Details**
 *
 * This is no entry point. `ProcessRepository.ts` uses it for the one transfer that has a credential.
 */
import { Redacted } from "effect";
import type * as Credentials from "../Credentials.ts";
import type * as Remote from "../Remote.ts";
import { fit } from "./bytes.ts";

/**
 * The credential helper a fetch runs, as git's `credential.helper` value: fixed text, holding no secret, the same on every fetch.
 *
 * **Details**
 *
 * git runs it in `sh` with the action as `$1`. For `get` it reads git's request from stdin up to the blank line, then the first two lines of descriptor 3 (the protocol and the host the fetch was given), and prints the rest of descriptor 3 only when git asked with both. Any other action reads its input and prints nothing. Descriptor 3 is read once, so a second ask gets nothing.
 */
export const HELPER =
  '!f() { if [ "$1" != get ]; then cat >/dev/null; return 0; fi; ' +
  "rp=; rh=; " +
  // oxlint-disable-next-line eslint/no-template-curly-in-string -- shell text: `${l#protocol=}` is the shell's own parameter expansion, never a JavaScript placeholder
  'while IFS= read -r l && [ -n "$l" ]; do case $l in protocol=*) rp=${l#protocol=} ;; host=*) rh=${l#host=} ;; esac; done; ' +
  'IFS= read -r p <&3 && IFS= read -r h <&3 && [ "$rp" = "$p" ] && [ "$rh" = "$h" ] && cat <&3; }; f';

const encoder = new TextEncoder();

/**
 * The two secrets of a credential as plain text, user name first, for the bytes of descriptor 3 and for the scrub of what git said.
 *
 * **Details**
 *
 * The password leaves its `Redacted` here, on the line that sends it, and nowhere else.
 */
export const secrets = (credential: Credentials.Credential): ReadonlyArray<string> => [
  credential.username,
  Redacted.value(credential.password),
];

/**
 * What descriptor 3 carries: the URL's protocol and host as git names them in a request, then the credential in git's helper format.
 *
 * **Details**
 *
 * The host is the URL's authority text as written, port included, since git sends that text. No line can break, since `Credential`'s fields hold no CR, LF or NUL.
 */
export const piped = (url: Remote.Url, credential: Credentials.Credential): Uint8Array => {
  // A local path has neither a protocol nor an authority, and git never asks the helper for one.
  const [, protocol = "", authority = ""] = /^([^:/]+):\/\/([^/]*)/.exec(url) ?? [];
  const [username, password] = secrets(credential);

  return encoder.encode(`${protocol}\n${authority}\nusername=${username}\npassword=${password}\n`);
};

const REDACTED = "<redacted>";

/**
 * How many bytes of git's stderr to read, so that `scrub` of them cut to `most` bytes leaves no part of any secret.
 *
 * **Details**
 *
 * Scrubbing shrinks text: a secret of `L` bytes becomes the ten bytes of `<redacted>`, so each byte of the scrubbed text stands for at most `ceil(L / 10)` bytes of the read, and `L` is at most the longest secret's length. A read of `most` times that, plus the longest secret's length, puts the end of the read, where a secret can be cut in two and stay in part, past the first `most` bytes of the scrubbed text, whatever the secrets before it were. The read is cut back to a whole character, which takes at most the last few bytes of it, and those belong to a character that is cut: a secret that is cut in part starts before that character or is taken out whole with it, so what lies before the secret is the same bytes. No secret: `most`.
 */
export const reach = (most: number, secrets: ReadonlyArray<string>): number => {
  const longest = Math.max(0, ...secrets.map((secret) => encoder.encode(secret).length));

  return most * Math.max(1, Math.ceil(longest / REDACTED.length)) + longest;
};

/** Where each occurrence of `secret` starts and ends in `text`, overlapping ones included. */
const occurrences = (text: string, secret: string): ReadonlyArray<readonly [start: number, end: number]> => {
  const found: Array<readonly [number, number]> = [];

  for (let at = text.indexOf(secret); at !== -1; at = text.indexOf(secret, at + 1)) {
    found.push([at, at + secret.length]);
  }

  return found;
};

/**
 * Git's stderr with every byte any occurrence of any non-empty secret covers taken out, then cut to `most` bytes at a character.
 *
 * **Details**
 *
 * Occurrences may overlap, such as a user name whose tail is the password's head, so this is a cover and not a pass of replacements: from the left, each occurrence that reaches past what the ones taken already cover is taken, and writes `<redacted>` once. Among occurrences that start at one place, the longest is taken first. Each taken occurrence covers at most the longest secret's length of new bytes, so `reach` holds. The caller reads `reach(most, secrets)` bytes of stderr, so no secret is left in part by the end of the read.
 */
export const scrub = (stderr: string, secrets: ReadonlyArray<string>, most: number): string => {
  const found = secrets
    .filter((secret) => secret !== "")
    .flatMap((secret) => occurrences(stderr, secret))
    .toSorted(([startA, endA], [startB, endB]) => startA - startB || endB - endA);

  let scrubbed = "";
  let covered = 0;

  for (const [start, end] of found) {
    if (end > covered) {
      scrubbed += `${stderr.slice(covered, start)}${REDACTED}`;
      covered = end;
    }
  }

  return fit(`${scrubbed}${stderr.slice(covered)}`, most);
};
