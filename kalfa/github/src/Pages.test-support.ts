// What the laws of `GitHub.pages` share (ticket 1946): the routes, the stand-in's replies, and the generators. Each law applies,
// to each value it draws, one made from it for every class of odd value, so every class the plan names is reached in every run
// and no run can pass on less. The stand-in and the recording tracer are in GitHub.test-support.ts.
import {
  Arbitrary,
  Cause,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Predicate,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import {
  answerBody,
  between,
  interruptDraws,
  ListCheckRuns,
  readBody,
  runs,
  untyped,
  word,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { BRANCHES, DELETE_COMMENT, STAR, UPDATE_ISSUE } from "./Octokit.test-support.ts";
import * as GitHubTest from "./TestGitHub.ts";

// ---- the routes

/** A list of branches: the page size is the caller's own `per_page`, and each page is a list of names. */
export const ListBranches = GitHub.route(BRANCHES, {
  query: { per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ name: Schema.String })),
});

/** The same route with no page size declared: nothing in it takes `per_page`. */
export const ListBranchesUnsized = GitHub.route(BRANCHES, {
  success: Schema.Array(Schema.Struct({ name: Schema.String })),
});

/** The check runs route with a query value read as is, so a value a URL cannot carry reaches the check; it has a success to read. */
export const LoosePaged = GitHub.route(ListCheckRuns.route, {
  query: untyped({ per_page: Schema.Unknown }),
  success: Schema.Struct({ check_runs: Schema.Array(Schema.Struct({ id: Schema.Int })) }),
});

/** A route of each method that is not a GET, with an input that is good for it: each is handed to `pages` through a cast. */
export const writes = (
  owner: string,
  repo: string,
): ReadonlyArray<{ readonly op: GitHub.AnyRoute; readonly input: unknown }> => [
  {
    op: GitHub.route("POST /repos/{owner}/{repo}/issues", {
      payload: Schema.Struct({ title: Schema.String }),
    }),
    input: { params: { owner, repo }, payload: { title: "t" } },
  },
  { op: GitHub.route(STAR), input: { params: { owner, repo } } },
  { op: GitHub.route(UPDATE_ISSUE), input: { params: { owner, repo, issue_number: 1 } } },
  { op: GitHub.route(DELETE_COMMENT), input: { params: { owner, repo, comment_id: 1 } } },
];

// ---- pages of check runs

/** What a page of check runs is made of: the runs of `GitHub.test-support.ts`, at most five. */
const smallRuns = runs.pipe(Arbitrary.map((list) => list.slice(0, 5)));

/** One page of runs, as the generators draw it. */
export type Runs = typeof smallRuns extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What each law of the pages draws: a list of 2 to 6 pages (a), and one page that has no `link` header at all (b). */
export const pageLists = Arbitrary.all({
  owner: word,
  repo: word,
  ref: word,
  perPage: between(1, 100),
  list: Arbitrary.array(smallRuns, { minLength: 2, maxLength: 6 }),
  single: smallRuns,
});

/** The input of `pages` over the check runs route: the caller's own `per_page`. */
export const runsInput = (drawn: {
  readonly owner: string;
  readonly repo: string;
  readonly ref: string;
  readonly perPage: number;
}) => ({
  params: { owner: drawn.owner, repo: drawn.repo, ref: drawn.ref },
  query: { per_page: drawn.perPage },
});

/** A fixed input, for the laws that script every reply. */
export const SIZE = 3;

export const scripted = {
  params: { owner: "o", repo: "r", ref: "main" },
  query: { per_page: SIZE },
} as const;

/** The fake's answer for a list of pages of runs: each page is what a caller's Schema reads of it. */
// SAFETY of the cast: the fake types a list as a non-empty tuple, and a drawn list has a length no type holds.
export const fakeList = (list: ReadonlyArray<Runs>): GitHubTest.Answer =>
  GitHubTest.pages(ListCheckRuns, untyped(list.map(readBody)));

/** The reply a fake answers a request with, as an Effect a stand-in can send. */
export const viaFake =
  (fake: GitHubTest.Answer) =>
  (request: GitHub.Request): Effect.Effect<GitHub.Reply> =>
    Effect.sync(() => fake.reply(request));

