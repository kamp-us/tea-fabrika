// The parts of a call that need no Schema: filling the path, leaving out what a caller left out, checking what a URL can
// carry, reading GitHub's error body, and saying whether a failed write may have applied. Each is pure: the first three
// give a `Result` that `call` lifts into an Effect, `errorBody` gives its fields (each `undefined` when absent), and
// `mayHaveApplied` gives a boolean.
import { Option, Predicate, Result, Schema } from "effect";

const NAME = /\{([^{}]+)\}/g;

/** A value a path name takes: a text, or a whole number. */
export type PathValue = string | number | bigint;

/** The text of one path value, or why it is refused. */
const text = (name: string, value: PathValue): Result.Result<string, string> => {
  if (Predicate.isString(value)) {
    return value.trim() === ""
      ? Result.fail(`the path parameter ${name} cannot be empty or blank`)
      : value === "." || value === ".."
        ? Result.fail(`the path parameter ${name} cannot be . or ..`)
        : Result.succeed(value);
  }

  if (Predicate.isNumber(value)) {
    return Number.isInteger(value) && !Object.is(value, -0)
      ? Result.succeed(String(value))
      : Result.fail(
          `the path parameter ${name} must be a whole number, and ${String(value)} is not`,
        );
  }

  return Result.succeed(String(value));
};

/** A path made from its template, and the values it was made with, as they were sent. */
export interface Filled {
  readonly path: string;
  readonly values: Readonly<Record<string, string>>;
}

/**
 * Fills each `{name}` of a path template with the value the caller holds for it, written as `encodeURIComponent` writes it.
 *
 * A name is read only as an own key. A missing name, a blank text, `.` or `..` (a URL parser folds them, so they would
 * reach another route), a number that is not whole, and a text `encodeURIComponent` cannot write are refused.
 */
export const fill = (
  template: string,
  params: Readonly<Record<string, PathValue>>,
): Result.Result<Filled, string> =>
  Result.all(
    [...new Set(Array.from(template.matchAll(NAME), (found) => found[1] ?? ""))].map((name) => {
      const value = Object.hasOwn(params, name) ? params[name] : undefined;

      return value === undefined
        ? Result.fail(`the path parameter ${name} is missing`)
        : Result.map(text(name, value), (written) => [name, written] as const);
    }),
  ).pipe(
    Result.flatMap((entries) => {
      const values = new Map(entries);

      return Result.try({
        // One pass, so a value that holds `{repo}` is not filled again.
        try: () =>
          template.replace(NAME, (_, name: string) => encodeURIComponent(values.get(name) ?? "")),
        catch: () => "a path parameter holds a lone surrogate, which cannot be written in a URL",
      }).pipe(Result.map((path) => ({ path, values: Object.fromEntries(values) })));
    }),
  );

/** An encoded value as `call` reads it before it leaves out what was left out: JSON, with `undefined` where a key or an item was. */
export type Tree =
  | undefined
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Tree>
  | { readonly [key: string]: Tree };

/** The Schema that reads an encoded value as a `Tree`: it refuses what JSON cannot hold, such as `NaN` and a function. */
export const Tree: Schema.Codec<Tree> = Schema.Union([
  Schema.Undefined,
  Schema.Null,
  Schema.Boolean,
  Schema.Finite,
  Schema.String,
  Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
  Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<Tree> => Tree),
  ),
]);

/** The Schema that reads an encoded object, such as a query, as a record of `Tree`. */
export const TreeRecord = Schema.Record(
  Schema.String,
  Schema.suspend((): Schema.Codec<Tree> => Tree),
);

const isList = (tree: Tree): tree is ReadonlyArray<Tree> => Array.isArray(tree);

// A copy of `tree` as JSON, with `undefined` where a key was left out. An array may hold no such gap, since JSON would send it
// as `null`.
const walk = (tree: Tree, at: string): Result.Result<Schema.Json | undefined, string> => {
  if (
    tree === undefined ||
    tree === null ||
    Predicate.isString(tree) ||
    Predicate.isNumber(tree) ||
    Predicate.isBoolean(tree)
  ) {
    return Result.succeed(tree);
  }

  if (isList(tree)) {
    return Result.all(tree.map((item, index) => walk(item, `${at}[${index}]`))).pipe(
      Result.flatMap((items) => {
        const gap = items.indexOf(undefined);

        return gap === -1
          ? Result.succeed(items.filter(Predicate.isNotUndefined))
          : Result.fail(`${at}[${gap}] is left out of a list, which would send null`);
      }),
    );
  }

  return pruneRecord(tree, at);
};

