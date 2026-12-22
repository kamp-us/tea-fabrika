// The laws of the values (V1 to V8, V12, V14, E1, E2): a repository path, the two numbers, a host account, a change request and its classes, a filter, the one name
// no field may have, the ask of a host commit, a comment's values, the hidden cause of an error, a refusal's reason, and that every drawn repository path is a Permissions reference (V12). They run in memory on every pull request. Every class a generator must reach is applied to each run's drawn value, and the law
// names the classes it needs, so a class dropped from a generator fails here loudly.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Effect,
  Equal,
  Hash,
  HashMap,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";

import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import {
  accountId,
  between,
  filtersFor,
  changeId,
  passes,
  path,
  CONTROLS,
  PATH_ACCEPT_CLASSES,
  PATH_REFUSE_CLASSES,
  pathAccepted,
  pathRefused,
  pathRefusedWhole,
  placement,
  plain,
  REACHED,
  REFERENCE_ID,
  REFERENCE_REFUSED,
  reached,
  scene,
  SEED,
  WHITE_SPACE,
  WHOLE_CLASSES,
  wordPart,
  worldFrom,
} from "./CodeHost.test-support.ts";
import {
  aroundVisible,
  blanks,
  blankTexts,
  COMMENT_REACHED,
  commentScene,
  commentWorld,
  issueId,
  reachedComments,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import * as Errors from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import {
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  encodedAsk,
  REFUSED_ASK_CLASSES,
  reachedCommits,
  refusedAsks,
} from "./HostCommit.test-support.ts";
import * as HostCommit from "./HostCommit.ts";
import * as Codehost from "./index.ts";
import * as Issue from "./Issue.ts";
import * as RepositoryPath from "./RepositoryPath.ts";

const RUNS = { arbitrary: { runs: 200, seed: SEED } };

const decodesPath = Schema.decodeUnknownResult(RepositoryPath.RepositoryPath);

// V1. Plant: allow an empty part, so `a//b` is accepted; trim the text before checking, so a space at an end is accepted; lower-case the text, so the
// mixed-case class is not read back as written; forbid only U+0000 to U+001F and U+007F (the C1 controls pass); forbid every Cc but U+0085; forbid
// only the ASCII space (U+00A0 and the other White_Space characters pass); leave U+2028 and U+2029 out of the spaces; let `:` through (a colon red);
// let `#` through (a hash red); keep White_Space in place of `\s` (U+FEFF red, and its member of the reference class); refuse only ASCII `\s`
// (U+00A0 to U+3000 of the reference class red).
it.prop(
  "V1 repository paths: RepositoryPath accepts each accepted class and refuses each refused class, and never trims or folds case",
  { part: wordPart, place: placement },
  ({ part, place }) => {
    expect(
      pathAccepted(part).map(([label]) => label),
      "the generator reaches every accepted class",
    ).toEqual(PATH_ACCEPT_CLASSES);
    expect(
      pathRefused(part).map(([label]) => label),
      "and every refused class",
    ).toEqual(PATH_REFUSE_CLASSES);

    for (const [label, text] of pathAccepted(part)) {
      const result = decodesPath(text);

      expect(Result.isSuccess(result), `${label} is accepted: ${JSON.stringify(text)}`).toBe(true);
      expect(Result.getOrUndefined(result), `${label}: kept as written, letter case and all`).toBe(
        text,
      );
    }

    for (const [label, text] of pathRefused(part)) {
      expect(
        Result.isFailure(decodesPath(text)),
        `${label} is refused: ${JSON.stringify(text)}`,
      ).toBe(true);
    }

    // The whole of each class, not a few members: every Unicode Cc character (U+0080 to U+009F too), every White_Space character and the
    // line breaks past ASCII, at a drawn place of the path.
    expect(CONTROLS.length, "the whole of Cc: 32 + 33 characters").toBe(65);
    expect(CONTROLS, "and the C1 range is in it").toContain("\u0085");
    expect(WHITE_SPACE, "the whole of White_Space reaches past ASCII").toEqual(
      expect.arrayContaining([" ", "\u00A0", "\u0085", "\u2028", "\u2029", "\u3000"]),
    );
    expect(
      REFERENCE_REFUSED,
      "what a Permissions reference id refuses reaches past White_Space",
    ).toEqual(expect.arrayContaining([" ", "\u00A0", "\u3000", "\uFEFF", "#", ":"]));

    const whole = pathRefusedWhole(part, place);

    expect(
      WHOLE_CLASSES.every((label) => whole.some(([each]) => each.startsWith(label))),
      "the generator reaches every whole class",
    ).toBe(true);

    for (const [label, text] of whole) {
      expect(
        Result.isFailure(decodesPath(text)),
        `${label} is refused: ${JSON.stringify(text)}`,
      ).toBe(true);
    }
  },
  RUNS,
);

const numbers = { value: between(1, 2_147_483_647) };

// V2. Plant: drop `isGreaterThan(0)` from the numbers, so 0 and a negative one are accepted; compare the number only in a change request id, so two
// ids of two repositories are one (f).
it.prop(
  "V2 ids: ChangeNumber and AccountId take whole numbers above 0 and refuse 0, negatives and fractions, and two ChangeRequestIds with the same fields are equal and one HashMap key, and differ when either field does",
  { drawn: scene, ...numbers },
  ({ drawn, value }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    for (const [place, schema] of [
      ["ChangeNumber", ChangeRequest.ChangeNumber],
      ["AccountId", HostAccount.AccountId],
    ] as const) {
      const decode = Schema.decodeUnknownResult(schema);

      expect(Result.isSuccess(decode(value)), `${place} takes ${value}`).toBe(true);

      for (const bad of [
        0,
        -value,
        value + 0.5,
        String(value),
        Number.NaN,
        Number.POSITIVE_INFINITY,
      ]) {
        expect(Result.isFailure(decode(bad)), `${place} refuses ${String(bad)}`).toBe(true);
      }
    }

    const one = changeId(world.repository, value);
    const same = changeId(path(world.repository), value);
    const elsewhere = changeId(world.other, value);
    const another = changeId(world.repository, value === 1 ? 2 : value - 1);

    expect(Equal.equals(one, same), "the same fields are equal").toBe(true);
    expect(Hash.hash(one), "with one hash").toBe(Hash.hash(same));
    expect(Equal.equals(one, elsewhere), "another repository is another id").toBe(false);
    expect(Equal.equals(one, another), "another number is another id").toBe(false);

    const keyed = HashMap.make([one, "held"]);

    expect(Option.getOrUndefined(HashMap.get(keyed, same)), "an equal id finds the key").toBe(
      "held",
    );
    expect(Option.isNone(HashMap.get(keyed, elsewhere)), "another repository does not").toBe(true);
    expect(Option.isNone(HashMap.get(keyed, another)), "another number does not").toBe(true);
  },
  RUNS,
);

const hostAccount = (id: HostAccount.HostAccount["id"], name: string) =>
  new HostAccount.HostAccount({ id: accountId(id), name });

/** Another class with the same fields as a host account: its value holds the same id, and is no host account. */
class Lookalike extends Schema.Class<Lookalike, { readonly brand: unique symbol }>(
  "@kalfa/codehost/test/Lookalike",
)({
  id: HostAccount.AccountId,
  name: Schema.String,
}) {
  [Equal.symbol](that: Equal.Equal): boolean {
    return this === that;
  }

  [Hash.symbol](): number {
    return Hash.number(this.id);
  }
}

// V3. Plant: delete the `Equal.symbol` method, so two accounts of one id are two (l); hash by name, so equal accounts have two hashes (l); compare by
// name, so two of one name and two ids are one (l); drop the `Schema.is` check from the method, so a value of another class with the same id is equal;
// replace `that.id === this.id` with `true`, so two accounts of two ids are equal.
it.prop(
  "V3 host accounts: two accounts with one id are equal with one hash, whatever their names, and two with different ids are not, even with one name",
  { drawn: scene },
  ({ drawn }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    const [a, b] = world.accounts.sameId;
    const [c, d] = world.accounts.sameName;

    expect(a.name, "two names").not.toBe(b.name);
    expect(Equal.equals(a, b), "one id is one account").toBe(true);
    expect(Hash.hash(a), "with one hash").toBe(Hash.hash(b));
    expect(Equal.equals(b, a), "both ways").toBe(true);
    expect(c.name, "one name").toBe(d.name);
    expect(Equal.equals(c, d), "two ids are two accounts, though the name is one").toBe(false);
    expect(
      Equal.equals(a, hostAccount(a.id, a.name)),
      "and an account is equal to its own copy",
    ).toBe(true);
    expect(HashMap.has(HashMap.make([a, 1]), b), "an equal account is the same key").toBe(true);
    expect(HashMap.has(HashMap.make([c, 1]), d), "and another id is another key").toBe(false);

    // The account's own method, called directly, since `Equal.equals` reads the hashes first and may never reach it.
    expect(a[Equal.symbol](b), "its own method: one id is equal").toBe(true);
    expect(a[Equal.symbol](a), "an account is equal to itself").toBe(true);
    expect(c[Equal.symbol](d), "its own method: two ids are not, whatever the names").toBe(false);
    expect(
      a[Equal.symbol](new Lookalike({ id: a.id, name: a.name })),
      "a value of another class that holds the same id is no host account",
    ).toBe(false);
  },
  RUNS,
);

// V14. Plant: make `kind` required; give it a default of "person"; let `kind` into the account's equality.
it.prop(
  "V14 an account whose host said no kind: the text from before accounts had one decodes, has no kind and encodes to the same text, a said kind is kept, any other is refused, and the account is the same one either way",
  { drawn: scene },
  ({ drawn }) => {
    const [{ id, name }] = worldFrom(drawn).accounts.sameId;
    const codec = Schema.toCodecJson(HostAccount.HostAccount);
    const decode = Schema.decodeUnknownResult(codec);
    const encode = Schema.encodeSync(codec);
    const unsaid = Result.getOrThrow(decode({ id, name }));

    expect(Object.hasOwn(unsaid, "kind"), "no kind, and none guessed").toBe(false);
    expect(encode(unsaid), "written as it was read").toEqual({ id, name });

    for (const kind of ["person", "bot"] as const) {
      const said = Result.getOrThrow(decode({ id, name, kind }));

      expect(said.kind, `${kind} is kept`).toBe(kind);
      expect(encode(said), `${kind} is written`).toEqual({ id, name, kind });
      expect(Equal.equals(said, unsaid), "one id is one account").toBe(true);
      expect(Hash.hash(said), "with one hash").toBe(Hash.hash(unsaid));
    }

    for (const kind of ["User", "", null]) {
      expect(Result.isFailure(decode({ id, name, kind })), `kind ${String(kind)}`).toBe(true);
    }
  },
  RUNS,
);

// V4. Plant: tag `Closed` as `Merged` (d); give `ref` the bare name (s); fill the source's repository from the id's (e, e2); drop `mergedAs` from the encoding (c);
// `Schema.Option` for `OptionFromNullOr`, so a gone source repository encodes as an `Option` and not `null` (e2); give `Ghost` a defaulted `login: "ghost"`
// field (l2); decode `{ _tag: "Ghost" }` to an `Account` of a fixed id (l2).
it.prop(
  "V4 change requests: every class decodes what it encodes and keeps its tag, source.ref is refs/heads/ then the name, a fork's source keeps its own repository, a gone source repository encodes as null and decodes back to none, and an author encodes as exactly its account or exactly the ghost and decodes back to it",
  { drawn: scene },
  ({ drawn }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    const tags = new Set<string>();

    for (const held of world.held) {
      const encoded = Schema.encodeSync(ChangeRequest.ChangeRequest)(held);
      const decoded = Schema.decodeUnknownSync(ChangeRequest.ChangeRequest)(encoded);

      tags.add(held._tag);
      expect(decoded._tag, "its tag is kept").toBe(held._tag);
      expect(plain(decoded), "its fields are kept, whole").toEqual(plain(held));
      expect(Equal.equals(decoded, held), "and it is equal to the original").toBe(true);
      expect(held.source.ref, "the full ref of the source branch").toBe(
        `refs/heads/${held.source.name}`,
      );
      expect(decoded.source.repository, "the source's own repository is kept").toEqual(
        held.source.repository,
      );
      expect(encoded.source.repository, "a gone source repository encodes as null").toBe(
        Option.getOrNull(held.source.repository),
      );
      expect(
        encoded.author,
        "an author encodes as exactly its account, and the ghost as exactly its tag",
      ).toEqual(
        Author.Author.match(held.author, {
          Account: ({ account }) => ({
            _tag: "Account",
            account: { id: account.id, name: account.name },
          }),
          Ghost: () => ({ _tag: "Ghost" }),
        }),
      );
      expect(
        Option.isNone(decoded.source.repository),
        "a gone source repository decodes to none",
      ).toBe(Option.isNone(held.source.repository));
      expect(decoded.author._tag, "an author decodes to its own case").toBe(held.author._tag);
      expect(Equal.equals(decoded.author, held.author), "and is equal to it").toBe(true);

      if (Predicate.isTagged(held, "Merged") && Predicate.isTagged(decoded, "Merged")) {
        expect(Object.keys(encoded), "the commit it was merged as is in the encoding").toContain(
          "mergedAs",
        );
        expect(decoded.mergedAs, "the commit it was merged as is kept").toBe(held.mergedAs);
        expect(decoded.mergedAs, "and it is the one the host gave").toBe(`b${drawn.hexes[1]}`);
        expect(decoded.mergedAs, "and it is not the newest commit").not.toBe(decoded.newest);
      } else {
        expect(Object.keys(encoded), `a ${held._tag} has no mergedAs`).not.toContain("mergedAs");
      }
    }

    expect([...tags].toSorted(), "every class was held").toEqual([
      "Closed",
      "Draft",
      "Merged",
      "Open",
    ]);

    const fork = world.held.find((each) =>
      Option.exists(each.source.repository, (path) => path !== each.id.repository),
    );

    expect(
      fork?.source.repository,
      "a fork's source is in another repository than its target",
    ).toEqual(Option.some(world.other));
    expect(fork?.id.repository, "whose id is in the repository").toBe(world.repository);
  },
  RUNS,
);

const masks = { mask: between(1, 15) };

// V5. Plant: ignore `states` in `matches`, so a state filter passes every class (p); compare the source branch's name only, so another repository's branch of
// the same name passes (q); compare names when either repository is gone, or take a gone repository as any, so a gone source and a named one of one name pass (q2);
// ignore `author` (u2, u3); compare accounts by name (u); take the ghost filter as any author (u2); join the checks with `||` (u3).
it.prop(
  "V5 filters: Filter.matches passes a change request exactly when its tag is listed or no list is given, its source equals the filter's or none is given, and its author is the filter's (one account by id, or both the ghost) or none is given",
  { drawn: scene, ...masks },
  ({ drawn, mask }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    const tags = (["Draft", "Open", "Merged", "Closed"] as const).filter(
      (_, index) => (mask & (1 << index)) !== 0,
    );
    const [first, ...rest] = tags;

    const drawnStates =
      first === undefined ? [] : [new ChangeRequest.Filter({ states: [first, ...rest] })];
    const sources = [...new Set(world.held.map((each) => each.source))];
    const authors = [...new Set(world.held.map((each) => each.author))];

    const filters = [
      ...filtersFor(world).map(([, filter]) => filter),
      ...drawnStates,
      ...sources.flatMap((source) => [
        new ChangeRequest.Filter({ source }),
        ...drawnStates.map((each) =>
          each.states === undefined
            ? each
            : new ChangeRequest.Filter({ states: each.states, source }),
        ),
      ]),
      ...authors.flatMap((author) => [
        new ChangeRequest.Filter({ author }),
        ...drawnStates.map((each) =>
          each.states === undefined
            ? each
            : new ChangeRequest.Filter({ states: each.states, author }),
        ),
      ]),
    ];

    let passed = 0;
    let refused = 0;

    for (const filter of filters) {
      for (const held of world.held) {
        const matched = filter.matches(held);

        expect(
          matched,
          `${JSON.stringify(Schema.encodeSync(ChangeRequest.Filter)(filter))} on ${held._tag} ${held.id.number}`,
        ).toBe(passes(filter, held));

        if (matched) {
          passed += 1;
        } else {
          refused += 1;
        }
      }
    }

    expect(passed, "some pass").toBeGreaterThan(0);
    expect(refused, "and some do not").toBeGreaterThan(0);
  },
  RUNS,
);

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** Every key that is a property of an object type in a JSON Schema document, at any depth. */
const isList = Schema.is(Schema.Array(Schema.Json));

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

const propertyNames = (json: Schema.Json): ReadonlyArray<string> => {
  if (isList(json)) {
    return json.flatMap(propertyNames);
  }

  if (!isRecord(json)) {
    return [];
  }

  return Object.entries(json).flatMap(([key, value]) => [
    ...(key === "properties" && isRecord(value) ? Object.keys(value) : []),
    ...propertyNames(value),
  ]);
};

// V6. Plant: rename `author` to `by` in the fields every class has; type `author` as a bare union of the two tags, so the account is dropped.
it("V6 scenario: no field of any exported schema of the core, at any depth, is named by", () => {
  // scenario: the core's exported schemas at head, walked field by field; no generated input says what a module exports.
  const schemas = Object.entries(Codehost).flatMap(([module, exported]) =>
    Object.entries(exported).flatMap(([name, value]) =>
      Schema.isSchema(value) ? [{ place: `${module}.${name}`, value }] : [],
    ),
  );

  expect(schemas.length, "the walk finds the schemas").toBeGreaterThan(10);

  const fields = schemas.flatMap(({ place, value }) =>
    propertyNames(readJson(JSON.stringify(Schema.toJsonSchemaDocument(value)))).map((field) => ({
      place,
      field,
    })),
  );

  const names = new Set(fields.map((each) => each.field));

  for (const field of ["author", "repository", "number", "mergedAs", "most"]) {
    expect(names.has(field), `the walk reaches ${field}`).toBe(true);
  }

  const ofChangeRequests = new Set(
    fields.filter((each) => each.place === "ChangeRequest.ChangeRequest").map((each) => each.field),
  );

  expect(ofChangeRequests.has("account"), "a change request's author holds an account").toBe(true);

  expect(
    fields.filter((each) => each.field === "by"),
    "no field is named by",
  ).toEqual([]);
});

const decodesAsk = Schema.decodeUnknownResult(HostCommit.HostCommit);

/** An ask as plain data, bytes as numbers, so two asks compare whole with `toEqual`. */
const plainAsk = (ask: HostCommit.HostCommit) => ({
  repository: ask.repository,
  on: { tag: ask.on._tag, branch: ask.on.branch, parent: ask.on.parent },
  changes: [...ask.changes].map(([at, change]) => [at, change === "absent" ? change : [...change]]),
  message: ask.message,
});

// V7. Plant: drop the NUL check from `Message` (v); trim the message (g); key `Changes` by `Schema.String` (v).
it.prop(
  "V7 the ask: HostCommit decodes what it encodes, keeps the tag of OnBranch and NewBranch, keeps bytes and message exactly, and refuses each refused class",
  { drawn: commitScene },
  ({ drawn }) => {
    const world = commitWorld(drawn);
    expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

    const asks = [...world.commits.map((each) => each.ask), world.asks.newFresh, world.asks.eAlone];

    expect(new Set(asks.map((each) => each.on._tag)), "both kinds of branch").toEqual(
      new Set(["OnBranch", "NewBranch"]),
    );

    for (const ask of asks) {
      const decoded = decodesAsk(encodedAsk(ask));

      expect(Result.isSuccess(decoded), `${ask.on._tag}: decodes what it encodes`).toBe(true);

      if (Result.isSuccess(decoded)) {
        expect(plainAsk(decoded.success), "every field, bytes and message exactly").toEqual(
          plainAsk(ask),
        );
        expect(decoded.success.message, "the message, byte for byte").toBe(world.message);
      }
    }

    const refused = refusedAsks(world);

    expect(
      refused.map(([label]) => label),
      "the generator reaches every refused class",
    ).toEqual([...REFUSED_ASK_CLASSES]);

    for (const [label, input] of refused) {
      expect(Result.isFailure(decodesAsk(input)), `${label} is refused`).toBe(true);
    }
  },
  RUNS,
);

const TextJson = Schema.fromJsonString(Comment.Text);
const TargetJson = Schema.fromJsonString(Comment.Target);
const PostedJson = Schema.fromJsonString(Comment.Posted);
const IssueIdJson = Schema.fromJsonString(Issue.IssueId);

/** Drawn numbers around the edge of "a whole number above 0": 0, negatives, fractions and whole numbers. */
const edgeNumbers = Arbitrary.all({
  whole: between(-1000, 1_000_000),
  tenths: between(1, 9),
});

// V8. Plant: `Text` as `Schema.NonEmptyString` ((k2), (k3) red); `Text` trims ((k4) red); `IssueNumber` with no `isGreaterThan(0)`; `Link` that takes
// `http:`.
it.prop(
  "V8 a comment's values: Text refuses the blank texts and keeps every other one byte for byte through JSON, IssueNumber and CommentId take only whole numbers above 0, Link only https, Target decodes by its tag, and Posted and IssueId round trip and are equal by their fields",
  { drawn: commentScene, blank: blanks, number: edgeNumbers },
  ({ drawn, blank, number }) => {
    const world = commentWorld(drawn);
    const decodesText = Schema.decodeUnknownResult(Comment.Text);

    expect(
      blankTexts(blank).map(([label]) => label),
      "the generator reaches every blank class",
    ).toEqual([
      "(k1) the empty text",
      "(k2) spaces, tabs and line breaks only",
      "(k3) white space past ASCII only",
    ]);

    for (const [label, blankText] of blankTexts(blank)) {
      expect(
        Result.isFailure(decodesText(blankText)),
        `${label} is refused: ${JSON.stringify(blankText)}`,
      ).toBe(true);
    }

    for (const [label, kept] of [
      ["(k4) white space around one visible character", aroundVisible(blank)],
      ...world.texts.map((each) => [each.label, each.text] as const),
    ] as const) {
      const read = Schema.decodeUnknownResult(TextJson)(JSON.stringify(kept));

      expect(Result.getOrUndefined(read), `${label}: kept byte for byte through JSON`).toBe(kept);
    }

    // After the texts, so a Text that changes its input fails above on what it changed.
    expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

    // The numbers: a whole number above 0 only, for an issue's and a comment's alike.
    const candidates = [number.whole, -number.whole, number.whole + number.tenths / 10, 0, 1];

    for (const schema of [Issue.IssueNumber, Comment.CommentId]) {
      for (const candidate of candidates) {
        expect(
          Result.isSuccess(Schema.decodeUnknownResult(schema)(candidate)),
          `${candidate}: taken exactly when it is a whole number above 0`,
        ).toBe(Number.isInteger(candidate) && candidate > 0);
      }
    }

    const links: ReadonlyArray<readonly [string, boolean]> = [
      [`https://github.com/${world.here}/issues/1#issuecomment-${drawn.id}`, true],
      [`https://${drawn.word}.invalid/x`, true],
      [`http://github.com/${world.here}/issues/1`, false],
      [`ftp://${drawn.word}`, false],
      ["https://", false],
      [`https://a ${drawn.word}`, false],
      [` https://${drawn.word}`, false],
      [`github.com/${world.here}`, false],
    ];

    for (const [link, taken] of links) {
      expect(
        Result.isSuccess(Schema.decodeUnknownResult(Comment.Link)(link)),
        `${JSON.stringify(link)}`,
      ).toBe(taken);
    }

    // A target keeps its kind through JSON, though both kinds hold the same fields.
    for (const each of [...world.held, ...world.unheld]) {
      const read = Result.getOrUndefined(
        Schema.decodeUnknownResult(TargetJson)(Schema.encodeSync(TargetJson)(each.on)),
      );

      expect(read?._tag, `${each.label}: the kind is kept`).toBe(each.on._tag);
      expect(
        read !== undefined && Equal.equals(read, each.on),
        `${each.label}: and it is equal`,
      ).toBe(true);
    }

    const comment = new Comment.Posted({
      id: Schema.decodeSync(Comment.CommentId)(drawn.id),
      link: Schema.decodeSync(Comment.Link)(
        `https://github.com/${world.here}/issues/1#issuecomment-${drawn.id}`,
      ),
    });
    const issue = issueId(world.here, drawn.base.number + 10);

    expect(
      Result.map(
        Schema.decodeUnknownResult(PostedJson)(Schema.encodeSync(PostedJson)(comment)),
        (each) => Equal.equals(each, comment),
      ),
      "a posted comment",
    ).toEqual(Result.succeed(true));
    expect(
      Result.map(
        Schema.decodeUnknownResult(IssueIdJson)(Schema.encodeSync(IssueIdJson)(issue)),
        (each) => Equal.equals(each, issue),
      ),
      "an issue id",
    ).toEqual(Result.succeed(true));
    expect(
      Equal.equals(
        new Issue.IssueId({ repository: issue.repository, number: issue.number }),
        issue,
      ),
      "two issue ids of the same fields are equal",
    ).toBe(true);
    expect(
      Hash.hash(new Issue.IssueId({ repository: issue.repository, number: issue.number })),
      "and hash alike",
    ).toBe(Hash.hash(issue));
  },
  RUNS,
);

/** The hidden cause an error takes, or none. */
type Hiding = { readonly cause?: Redacted.Redacted<unknown> };

/** Each error that takes a hidden cause: its Schema, how to make one, and the fields it writes besides its tag and cause. */
const HIDDEN = [
  {
    schema: Errors.HostUnavailable,
    make: (hiding: Hiding) => new Errors.HostUnavailable(hiding),
    own: {},
  },
  {
    schema: Errors.HostRefused,
    make: (hiding: Hiding) => new Errors.HostRefused({ reason: "denied", ...hiding }),
    own: { reason: "denied" },
  },
  {
    schema: Errors.HostUnreadable,
    make: (hiding: Hiding) => new Errors.HostUnreadable(hiding),
    own: {},
  },
  {
    schema: Errors.WriteMayHaveApplied,
    make: (hiding: Hiding) => new Errors.WriteMayHaveApplied(hiding),
    own: {},
  },
] as const;

// E1. Plant: `cause: Schema.optional(Schema.Defect())` (the mark in JSON, red).
it.prop(
  "E1 the hidden cause: each of HostUnavailable, HostRefused, HostUnreadable and WriteMayHaveApplied takes a hidden cause or none, JSON writes <redacted> or no key, and a raw Error as a cause does not decode",
  { drawn: commentScene },
  ({ drawn }) => {
    const mark = commentWorld(drawn).mark;

    for (const { schema, make, own } of HIDDEN) {
      const codec = Schema.toCodecJson(schema);
      const raw = new Error(`${mark} the failure under it`);
      const hidden = make({ cause: Redacted.make(raw) });
      const bare = make({});
      const tag = bare._tag;

      expect(
        Schema.encodeUnknownSync(codec)(hidden),
        `${tag}: a hidden cause is written as <redacted>`,
      ).toEqual({
        _tag: tag,
        ...own,
        cause: "<redacted>",
      });
      expect(Schema.encodeUnknownSync(codec)(bare), `${tag}: no cause, no key`).toEqual({
        _tag: tag,
        ...own,
      });
      expect(
        JSON.stringify(Schema.encodeUnknownSync(codec)(hidden)),
        `${tag}: the JSON holds no word of it`,
      ).not.toContain(mark);
      expect(String(hidden), `${tag}: and its text holds none`).not.toContain(mark);
      expect(
        hidden.cause === undefined ? undefined : Redacted.value(hidden.cause),
        `${tag}: read on purpose`,
      ).toBe(raw);
      expect(
        Result.isFailure(Schema.decodeUnknownResult(schema)({ _tag: tag, ...own, cause: raw })),
        `${tag}: a raw Error is no cause`,
      ).toBe(true);
      expect(
        // @ts-expect-error a raw Error is no hidden cause: the compiler refuses it, and so does the constructor at run time
        () => make({ cause: raw }),
        `${tag}: not even in memory: only a hidden one is`,
      ).toThrow();
    }
  },
  RUNS,
);

// E2. Plant: `reason: Schema.String` (an unknown word decodes); write the reason from the cause's text; make `reason` optional (no reason
// decodes).
it.prop(
  "E2 a refusal's reason: each of the eight reasons, with a hidden cause or none, is written to JSON as exactly its tag, its reason and <redacted> or no cause, holds no word of the cause, and reads back with the same reason; JSON with no reason, or a word not in the list, does not read",
  { drawn: commentScene },
  ({ drawn }) => {
    const mark = commentWorld(drawn).mark;
    const codec = Schema.toCodecJson(Errors.HostRefused);
    const reads = (json: unknown) => Schema.decodeUnknownResult(codec)(json);
    // (r): every reason a refusal may give, read off `HostRefused`'s own Schema.
    const reasons = Errors.HostRefused.fields.reason.literals;

    expect([...reasons].toSorted(), "(r) the eight reasons").toEqual(
      ["denied", "expired", "grant", "kind", "letter_case", "login", "missing", "moved"].toSorted(),
    );

    for (const reason of reasons) {
      const bare = new Errors.HostRefused({ reason });
      const hidden = new Errors.HostRefused({
        reason,
        cause: Redacted.make(new Error(`${mark} ${reason}`)),
      });

      for (const [label, error, json] of [
        ["no cause", bare, { _tag: "HostRefused", reason }],
        ["a hidden cause", hidden, { _tag: "HostRefused", reason, cause: "<redacted>" }],
      ] as const) {
        const written = Schema.encodeSync(codec)(error);
        const back = reads(JSON.parse(JSON.stringify(written)));

        expect(written, `${reason}, ${label}: exactly its tag, its reason and its cause`).toEqual(
          json,
        );
        expect(JSON.stringify(written), `${reason}, ${label}: no word of the cause`).not.toContain(
          mark,
        );
        expect(
          Result.isSuccess(back) ? back.success.reason : "unread",
          `${reason}, ${label}: reads back`,
        ).toBe(reason);
      }

      expect(
        Equal.equals(Schema.decodeUnknownSync(codec)({ _tag: "HostRefused", reason }), bare),
        `${reason}: equal`,
      ).toBe(true);
    }

    expect(Result.isFailure(reads({ _tag: "HostRefused" })), "no reason does not read").toBe(true);
    expect(
      Result.isFailure(reads({ _tag: "HostRefused", reason: `${drawn.word}-${mark}` })),
      "a word not in the list does not read",
    ).toBe(true);
  },
  RUNS,
);

// V12. Plant: drop the pattern from `RepositoryPath` (the sample is a SampleError); let `:` into both the rule and the pattern (an id red); a pattern
// of only `[a-z/]` (a character past ASCII red).
it.effect(
  "V12 drawn repository paths: RepositoryPath draws its own values, each decodes as written and its object is a Permissions reference (repository: and an id with no \\s, # or :), and the sample reaches a character past ASCII, three parts, an ASCII letter and a . - or _ inside a part",
  () =>
    Effect.gen(function* () {
      const paths = yield* Arbitrary.sampleEffect(Arbitrary.schema(RepositoryPath.RepositoryPath), {
        count: 500,
        seed: SEED,
      });
      const reached = { pastAscii: false, threeParts: false, asciiLetter: false, mark: false };

      for (const path of paths) {
        const label = JSON.stringify(path);
        const object = Codehost.AccessGrant.object(path);

        expect(Result.getOrUndefined(decodesPath(path)), `${label}: decodes as written`).toBe(path);
        expect(object.startsWith("repository:"), `${label}: the object's type`).toBe(true);
        expect(
          REFERENCE_ID.test(object.slice("repository:".length)),
          `${label}: a Permissions reference id`,
        ).toBe(true);

        const parts = path.split("/");

        reached.pastAscii ||= /\P{ASCII}/u.test(path);
        reached.threeParts ||= parts.length >= 3;
        reached.asciiLetter ||= /[A-Za-z]/u.test(path);
        reached.mark ||= parts.some((part) => /.[-._]./u.test(part));
      }

      expect(reached, "the sample reaches every class").toEqual({
        pastAscii: true,
        threeParts: true,
        asciiLetter: true,
        mark: true,
      });
    }),
);