/** A reply with a page of runs, as GitHub sends it, and a `link` header exactly when `link` is given. */
export const pageReply = (list: Runs, link?: string): GitHub.Reply => ({
  status: 200,
  headers: {
    "content-type": "application/json; charset=utf-8",
    ...(link === undefined ? {} : { link }),
  },
  body: JSON.stringify(answerBody(list)),
});

/** Reads a stream into an array as it goes, so a law sees the pages given before the stream failed. */
export const drained = <A, E, R>(stream: Stream.Stream<A, E, R>) => {
  const elements: Array<A> = [];

  return {
    elements,
    run: Stream.runForEach(stream, (each) =>
      Effect.sync(() => {
        elements.push(each);
      }),
    ),
  };
};

// ---- the query of a link, and the headers that carry it

const BASE = "https://api.github.com/repositories/1296269/check-runs";

/** One key of a next link's query as it is written, and the value a reader finds there. */
interface Pair {
  readonly key: string;
  readonly raw: string;
  readonly value: string;
}

/** A pair with a value that needs no encoding. */
export const plain = (key: string, value: string): Pair => ({ key, raw: value, value });

/** A pair whose value is a drawn word, written as `encodeURIComponent` writes it, then `piece`. */
const piecePair = (key: string, base: string, piece: Piece): Pair => ({
  key,
  raw: `${encodeURIComponent(base)}${piece.raw}`,
  value: `${base}${piece.value}`,
});

/** The text of a query, its pairs in the order given. */
export const queryText = (pairs: ReadonlyArray<Pair>): string =>
  pairs.map(({ key, raw }) => `${key}=${raw}`).join("&");

/** What a reader makes of those pairs: a key given once is a text, a key given twice is a list. */
export const queryRead = (
  pairs: ReadonlyArray<Pair>,
): Readonly<Record<string, string | ReadonlyArray<string>>> => {
  const grouped = new Map<string, Array<string>>();

  for (const { key, value } of pairs) {
    grouped.set(key, [...(grouped.get(key) ?? []), value]);
  }

  return Object.fromEntries(
    [...grouped].map(
      ([key, values]) => [key, values.length === 1 ? (values[0] ?? "") : values] as const,
    ),
  );
};

/** One link, written as GitHub writes it. */
const link = (query: string, rel: string, base = BASE): string =>
  `<${base}?${query}>; rel="${rel}"`;

/** The `link` header of a page that has a next page, as GitHub writes it. */
export const nextHeader = (pairs: ReadonlyArray<Pair>): string =>
  `${link(queryText(pairs), "next")}, ${link("per_page=3&page=99", "last")}`;

/** The query of page `page` of a list sized `SIZE`. */
export const pagePairs = (page: number, ...more: ReadonlyArray<Pair>): ReadonlyArray<Pair> => [
  plain("per_page", String(SIZE)),
  plain("page", String(page)),
  ...more,
];

/** A mark of a URL, written two ways: the raw text of a query, and the value a reader finds. */
interface Piece {
  readonly name: string;
  readonly raw: string;
  readonly value: string;
}

/** (d) What a next URL's query holds: marks that split a header or a query, escapes, letters past ASCII, and nothing at all. */
const PIECES: ReadonlyArray<Piece> = [
  { name: "a comma", raw: ",", value: "," },
  { name: "a semicolon", raw: ";", value: ";" },
  { name: "an encoded equals sign", raw: "%3D", value: "=" },
  { name: "an encoded ampersand", raw: "%26", value: "&" },
  { name: "a plus", raw: "+", value: " " },
  { name: "an encoded plus", raw: "%2B", value: "+" },
  { name: "an encoded space", raw: "%20", value: " " },
  { name: "an encoded greater-than sign", raw: "%3E", value: ">" },
  { name: "an encoded quote", raw: "%22", value: '"' },
  { name: "letters past ASCII, encoded", raw: "%C3%A9%E8%AE%BE", value: "é设" },
  { name: "letters past ASCII, as written", raw: "é设", value: "é设" },
  { name: "nothing", raw: "", value: "" },
];

