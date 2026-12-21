// The GET answers one live Layer remembers, to send their tag back as `If-None-Match` and to give one again when GitHub answers
// `304 Not Modified`. Not exported from the package: the live Layer makes one table when it is built, and it dies with the Layer.
// Each step here is one synchronous step, never held across a request.
import { MutableHashMap, Option, type Redacted, Schema } from "effect";

import type { Reply } from "../GitHub.ts";
import type { RememberedAnswers } from "../Settings.ts";

/**
 * What one stored answer serves: the target as sent (the path, then `?` and the query as it goes out), the `Accept` sent, and
 * the bearer kalfa itself puts in `Authorization`, `undefined` for none. The address, `User-Agent` and API version are fixed
 * for one Layer, so they need no place. The bearer stays `Redacted`, and two made from the same text are the same key.
 */
export type Selection = readonly [
  target: string,
  accept: string,
  bearer: Redacted.Redacted<string> | undefined,
];

/** The tag a send carries, and the identity of the stored answer it came from. */
export interface Validator {
  readonly etag: string;
  readonly entry: symbol;
}

interface Stored {
  readonly validator: Validator;
  readonly reply: Reply;
}

// RFC 9110 §8.8.3: one quoted opaque tag, maybe weak. A comma inside the quotes is allowed; `*`, a list and bare text are not.
const isEntityTag = Schema.is(
  Schema.String.check(Schema.isPattern(/^(?:W\/)?"[\x21\x23-\x7E\x80-\xFF]*"$/u)),
);

// RFC 9110 §8.8.3.2, the weak comparison `If-None-Match` uses: only the opaque part counts.
const opaque = (etag: string): string => (etag.startsWith("W/") ? etag.slice(2) : etag);

// The headers that describe the stored body, so a 304's own never replace them.
const BODY_HEADERS = new Set([
  "content-length",
  "content-encoding",
  "transfer-encoding",
  "content-range",
]);

// `Cache-Control` directives; a directive's quoted value may hold commas of its own.
const directives = (headers: Reply["headers"]): ReadonlyArray<string> =>
  (headers["cache-control"] ?? "").match(/(?:[^",]+|"(?:[^"\\]|\\.)*")+/gu) ?? [];

// A 2xx other than a part, with one valid tag, that GitHub lets a private client keep for every request kalfa sends. Every
// header that can vary and that kalfa sets is in the selection or fixed for the Layer, and a header kalfa never sends is absent
// each time, so only `Vary: *` refuses (RFC 9111 §4.1).
const storable = (reply: Reply): reply is Reply & { readonly headers: { readonly etag: string } } =>
  reply.status !== 206 &&
  reply.headers.etag !== undefined &&
  isEntityTag(reply.headers.etag) &&
  !directives(reply.headers).some((directive) => /^\s*no-store\s*(?:=|$)/iu.test(directive)) &&
  !(reply.headers.vary ?? "").split(",").some((name) => name.trim() === "*");

/**
 * One Layer's table: at most `capacity` stored answers, in the order they were stored. A stored answer is removed and set
 * again, so it moves to the back, and past `capacity` the first one leaves. A 304 or a lookup moves nothing.
 */
export const make = (capacity: typeof RememberedAnswers.Type) => {
  const answers = MutableHashMap.empty<Selection, Stored>();

  const at = (selection: Selection) =>
    Option.getOrUndefined(MutableHashMap.get(answers, selection));

  /** The tag to send for `selection`, or none. */
  const validator = (selection: Selection): Validator | undefined => at(selection)?.validator;

  /**
   * What a direct answer to a send of `selection` that carried `sent` becomes. A 304 is paired when the entry the tag came from
   * is still the one stored and the 304's own tag, if any, is the same under the weak comparison: then it is the stored answer,
   * freshened and marked `remembered`. A fresh 2xx replaces what was stored. Anything else is given as it came, and changes
   * nothing.
   */
  const read = (selection: Selection, sent: Validator | undefined, reply: Reply): Reply => {
    if (reply.status === 304) {
      const stored = at(selection);
      const etag = reply.headers.etag;

      if (
        sent === undefined ||
        stored?.validator.entry !== sent.entry ||
        (etag !== undefined && !(isEntityTag(etag) && opaque(etag) === opaque(sent.etag)))
      ) {
        return reply;
      }

      const headers = { ...stored.reply.headers };

      for (const [name, value] of Object.entries(reply.headers)) {
        if (!BODY_HEADERS.has(name)) {
          headers[name] = value;
        }
      }

      const freshened: Stored = {
        validator: { etag: etag ?? sent.etag, entry: sent.entry },
        reply: { ...stored.reply, headers },
      };

      // The same key: it keeps its identity and its place in the order.
      MutableHashMap.set(answers, selection, freshened);

      return { ...freshened.reply, remembered: true };
    }

    if (reply.status < 200 || reply.status >= 300) {
      return reply;
    }

    // A fresh answer ends the old one, even when the new one cannot be kept.
    MutableHashMap.remove(answers, selection);

    if (capacity > 0 && storable(reply)) {
      MutableHashMap.set(answers, selection, {
        validator: { etag: reply.headers.etag, entry: Symbol("remembered answer") },
        reply,
      });

      for (const [oldest] of answers) {
        if (MutableHashMap.size(answers) <= capacity) {
          break;
        }

        MutableHashMap.remove(answers, oldest);
      }
    }

    return reply;
  };

  return { validator, read };
};
