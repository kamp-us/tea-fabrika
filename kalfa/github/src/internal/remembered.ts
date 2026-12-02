import { MutableHashMap, Option, type Redacted, Schema } from "effect";
import type { Reply } from "../GitHub.ts";
import type { RememberedAnswers } from "../Settings.ts";

export const Confirmed = Symbol("GitHub remembered answer confirmed by 304");

export type Selection = readonly [
  target: string,
  accept: string,
  apiVersion: string,
  bearer: Redacted.Redacted<string> | undefined,
];

interface Validator {
  readonly etag: string;
  readonly entry: symbol;
}

interface RememberedAnswer {
  readonly validator: Validator;
  readonly reply: Reply;
}

// RFC 9110 entity-tag: exactly one quoted opaque tag, optionally weak. A comma inside the quotes is legal.
const EntityTag = Schema.is(Schema.String.check(Schema.isPattern(/^(?:W\/)?"[\x21\x23-\x7E\x80-\xFF]*"$/u)));

const opaque = (etag: string): string => (etag.startsWith("W/") ? etag.slice(2) : etag);

const represented = new Set([
  "accept",
  "authorization",
  "host",
  "user-agent",
  "x-github-api-version",
  "accept-encoding",
]);

const canRemember = (headers: Reply["headers"]): boolean => {
  // Directive values may themselves contain quoted commas. Accept-Encoding varies the transport's encoding, not the text it returns.
  const directives = (headers["cache-control"] ?? "").match(/(?:[^",]+|"(?:[^"\\]|\\.)*")+/gu) ?? [];
  return (
    !directives.some((directive) => /^\s*no-store\s*(?:=|$)/iu.test(directive)) &&
    (headers.vary ?? "")
      .split(",")
      .map((field) => field.trim().toLowerCase())
      .every((field) => field === "" || represented.has(field))
  );
};

export const make = (capacity: typeof RememberedAnswers.Type) => {
  const answers = MutableHashMap.empty<Selection, RememberedAnswer>();
  const at = (selection: Selection) => Option.getOrUndefined(MutableHashMap.get(answers, selection));

  const read = (selection: Selection, sent: Validator | undefined, reply: Reply): Reply => {
    const etag = reply.headers.etag;

    if (reply.status === 304) {
      const current = at(selection);
      if (sent === undefined || current === undefined || current.validator.entry !== sent.entry) return reply;
      if (
        etag !== undefined &&
        (!EntityTag(etag) ||
          (etag.startsWith("W/") ? opaque(etag) !== opaque(current.validator.etag) : etag !== current.validator.etag))
      )
        return reply;

      const headers = { ...current.reply.headers, ...reply.headers };
      if (!canRemember(headers)) {
        MutableHashMap.remove(answers, selection);
        return reply;
      }

      const updated = { ...current.reply, headers };
      MutableHashMap.set(answers, selection, {
        validator: { ...current.validator, etag: etag ?? current.validator.etag },
        reply: updated,
      });
      const confirmed = { ...updated, [Confirmed]: true };
      return confirmed;
    }

    if (capacity === 0 || reply.status < 200 || reply.status >= 300) return reply;

    // A fresh direct success supersedes the old answer, even if we cannot keep the new one.
    MutableHashMap.remove(answers, selection);
    if (reply.status !== 206 && EntityTag(etag) && canRemember(reply.headers)) {
      MutableHashMap.set(answers, selection, { validator: { etag, entry: Symbol() }, reply });
      if (MutableHashMap.size(answers) > capacity) {
        const oldest = answers[Symbol.iterator]().next();
        if (!oldest.done) MutableHashMap.remove(answers, oldest.value[0]);
      }
    }
    return reply;
  };

  return { validator: (selection: Selection) => at(selection)?.validator, read };
};