/** A header case: the header, and the pairs of the query its next link holds, or `undefined` when it has no next link. */
interface LinkCase {
  readonly name: string;
  readonly header: string;
  readonly next: ReadonlyArray<Pair> | undefined;
}

/** (c) The ways a next link is written, each given the URI it holds. */
const NEXT_FORMS: ReadonlyArray<{
  readonly name: string;
  readonly write: (uri: string) => string;
}> = [
  { name: "rel quoted", write: (uri) => `<${uri}>; rel="next"` },
  { name: "rel bare", write: (uri) => `<${uri}>; rel=next` },
  { name: "rel in capitals", write: (uri) => `<${uri}>; rel="NEXT"` },
  { name: "rel in mixed case", write: (uri) => `<${uri}>; rel="Next"` },
  { name: "rel next last", write: (uri) => `<${uri}>; rel="next last"` },
  { name: "rel last next", write: (uri) => `<${uri}>; rel="last next"` },
  { name: "rel prev next", write: (uri) => `<${uri}>; rel="prev next"` },
  { name: "a second rel after the first", write: (uri) => `<${uri}>; rel="next"; rel="prev"` },
  { name: "no space after the semicolon", write: (uri) => `<${uri}>;rel="next"` },
  { name: "spaces around the semicolon", write: (uri) => `<${uri}> ; rel="next"` },
  { name: "a tab after the semicolon", write: (uri) => `<${uri}>;\trel="next"` },
  { name: "a title with a comma before", write: (uri) => `<${uri}>; title="a, b"; rel="next"` },
  { name: "a title with a comma after", write: (uri) => `<${uri}>; rel="next"; title="a, b"` },
  {
    name: "a title with an escaped quote",
    write: (uri) => `<${uri}>; title="x\\"y, z"; rel="next"`,
  },
  { name: "a rel with one escaped letter", write: (uri) => `<${uri}>; rel="n\\ext"` },
  { name: "a rel with every letter escaped", write: (uri) => `<${uri}>; rel="\\n\\e\\x\\t"` },
  {
    name: "a rel with an escaped space between two types",
    write: (uri) => `<${uri}>; rel="last\\ next"`,
  },
  { name: "a type", write: (uri) => `<${uri}>; rel="next"; type="application/json"` },
  { name: "an extended title", write: (uri) => `<${uri}>; rel="next"; title*=UTF-8''%C3%A9` },
];

/** The separators between links: a comma, with and without space around it. */
const SEPARATORS = [", ", ",", " , "] as const;

/** (e) The links of a header that has none of them as next. */
const NOT_NEXT: ReadonlyArray<{ readonly name: string; readonly write: (uri: string) => string }> =
  [
    { name: "prev", write: (uri) => `<${uri}>; rel="prev"` },
    { name: "first", write: (uri) => `<${uri}>; rel="first"` },
    { name: "last", write: (uri) => `<${uri}>; rel="last"` },
    { name: "last in capitals", write: (uri) => `<${uri}>; rel="LAST"` },
    { name: "prev, then a second rel next", write: (uri) => `<${uri}>; rel="prev"; rel="next"` },
    { name: "no rel", write: (uri) => `<${uri}>; title="t"` },
    { name: "a rel that only starts with next", write: (uri) => `<${uri}>; rel="nexts"` },
    { name: "next as a title", write: (uri) => `<${uri}>; title="next"` },
    { name: "next as a rev", write: (uri) => `<${uri}>; rev="next"` },
    {
      name: "a rel with an escaped letter that is not next",
      write: (uri) => `<${uri}>; rel="n\\ext\\s"`,
    },
    { name: "an empty URI on a last link", write: () => `<>; rel="last"` },
  ];

/**
 * The headers (c), (d) and (e) of the plan: a next link among others in each written form and each place; a next URL whose
 * query holds each mark of `PIECES`, and a key given twice; and headers with no next link. `base` is a drawn word, `page` the page
 * the next link names, and `at` moves where the next link stands.
 */
