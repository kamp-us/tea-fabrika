/**
 * How a credential reaches git for one fetch, and how it is taken out of what git says: the credential helper git runs, the bytes the helper reads,
 * and the scrub of git's stderr as it arrives.
 *
 * **Details**
 *
 * This is no entry point. `ProcessRepository.ts` uses it for the one transfer that has a credential.
 */
import { Channel, Effect, Redacted, Stream } from "effect";
import type * as Credentials from "../Credentials.ts";
import type * as Remote from "../Remote.ts";
import { fit } from "./bytes.ts";
import type { Keep } from "./command.ts";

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

/** How many bytes of UTF-8 a text takes, counted without encoding it: a surrogate pair is one four-byte character. */
const utf8Size = (text: string): number => {
  let size = 0;

  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);

    if (unit < 0x80) {
      size += 1;
    } else if (unit < 0x800) {
      size += 2;
    } else if (unit >= 0xd800 && unit < 0xdc00 && at + 1 < text.length) {
      size += 4;
      at += 1;
    } else {
      size += 3;
    }
  }

  return size;
};

/** Whether a code unit is the second half of a surrogate pair, where no character starts. */
const isSecondHalf = (unit: number): boolean => unit >= 0xdc00 && unit < 0xe000;

/**
 * What the scrub holds while git's stderr arrives.
 *
 * **Details**
 *
 * Positions are UTF-16 code units. `L` is the longest non-empty secret's length in them.
 */
export type Scrubbing =
  /**
   * Still reading. `kept` is the scrubbed text so far, under `most` bytes, and `bytes` is its UTF-8 size. `tail` is the text whose starts are not decided yet,
   * shorter than `L`. `over` is how much of the tail's head an occurrence already taken covers, from 0 to the tail's length.
   */
  | {
      readonly _tag: "Reading";
      readonly kept: string;
      readonly bytes: number;
      readonly tail: string;
      readonly over: number;
    }
  /** The scrubbed text reached `most` bytes: `kept` is the answer, cut at a character. Every later chunk is drained unkept. */
  | { readonly _tag: "Full"; readonly kept: string };

/**
 * The scrub as a fold over the text of git's stderr, chunk by chunk: where to start, one step per chunk, and the answer at the end.
 *
 * **Details**
 *
 * A step costs its chunk plus the tail, and holds under `most` bytes of scrubbed text and under `L` code units of tail, so the read is linear in what git
 * says and holds near `most`, however long a secret is.
 */
export interface Scrubber {
  readonly empty: Scrubbing;
  readonly step: (so: Scrubbing, text: string) => Scrubbing;
  readonly end: (so: Scrubbing) => string;
}

/** Where each occurrence of `secret` starts and ends in `text`, overlapping ones included, for the starts before `edge`. */
const occurrences = (
  text: string,
  secret: string,
  edge: number,
): ReadonlyArray<readonly [start: number, end: number]> => {
  const found: Array<readonly [number, number]> = [];

  for (let at = text.indexOf(secret); at !== -1 && at < edge; at = text.indexOf(secret, at + 1)) {
    found.push([at, at + secret.length]);
  }

  return found;
};

/**
 * The scrub of git's stderr as a fold: every code unit any occurrence of any non-empty secret covers is taken out, and the text is cut to `most` bytes at a
 * character.
 *
 * **Details**
 *
 * Occurrences may overlap, such as a user name whose tail is the password's head, so this is a cover and not a pass of replacements: from the left, each
 * occurrence that reaches past what the ones taken already cover is taken, and writes `<redacted>` once. Among occurrences that start at one place, the
 * longest is taken first. A start is decided once `L` code units of text from it have come in, since every occurrence there then lies whole in what came:
 * the text before the decided starts is written, and the rest waits as the tail. The scrubbed text only grows at its end, so once it holds `most` bytes
 * its cut is the cut of the whole scrub, and the rest is drained unkept.
 */
export const scrubber = (secrets: ReadonlyArray<string>, most: number): Scrubber => {
  const wanted = secrets.filter((secret) => secret !== "");
  const longest = Math.max(0, ...wanted.map((secret) => secret.length));

  // Decides every start before `edge` in `window`, from `over` covered on: what it writes, and how far the last occurrence taken reaches.
  const decide = (window: string, edge: number, over: number) => {
    const found = wanted
      .flatMap((secret) => occurrences(window, secret, edge))
      .toSorted(([startA, endA], [startB, endB]) => startA - startB || endB - endA);

    const pieces: Array<string> = [];
    let covered = over;

    for (const [start, end] of found) {
      if (end > covered) {
        pieces.push(window.slice(covered, start), REDACTED);
        covered = end;
      }
    }

    if (covered < edge) {
      pieces.push(window.slice(covered, edge));
    }

    return { written: pieces.join(""), covered };
  };

  const step = (so: Scrubbing, text: string): Scrubbing => {
    if (so._tag === "Full") {
      return so;
    }

    const window = `${so.tail}${text}`;
    // The starts with `L` code units of text from them. One that would split a character moves past it: no secret starts with a second half.
    const reach = Math.max(0, window.length - Math.max(0, longest - 1));
    const edge = isSecondHalf(window.charCodeAt(reach)) ? reach + 1 : reach;
    const { written, covered } = decide(window, edge, so.over);
    const kept = `${so.kept}${written}`;
    const bytes = so.bytes + utf8Size(written);

    return bytes >= most
      ? { _tag: "Full", kept: fit(kept, most) }
      : { _tag: "Reading", kept, bytes, tail: window.slice(edge), over: Math.max(0, covered - edge) };
  };

  const end = (so: Scrubbing): string =>
    so._tag === "Full" ? so.kept : fit(`${so.kept}${decide(so.tail, so.tail.length, so.over).written}`, most);

  return {
    empty: most > 0 ? { _tag: "Reading", kept: "", bytes: 0, tail: "", over: 0 } : { _tag: "Full", kept: "" },
    step,
    end,
  };
};

/**
 * Git's stderr with every byte any occurrence of any non-empty secret covers taken out, then cut to `most` bytes at a character: the fold over the whole
 * text as one chunk.
 */
export const scrub = (stderr: string, secrets: ReadonlyArray<string>, most: number): string => {
  const { empty, step, end } = scrubber(secrets, most);

  return end(step(empty, stderr));
};

/**
 * How the transfer with a credential keeps its stderr: decoded and scrubbed as it arrives, so at most `most` bytes of scrubbed text are held, and the rest
 * read and dropped so a full pipe never stalls git.
 *
 * **Details**
 *
 * The decoder keeps a byte order mark as a character and carries a character a chunk cuts into the next chunk, so the text is what one decode of all the
 * bytes gives.
 */
export const scrubbed =
  (secrets: ReadonlyArray<string>, most: number): Keep =>
  (stderr) => {
    const { empty, step, end } = scrubber(secrets, most);

    return stderr.pipe(
      Stream.pipeThroughChannel(Channel.decodeText("utf-8", { ignoreBOM: true })),
      Stream.runFold(() => empty, step),
      Effect.map(end),
    );
  };