const pruneRecord = (
  record: { readonly [key: string]: Tree },
  at: string,
): Result.Result<Schema.JsonObject, string> =>
  Result.all(
    Object.entries(record).map(([key, each]) =>
      Result.map(walk(each, `${at}.${key}`), (kept) => [key, kept] as const),
    ),
  ).pipe(
    Result.map((entries) =>
      Object.fromEntries(
        entries.filter((entry): entry is readonly [string, Schema.Json] => entry[1] !== undefined),
      ),
    ),
  );

/**
 * Makes an encoded value into what is sent: a copy with every key whose value is `undefined` left out, at any depth.
 *
 * An explicit `null`, `0`, `false`, `""`, `[]` and `{}` are kept, and so is a key such as `__proto__`. An `undefined` inside
 * a list is refused.
 */
export const prune = (tree: Tree): Result.Result<Schema.Json, string> =>
  Result.flatMap(walk(tree, "the value"), (kept) =>
    kept === undefined ? Result.fail("there is nothing to send") : Result.succeed(kept),
  );

/** The same as `prune`, for an object, such as a query. */
export const pruneObject = (record: {
  readonly [key: string]: Tree;
}): Result.Result<Schema.JsonObject, string> => pruneRecord(record, "the value");

/** What a URL's query can carry for one key: a text, a number, a boolean, or a list of them. */
export type QueryValue = string | number | boolean | ReadonlyArray<string | number | boolean>;

/** The query as a URL carries it. */
export type QueryRecord = Readonly<Record<string, QueryValue>>;

const isCarried = (value: Schema.Json): value is string | number | boolean =>
  Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value);

/**
 * Reads an encoded query as what a URL can carry, or says which key cannot be carried: a `null`, an object, or a list that
 * holds either. The message names the key and holds no value.
 */
export const queryValues = (query: Schema.JsonObject): Result.Result<QueryRecord, string> =>
  Result.all(
    Object.entries(query).map(([key, value]) =>
      isCarried(value) || (Array.isArray(value) && value.every(isCarried))
        ? Result.succeed([key, value] as const)
        : Result.fail(
            `the query value of ${key} is not a text, a number, a boolean or a list of them`,
          ),
    ),
  ).pipe(Result.map((entries) => Object.fromEntries(entries)));

/**
 * The query as the URL writes it: one pair per value, in key order as given, a list's key with `[]` after it, once per item, as
 * GitHub's description writes a list (`cwes[]=79&cwes[]=284&cwes[]=22`). A bare key given twice GitHub reads as its last value
 * only. An empty list writes nothing. No route declares a key that ends in `[]`, so no key is written as `k[][]`.
 */
export const queryPairs = (query: QueryRecord): ReadonlyArray<readonly [string, string]> =>
  Object.entries(query).flatMap(([key, value]): ReadonlyArray<readonly [string, string]> =>
    Array.isArray(value)
      ? value.map((each) => [`${key}[]`, String(each)] as const)
      : [[key, String(value)] as const],
  );

/** Whether a request that got no answer, or a 5xx, may have been carried out: a write that left may have been. */
export const mayHaveApplied = (method: string, left: boolean): boolean => left && method !== "GET";

/** What GitHub's error body says, each field on its own: `undefined` for a field it did not send, or sent as another kind. */
export interface ErrorFields {
  readonly message: string | undefined;
  readonly documentation_url: string | undefined;
  readonly errors: string | ReadonlyArray<Schema.Json> | undefined;
}

const Fields = Schema.Record(Schema.String, Schema.Json);

/**
 * Reads GitHub's error body field by field, so one field of another kind never hides the others. A body that is not a JSON
 * object says nothing.
 */