export const linkCases = (base: string, page: number, at: number): ReadonlyArray<LinkCase> => {
  const uriFor = (pairs: ReadonlyArray<Pair>) => `${BASE}?${queryText(pairs)}`;

  const around: ReadonlyArray<string> = [
    `<${uriFor(pagePairs(page - 1))}>; rel="prev"`,
    `<${uriFor(pagePairs(1))}>; rel="first"`,
    `<${uriFor(pagePairs(99))}>; rel="last"`,
  ];

  /** The links around, with `written` put at a place that moves from case to case. */
  const among = (written: string, place: number, separator: string): string => {
    const spot = place % (around.length + 1);

    return [...around.slice(0, spot), written, ...around.slice(spot)].join(separator);
  };

  const next = pagePairs(page);

  const forms = NEXT_FORMS.map((form, index): LinkCase => ({
    name: `c: ${form.name}`,
    header: among(
      form.write(uriFor(next)),
      at + index,
      SEPARATORS[index % SEPARATORS.length] ?? ", ",
    ),
    next,
  }));

  const marks = PIECES.flatMap((piece, index): ReadonlyArray<LinkCase> => {
    const once = [...next, piecePair("x", base, piece)];

    const twice = [
      ...next,
      piecePair("x", base, piece),
      piecePair("x", `${base}2`, PIECES[PIECES.length - 1 - index] ?? piece),
    ];

    return [
      {
        name: `d: ${piece.name}`,
        header: among(`<${uriFor(once)}>; rel="next"`, at + index, ", "),
        next: once,
      },
      {
        name: `d: ${piece.name}, a key twice`,
        header: `<${uriFor(twice)}>; rel="next"`,
        next: twice,
      },
    ];
  });

  const empty = [...next, plain("e", "")];

  const ends = NOT_NEXT.map((form, index): LinkCase => ({
    name: `e: ${form.name}`,
    header: among(form.write(uriFor(pagePairs(page + 1))), at + index, ", "),
    next: undefined,
  }));

  return [
    ...forms,
    ...marks,
    { name: "d: an empty value", header: `<${uriFor(empty)}>; rel="next"`, next: empty },
    ...ends,
    // An empty URI is a URI reference (RFC 8288), and it stands first as well as among the others.
    { name: "e: an empty URI first, a last link", header: `<>; rel="last"`, next: undefined },
    {
      name: "d: an empty URI first, then a next link",
      header: `<>; rel="last", ${link(queryText(next), "next")}`,
      next,
    },
    {
      name: "e: the last page's prev and first",
      header: `${link(queryText(pagePairs(page - 1)), "prev")}, ${link(queryText(pagePairs(1)), "first")}`,
      next: undefined,
    },
  ];
};

/** The text between two links that holds `count` empty list elements: one more comma than empties, with spaces and tabs drawn by `at`. */
const emptiesBetween = (count: number, at: number): string => {
  const blanks = ["", " ", "\t", "  ", " \t"] as const;

  return `${Array.from({ length: count + 1 }, (_, index) => `${blanks[(at + index) % blanks.length] ?? ""},`).join("")} `;
};

/**
 * (p) Headers with empty list elements (stray commas, RFC 9110 section 5.6.1.2): leading, between links, trailing, and all three
 * at once, each with the query its next link holds, or `undefined` for the one with no next link. `run` is a drawn count of empty
 * elements in a row, and `at` moves where the next link stands and the space around the commas.
 */
export const emptyCases = (
  base: string,
  page: number,
  at: number,
  run: number,
): ReadonlyArray<LinkCase> => {
  const uriFor = (pairs: ReadonlyArray<Pair>) => `${BASE}?${queryText(pairs)}`;
  const next = pagePairs(page);
  const nextLink = `<${uriFor(next)}>; rel="next"`;
  const prev = `<${uriFor(pagePairs(page - 1))}>; rel="prev"`;
  const first = `<${uriFor(pagePairs(1))}>; rel="first"`;
  const last = `<${uriFor(pagePairs(99))}>; rel="last"`;

  // The comma piece of (d), and two commas in a row: a reader that drops empty elements by deleting `,,` or by splitting the header
  // on commas breaks this query.
  const comma = PIECES[0] ?? { name: "a comma", raw: ",", value: "," };
  const twoCommas = { name: "two commas", raw: ",,", value: ",," };
  const commaNext = [...next, piecePair("x", base, comma), piecePair("y", `${base}2`, twoCommas)];
  const commaLink = `<${uriFor(commaNext)}>; rel="next"`;

  // The links around the next one, the next link put at a place `at` moves.
  const others = [prev, first, last];
  const spot = at % (others.length + 1);
  const placed = [...others.slice(0, spot), nextLink, ...others.slice(spot)];
  const empties = emptiesBetween(run, at);

  return [
    { name: "p: leading, a comma and a space", header: `, ${nextLink}`, next },
    { name: "p: leading, a comma", header: `,${nextLink}`, next },
    { name: "p: leading, a tab before the comma", header: `\t,  ${nextLink}`, next },
    { name: "p: leading, a run of empties", header: `, , , ${nextLink}`, next },
    { name: "p: leading, a drawn run of empties", header: `${empties}${nextLink}`, next },
    { name: "p: between, one empty", header: `${prev}, , ${nextLink}`, next },
    { name: "p: between, two commas", header: `${prev},,${nextLink}`, next },
    { name: "p: between, a space and a tab", header: `${prev} ,\t, ${nextLink}`, next },
    { name: "p: between, a drawn run of empties", header: `${prev}${empties}${nextLink}`, next },
    {
      name: "p: a drawn run between every link, the next link moved",
      header: placed.join(emptiesBetween(run, at + 1)),
      next,
    },
    { name: "p: trailing, a comma", header: `${nextLink}, ${last},`, next },
    { name: "p: trailing, a comma and a space", header: `${nextLink}, ${last}, `, next },
    { name: "p: trailing, two commas", header: `${nextLink}, ${last},,`, next },
    { name: "p: trailing, the next link alone", header: `${nextLink},`, next },
    { name: "p: trailing, a drawn run of empties", header: `${nextLink}${empties}`, next },
    {
      name: "p: leading, between and trailing at once",
      header: `, ${prev}, , ${nextLink}, ${last},`,
      next,
    },
    {
      name: "p: the next link after an empty element, then the end",
      header: `${prev}, , ${nextLink}`,
      next,
    },
    {
      name: "p: a next query that holds commas, two in a row, among empties",
      header: `, ${prev}, , ${commaLink}${empties}${last}, ,`,
      next: commaNext,
    },
    { name: "p: no next link, among empties", header: `${prev}, , ${first},`, next: undefined },
  ];
};

/** A next link case whose query holds a list key, and what the request after it must carry as its query. */
interface ListKeyCase {
  readonly name: string;
  readonly header: string;
  readonly query: Readonly<Record<string, string | ReadonlyArray<string>>>;
}

/**
 * (r) A next link whose query holds a key with `[]` after it, as GitHub writes a list it was sent (`x%5B%5D=a&x%5B%5D=b`), each
 * beside `per_page` and `page` so it is read past G2's rules: the key twice, and twice with one value (H1 sends a list with a
 * repeat), once, with its brackets raw and encoded, beside its bare form in either order, and a key that holds `[]` inside its
 * name. Each value is a drawn word with a mark of `PIECES` in it.
 */