export const errorBody = (body: string): ErrorFields => {
  const object = Schema.decodeUnknownOption(Schema.fromJsonString(Fields))(body);

  if (Option.isNone(object)) {
    return { message: undefined, documentation_url: undefined, errors: undefined };
  }

  const field = <A>(name: string, schema: Schema.Decoder<A>): A | undefined =>
    Object.hasOwn(object.value, name)
      ? Option.getOrUndefined(Schema.decodeUnknownOption(schema)(object.value[name]))
      : undefined;

  return {
    message: field("message", Schema.String),
    documentation_url: field("documentation_url", Schema.String),
    errors: field("errors", Schema.Union([Schema.String, Schema.Array(Schema.Json)])),
  };
};

// ---- the `link` header (RFC 8288)

const TCHAR = /[!#$%&'*+\-.^_`|~0-9A-Za-z]/;

const isBlank = (mark: string | undefined): boolean => mark === " " || mark === "\t";

interface Link {
  readonly uri: string;
  readonly rels: ReadonlyArray<string>;
}

// Reads a header as its links, or says it is not one: the message names no part of the header.
const links = (header: string): Result.Result<ReadonlyArray<Link>, string> => {
  const broken = Result.fail("the link header is not one RFC 8288 describes");
  const found: Array<Link> = [];
  let at = 0;

  const skip = () => {
    while (isBlank(header[at])) {
      at += 1;
    }
  };

  const token = (): string => {
    const from = at;

    while (header[at] !== undefined && TCHAR.test(header[at] ?? "")) {
      at += 1;
    }

    return header.slice(from, at);
  };

  // A quoted string is read to its closing mark, a backslash taking the mark after it as it is; `undefined` when it never closes.
  const quoted = (): string | undefined => {
    let value = "";
    at += 1;

    while (at < header.length) {
      const mark = header[at] ?? "";

      if (mark === "\\") {
        value += header[at + 1] ?? "";
        at += 2;
      } else if (mark === '"') {
        at += 1;

        return value;
      } else {
        value += mark;
        at += 1;
      }
    }

    return undefined;
  };

  for (;;) {
    // RFC 9110 section 5.6.1.2: a recipient skips empty list elements (a stray comma), any number of them. Each costs one step, so
    // the header size the HTTP client allows is the bound.
    skip();

    while (header[at] === ",") {
      at += 1;
      skip();
    }

    if (at >= header.length) {
      // A header with no link at all is refused: GitHub leaves the header out when there is no other page.
      return found.length === 0 ? broken : Result.succeed(found);
    }

    if (header[at] !== "<") {
      return broken;
    }

    const close = header.indexOf(">", at);

    if (close === -1) {
      return broken;
    }

    const uri = header.slice(at + 1, close);
    at = close + 1;
    let rel: string | undefined;

    for (;;) {
      skip();

      if (header[at] !== ";") {
        break;
      }

      at += 1;
      skip();

      const name = token().toLowerCase();

      if (name === "") {
        return broken;
      }

      skip();

      let value: string | undefined;

      if (header[at] === "=") {
        at += 1;
        skip();
        value = header[at] === '"' ? quoted() : token();

        if (value === undefined || (header[at - 1] !== '"' && value === "")) {
          return broken;
        }
      }

      if (name === "rel" && rel === undefined) {
        rel = value ?? "";
      }
    }

    found.push({
      uri,
      rels: (rel ?? "")
        .toLowerCase()
        .split(/[ \t]+/)
        .filter((each) => each !== ""),
    });
    skip();

    // The comma, and any empty elements after it, are taken at the top of the loop.
    if (at < header.length && header[at] !== ",") {
      return broken;
    }
  }
};

/**
 * The query of the `rel="next"` link of a `link` header, or none. A header that breaks RFC 8288, two next links, or a next URL
 * that does not parse is refused, with a message that names no part of the header.
 *
 * A key that ends in `[]` is the list under the key without it, even with one value, since that is how `queryPairs` sends a list
 * and how GitHub echoes it. A bare key is a text when given once and a list when given twice. A bare key and its `[]` form make
 * one list, in the link's order.
 */
export const nextQuery = (
  link: string | undefined,
): Result.Result<Option.Option<QueryRecord>, string> => {
  if (link === undefined) {
    return Result.succeed(Option.none());
  }

  return Result.flatMap(links(link), (all) => {
    const next = all.filter((each) => each.rels.includes("next"));

    if (next.length === 0) {
      return Result.succeed(Option.none());
    }

    if (next.length > 1 || next[0] === undefined) {
      return Result.fail("the link header holds more than one next link");
    }

    const parsed = URL.canParse(next[0].uri) ? new URL(next[0].uri) : undefined;

    if (parsed === undefined) {
      return Result.fail("the next link is not a URL");
    }

    return Result.succeed(Option.some(readQuery(parsed.searchParams)));
  });
};

/**
 * A URL's query as a `QueryRecord`, the way `queryPairs` writes one: a key that ends in `[]` is the list under the key without
 * it, even with one value. A bare key is a text when given once and a list when given twice. A bare key and its `[]` form make
 * one list, in the URL's order.
 */
export const readQuery = (params: URLSearchParams): QueryRecord => {
  const grouped = new Map<string, { readonly values: Array<string>; list: boolean }>();

  for (const [written, value] of params) {
    const list = written.endsWith("[]");
    const key = list ? written.slice(0, -2) : written;
    const group = grouped.get(key) ?? { values: [], list: false };

    group.values.push(value);
    group.list ||= list;
    grouped.set(key, group);
  }

  return Object.fromEntries(
    [...grouped].map(
      ([key, { values, list }]) =>
        [key, list || values.length > 1 ? values : (values[0] ?? "")] as const,
    ),
  );
};

// ---- reading a path back into its template

/** The pattern one template segment matches a path segment with: each `{name}` takes text up to the literal after it. */
const segmentPattern = (segment: string): RegExp =>
  new RegExp(
    `^${segment
      .split(NAME)
      // `split` with a group gives literal, name, literal, name...: odd places are names.
      .map((part, index) =>
        index % 2 === 1 ? "(.+?)" : part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
      )
      .join("")}$`,
    "u",
  );

const namesOf = (segment: string): ReadonlyArray<string> =>
  Array.from(segment.matchAll(NAME), (found) => found[1] ?? "");

/**
 * The values of a path for a route template, or none when the path is not the template's. Each `{name}` takes one segment or
 * part of one (`{base}...{head}`, split at the first `...`), read back with `decodeURIComponent`; a value that does not decode,
 * or is empty, is no match.
 */
export const match = (
  template: string,
  path: string,
): Option.Option<Readonly<Record<string, string>>> => {
  const wanted = template.split("/");
  const given = path.split("/");

  if (wanted.length !== given.length) {
    return Option.none();
  }

  const values: Array<readonly [string, string]> = [];

  for (const [index, segment] of wanted.entries()) {
    const found = segmentPattern(segment).exec(given[index] ?? "");

    if (found === null) {
      return Option.none();
    }

    for (const [at, name] of namesOf(segment).entries()) {
      const decoded = Result.try({
        try: () => decodeURIComponent(found[at + 1] ?? ""),
        catch: () => "not decodable",
      });

      if (Result.isFailure(decoded)) {
        return Option.none();
      }

      values.push([name, decoded.success]);
    }
  }

  return Option.some(Object.fromEntries(values));
};

/** The literal text of a template segment: what is left with each `{name}` taken out. */
const literal = (segment: string): number => segment.replace(NAME, "").length;

/**
 * How two templates that matched the same path rank: at the first segment where their literal text differs in length, the one
 * with more comes first (a negative number when `a` is the more concrete), as OpenAPI ranks a concrete path before a templated
 * one. 0 when they tie, so a stable sort keeps the list order.
 */
export const compareConcrete = (a: string, b: string): number => {
  const left = a.split("/");
  const right = b.split("/");

  for (const [index, segment] of left.entries()) {
    const difference = literal(right[index] ?? "") - literal(segment);

    if (difference !== 0) {
      return difference;
    }
  }

  return 0;
};

/** One text per query, the same for the same keys and values in any order of the keys. */
export const queryKey = (query: QueryRecord): string =>
  JSON.stringify(
    Object.keys(query)
      .sort()
      .map((key) => {
        const value = query[key];

        return [key, (Array.isArray(value) ? value : [value]).map(String)];
      }),
  );