export const listKeyCases = (
  base: string,
  page: number,
  at: number,
): ReadonlyArray<ListKeyCase> => {
  const piece = (shift: number): Piece =>
    PIECES[(at + shift) % PIECES.length] ?? { name: "none", raw: "", value: "" };
  const one = piecePair("x%5B%5D", base, piece(0));
  const two = piecePair("x%5B%5D", `${base}2`, piece(1));
  const three = piecePair("x%5B%5D", `${base}3`, piece(2));
  const raw = { ...two, key: "x[]" };
  const bare = piecePair("x", `${base}4`, piece(3));
  const sized = { per_page: String(SIZE), page: String(page) };

  const write = (
    pairs: ReadonlyArray<Pair>,
    query: ListKeyCase["query"],
    name: string,
  ): ListKeyCase => ({
    name,
    header: nextHeader(pagePairs(page, ...pairs)),
    query: { ...sized, ...query },
  });

  return [
    write(
      [one, two, three],
      { x: [one.value, two.value, three.value] },
      "r: x[] three times, as GitHub writes it",
    ),
    write([one, two], { x: [one.value, two.value] }, "r: x[] twice"),
    write([one, { ...one }], { x: [one.value, one.value] }, "r: x[] twice, the same value"),
    write([one], { x: [one.value] }, "r: x[] once, still a list"),
    write(
      [one, raw],
      { x: [one.value, raw.value] },
      "r: x%5B%5D then x[], the brackets encoded and raw",
    ),
    write([raw], { x: [raw.value] }, "r: x[] once, the brackets raw"),
    write([bare, one], { x: [bare.value, one.value] }, "r: a bare x, then x[]"),
    write(
      [one, bare, two],
      { x: [one.value, bare.value, two.value] },
      "r: x[], a bare x, then x[]",
    ),
    write([plain("a[]b", "1")], { "a[]b": "1" }, "r: a key with [] inside, raw"),
    write(
      [plain("a%5B%5Db", "1"), plain("a%5B%5Db", "2")],
      { "a[]b": ["1", "2"] },
      "r: a key with [] inside, twice",
    ),
    write([plain("a[]b%5B%5D", "1")], { "a[]b": ["1"] }, "r: a key with [] inside and after"),
  ];
};

/**
 * (f) A header that cannot be read, each holding `tag`, so a message that shows any part of the header is seen. Each is a header
 * the stand-in sends on a 2xx whose body decodes.
 */
export const badHeaders = (
  tag: string,
  page: number,
): ReadonlyArray<{ readonly name: string; readonly header: string }> => {
  const uri = `${BASE}?${queryText(pagePairs(page, plain("after", tag)))}`;
  const other = `${BASE}?${queryText(pagePairs(page + 1, plain("after", tag)))}`;

  return [
    { name: "f: no <", header: `${uri}; rel="next"` },
    { name: "f: an unclosed >", header: `<${uri}; rel="next"` },
    { name: "f: a param with no name", header: `<${uri}>; ="next"` },
    { name: "f: text after the > that is no param", header: `<${uri}> junk${tag}` },
    { name: "f: an unclosed quote", header: `<${uri}>; rel="next${tag}` },
    { name: "f: a next URI that is no URL", header: `<http://[${tag}>; rel="next"` },
    { name: "f: two next links", header: `<${uri}>; rel="next", <${other}>; rel="next"` },
    {
      name: "f: two next links, the second a rel list",
      header: `<${uri}>; rel="next", <${other}>; rel="last next"`,
    },
    { name: "f: a good link, then junk", header: `<${uri}>; rel="next", junk${tag}` },
    // A `>` somewhere after a link that has no `<`: a reader that starts at the first character of it reads a link.
    { name: "f: no <, but a > after the URI", header: `${uri}>; rel="next"` },
    {
      name: "f: a second link with no <, but a > after its URI",
      header: `<${uri}>; rel="last", ${other}>; rel="next"`,
    },
    { name: "f: a next link with an empty URI", header: `<>; rel="next"` },
    // Two links with no comma between: a reader that takes the next `<` as a new link without its comma reads a next link here.
    {
      name: "f: two links, no comma between",
      header: `<${uri}>; rel="last" <${other}>; rel="next"`,
    },
    {
      name: "f: two links, no comma and no space between",
      header: `<${uri}>; rel="last"<${other}>; rel="next"`,
    },
    // (q) A header with no link in it at all, only empty list elements or nothing: GitHub leaves the header out when there is no
    // other page, so this is a broken header, never the end of the list. These hold no marker, so the check that the message
    // names no part of the header is empty for them; the others still bite.
    { name: "q: an empty header", header: "" },
    { name: "q: one comma", header: "," },
    { name: "q: a comma between spaces", header: " , " },
    { name: "q: two commas", header: ",," },
    { name: "q: a tab", header: "\t" },
  ];
};

// ---- links that point somewhere else

/** (g) The places a next link's URL may name, none of them the route's own path. */
export const placesMoved = (
  base: string,
): ReadonlyArray<{ readonly name: string; readonly url: string }> => [
  {
    name: "g: GitHub's /repositories path",
    url: "https://api.github.com/repositories/1296269/commits/main/check-runs",
  },
  {
    name: "g: an Enterprise Server prefix",
    url: "https://ghe.example.test/api/v3/repos/o/r/commits/main/check-runs",
  },
  { name: "g: a made-up path", url: `https://api.github.com/${encodeURIComponent(base)}/x/y` },
  {
    name: "g: another host",
    url: "https://elsewhere.example.test/repos/o/r/commits/main/check-runs",
  },
  { name: "g: http", url: "http://api.github.com/repos/o/r/commits/main/check-runs" },
];

/** What the first request of the law of `moved` asks: a page size and three more keys of the route. */
export const FIRST = {
  per_page: SIZE,
  status: "queued",
  filter: "all",
  check_name: "lint",
} as const;

/** (h) The queries a next link may carry: one that drops keys the request had, and one that adds keys the request did not have. */
export const queriesMoved = (
  cursor: string,
): ReadonlyArray<{ readonly name: string; readonly pairs: ReadonlyArray<Pair> }> => [
  { name: "h: drops the filters", pairs: pagePairs(2) },
  {
    name: "h: adds a cursor",
    pairs: [plain("per_page", String(SIZE)), plain("after", cursor), plain("page", "2")],
  },
  { name: "h: drops the page size", pairs: [plain("page", "2")] },
  {
    name: "h: keeps every key and adds a before",
    pairs: [...pagePairs(2, plain("status", "queued")), plain("before", cursor)],
  },
];

// ---- failures at page k

/** One way page `k` fails: the reply the stand-in sends, or the failure the service holds. */
interface Failing {
  readonly name: string;
  readonly reply: GitHub.Reply | undefined;
  readonly limited: GitHub.RateLimited | undefined;
  /** Whether the failure is the success Schema refusing the answer, which keeps what it refused with as the cause. */
  readonly refused?: true;
}

/** (j) The failures of a page, each with a `link` header that names a next page, so a stream that read it first goes on. */
export const failings = (drawn: {
  readonly tag: string;
  readonly client: number;
  readonly server: number;
  readonly redirect: number;
  readonly informational: number;
}): ReadonlyArray<Failing> => {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    link: nextHeader(pagePairs(1000)),
  };

  const reply = (status: number, body: Schema.Json): GitHub.Reply => ({
    status,
    headers,
    body: JSON.stringify(body),
  });

  return [
    {
      name: "j: a 4xx with GitHub's error body",
      reply: reply(drawn.client, {
        message: drawn.tag,
        documentation_url: "https://docs.github.com/rest",
        errors: [{ resource: "x", code: drawn.tag }],
      }),
      limited: undefined,
    },
    { name: "j: a 5xx", reply: reply(drawn.server, { message: drawn.tag }), limited: undefined },
    {
      name: "j: a 2xx the success Schema refuses",
      reply: reply(200, { check_runs: [{ id: drawn.tag, name: drawn.tag }], other: drawn.tag }),
      limited: undefined,
      refused: true,
    },
    { name: "j: a 3xx", reply: reply(drawn.redirect, { message: drawn.tag }), limited: undefined },
    {
      name: "j: a 1xx",
      reply: reply(drawn.informational, { message: drawn.tag }),
      limited: undefined,
    },
    {
      name: "j: the service's RateLimited",
      reply: undefined,
      limited: new GitHub.RateLimited({
        operation: ListCheckRuns.route,
        until: DateTime.makeUnsafe(drawn.server),
        limit: "primary",
      }),
    },
  ];
};

/**
 * The stand-in's answer for a list that fails at page `k`: a page before it names the next one, page `k` fails as `each` says, and
 * a page after it, which a stream must not ask for, is a plain one.
 */
export const failsAt =
  (k: number, each: Failing) =>
  (_request: GitHub.Request, index: number): Effect.Effect<GitHub.Reply, GitHub.RateLimited> => {
    if (index < k - 1) {
      return Effect.succeed(pageReply([], nextHeader(pagePairs(index + 2))));
    }

    if (index > k - 1) {
      return Effect.succeed(pageReply([]));
    }

    return each.limited === undefined
      ? Effect.succeed(each.reply ?? pageReply([]))
      : Effect.fail(each.limited);
  };

/** What the law of failures draws: the page that fails, and the numbers of each status kind. */
export const failureDraws = Arbitrary.all({
  tag: word,
  k: between(2, 6),
  client: between(400, 499),
  server: between(500, 599),
  redirect: between(300, 399),
  informational: between(100, 199),
});

/** What a failure says to a caller, as plain data a law compares. */
type FailureShape = Readonly<Record<string, Schema.Json | undefined>>;

/** The route, the reason's tag and the fields a caller reads of a failure; `none` for a value that is no typed failure. */
export const failureShape = (
  error: GitHub.GitHubError | GitHub.RateLimited | undefined,
): FailureShape => {
  if (error === undefined) {
    return { none: true };
  }

  if (Predicate.isTagged(error, "RateLimited")) {
    return {
      operation: error.operation,
      limit: error.limit,
      until: DateTime.toEpochMillis(error.until),
    };
  }

  const { reason } = error;

  if (Predicate.isTagged(reason, "ClientError")) {
    return {
      operation: error.operation,
      tag: reason._tag,
      status: reason.status,
      message: reason.message,
      documentationUrl: reason.documentationUrl,
      errors: reason.errors,
    };
  }

  if (Predicate.isTagged(reason, "ServerError")) {
    return {
      operation: error.operation,
      tag: reason._tag,
      status: reason.status,
      mayHaveApplied: reason.mayHaveApplied,
    };
  }

  if (Predicate.isTagged(reason, "Undecodable")) {
    return {
      operation: error.operation,
      tag: reason._tag,
      side: reason.side,
      message: reason.message,
    };
  }

  return { operation: error.operation, tag: reason._tag };
};

// ---- pairs drawn for the other laws

/** A number of pages, a page taken, and a marker for the laws of the stream's own behavior. */
export const takeDraws = Arbitrary.all({
  list: Arbitrary.array(smallRuns, { minLength: 2, maxLength: 6 }),
  take: between(0, 1000),
});

/** What the law of the link headers draws: a word, the page the next link names, and where it stands. */
export const linkDraws = Arbitrary.all({
  base: word,
  page: between(2, 40),
  at: between(0, 1000),
  run: between(1, 200),
});

/** What the laws of a bad header, a loop and a moved link draw. */
export const oddDraws = Arbitrary.all({
  base: word,
  which: between(0, 1000),
  size: between(1, 4),
});

/** A marker made of letters and digits only, so it stays what it is inside a URL, a header and a query. */
export const markerText = (which: number, base: string): string =>
  `zq${which.toString(36)}x${base.replace(/[^A-Za-z0-9]/gu, "")}`;

// ---- time, and an interrupted read

/** (w) A stand-in that moves the test clock by `step` seconds before each answer, so each span ends at its own, non-zero time. */
export const ticking =
  <E>(
    step: number,
    answer: (request: GitHub.Request, index: number) => Effect.Effect<GitHub.Reply, E>,
  ) =>
  (request: GitHub.Request, index: number): Effect.Effect<GitHub.Reply, E> =>
    TestClock.adjust(Duration.seconds(step)).pipe(Effect.andThen(answer(request, index)));

/**
 * The stand-in's answer for a list read cut at page `k`: each page before it names the next one, after `step` seconds, and page
 * `k` either reports `cause` or (s) says it was asked, on `asked`, and never answers.
 */
export const cutAt =
  (k: number, step: number, asked: Deferred.Deferred<void>, cause?: Cause.Cause<never>) =>
  (_request: GitHub.Request, index: number): Effect.Effect<GitHub.Reply> =>
    index < k - 1
      ? ticking(step, () => Effect.succeed(pageReply([], nextHeader(pagePairs(index + 2)))))(
          _request,
          index,
        )
      : cause === undefined
        ? Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.failCause(cause);

/** What the law of an interrupted read draws: the page cut, from 1 to 6, the seconds each page takes, and the interruption. */
export const cutDraws = Arbitrary.all({
  k: between(1, 6),
  step: between(1, 5),
  interruption: interruptDraws,
});
