// SJ1 and SJ2 of #3827: a listener's subject read once through the host, its answer as JSON. SJ1 runs on the memory host, SJ2 on the local
// host's stand-ins (memory repositories for Git, `node:sqlite` in memory for the store), so neither starts a process or writes a file.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";

import { between, failureWord, hostErrors, SEED, withMost } from "./CodeHost.test-support.ts";
import type { ReadError } from "./Errors.ts";
import * as HostCommit from "./HostCommit.ts";
import { ChangeRequest, ChangeRequests, Check, CodeHost, Read, Review, Subject } from "./index.ts";
import { changeScene, changeWorld } from "./local/Change.test-support.ts";
import { hostAndWorld, localSettings, pointBranch } from "./local/LocalHost.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { holdReviewCheckSeed } from "./MemoryReviewCheck.test-support.ts";
import { check, reviewCheckScene } from "./ReviewCheck.test-support.ts";
import { Write } from "./Write.ts";

const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 120_000 };
const sameJson = Schema.toEquivalence(Schema.Json);

/** Each kind's answer as the law decodes it back: the answer schema of the read the subject names. */
const answers = {
  changeRequest: Schema.toCodecJson(Schema.Option(ChangeRequest.ChangeRequest)),
  reviews: Schema.toCodecJson(Review.ReviewList),
  checks: Schema.toCodecJson(Check.CheckSet),
} as const;

const get = <A>(read: Read.Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));

/** What the host answers to the read a subject names, asked directly. */
const direct = (subject: Subject.Subject): Effect.Effect<unknown, ReadError, CodeHost.CodeHost> =>
  Subject.Subject.match(subject, {
    changeRequest: ({ repository, number }) =>
      get(Read.Read.changeRequest(new ChangeRequest.ChangeRequestId({ repository, number }))),
    reviews: ({ repository, number }) =>
      get(Read.Read.reviews(new ChangeRequest.ChangeRequestId({ repository, number }))),
    checks: ({ repository, commit }) => get(Read.Read.checks(repository, commit)),
  });

/**
 * Reads a subject through `Subject.read` and the same read directly: both fail with one failure, or `Subject.read`'s JSON decodes to the direct
 * answer. It gives the JSON, or none on a failure.
 */
const agree = (subject: Subject.Subject, label: string) =>
  Effect.gen(function* () {
    const seen = yield* Effect.result(Subject.read(subject));
    const want = yield* Effect.result(direct(subject));
    if (Result.isFailure(want)) {
      expect(Result.isFailure(seen), `${label}: Subject.read fails as the read does`).toBe(true);
      if (Result.isFailure(seen))
        expect(failureWord(seen.failure), `${label}: the same failure`).toBe(
          failureWord(want.failure),
        );
      return Option.none<Schema.Json>();
    }
    expect(Result.isSuccess(seen), `${label}: Subject.read answers as the read does`).toBe(true);
    if (Result.isFailure(seen)) return Option.none<Schema.Json>();
    expect(
      Schema.decodeUnknownOption(answers[subject._tag])(seen.success),
      `${label}: the JSON decodes to the read's answer`,
    ).toEqual(Option.some(want.success));
    return Option.some(seen.success);
  });

/** After a change of the host: the new JSON differs from the old, and a second read with no change gives equivalent JSON. */
const changed = (subject: Subject.Subject, before: Option.Option<Schema.Json>, label: string) =>
  Effect.gen(function* () {
    const after = yield* agree(subject, label);
    if (Option.isSome(before) && Option.isSome(after))
      expect(sameJson(before.value, after.value), `${label}: the JSON changed`).toBe(false);
    const again = yield* agree(subject, `${label}, read again`);
    if (Option.isSome(after) && Option.isSome(again))
      expect(sameJson(after.value, again.value), `${label}: an equal answer, equivalent JSON`).toBe(
        true,
      );
    return after;
  });

const crSubject = (id: ChangeRequest.ChangeRequestId): Subject.Subject => ({
  _tag: "changeRequest",
  repository: id.repository,
  number: id.number,
});

const update = (step: Parameters<typeof MemoryHost.update>[0]) =>
  Effect.orDie(MemoryHost.update(step));

const STATES = ["Pending", "Passed", "Failed", "None"] as const;
const KINDS = ["changeRequest", "reviews", "checks"] as const;

const memoryCase = Arbitrary.all({
  scene: reviewCheckScene,
  /** The drawn limit (1 to 5, below the three change requests one repository holds) or one far above every list. */
  tight: Arbitrary.schema(Schema.Boolean),
  name: Arbitrary.schema(Schema.Literals(["build", "lint", "test"])),
  states: Arbitrary.all([
    Arbitrary.schema(Schema.Literals(STATES)),
    Arbitrary.schema(Schema.Literals(STATES)),
  ]),
  failing: Arbitrary.all([
    Arbitrary.schema(Schema.Literals(KINDS)),
    Arbitrary.schema(Schema.Literals([0, 1, 2])),
  ]),
});

// SJ1. Plant: read a `changeRequest` subject through `Read.changeRequests` and pick it by number.
it.effect.prop(
  "SJ1 on the memory host, Subject.read of each subject kind decodes back to what CodeHost.get of its read gives, a read's failure is its failure too, a change of the host changes the JSON, and an unchanged answer read again gives equivalent JSON",
  { drawn: memoryCase },
  ({ drawn }) => {
    const { scene, name, states } = drawn;
    const cr = crSubject(scene.id);
    const reviews: Subject.Subject = {
      _tag: "reviews",
      repository: scene.id.repository,
      number: scene.id.number,
    };
    const checks: Subject.Subject = {
      _tag: "checks",
      repository: scene.repository,
      commit: scene.head,
    };
    const subjects: ReadonlyArray<readonly [string, Subject.Subject]> = [
      ["a held change request", cr],
      ["an unheld change request", crSubject(scene.unheldId)],
      ["a change request of the other repository", crSubject(scene.across)],
      ["reviews of a held change request", reviews],
      ["reviews of an unheld change request", { ...reviews, number: scene.unheldId.number }],
      ["checks of a held commit", checks],
      [
        "checks of the fork's commit",
        { _tag: "checks", repository: scene.other, commit: scene.fork },
      ],
    ];
    const held = scene.seed.changeRequests.find(
      (each) => each.id.repository === scene.id.repository && each.id.number === scene.id.number,
    );
    return Effect.gen(function* () {
      if (held === undefined) return yield* Effect.die("the scene holds no change request at id");
      for (const [label, subject] of subjects) yield* agree(subject, label);

      // A change request changes: its title.
      const crBefore = yield* agree(cr, "the change request before");
      const retitled = Schema.decodeUnknownSync(ChangeRequest.ChangeRequest)({
        ...Schema.encodeSync(ChangeRequest.ChangeRequest)(held),
        title: `${held.title} again`,
      });
      yield* update((host) => MemoryHost.change(host, retitled));
      yield* changed(cr, crBefore, "the retitled change request");

      // A review is added, then one more.
      let reviewsNow = yield* agree(reviews, "the reviews before");
      for (const review of [scene.request, scene.approval]) {
        yield* update((host) => MemoryHost.addReview(host, scene.id, review));
        reviewsNow = yield* changed(reviews, reviewsNow, `the reviews after ${review._tag}`);
      }

      // A check is set, then set again in another state.
      let checksNow = yield* agree(checks, "the checks before");
      const [first, second] = states;
      for (const state of first === second ? [first] : [first, second]) {
        yield* update((host) =>
          MemoryHost.setCheck(host, scene.repository, scene.head, check(name, state)),
        );
        checksNow = yield* changed(checks, checksNow, `the checks after ${name} ${state}`);
      }

      // Each failure of the host, on the drawn kind of read.
      const [kind, which] = drawn.failing;
      const error = hostErrors[which];
      if (error === undefined) return yield* Effect.die("no such host error");
      yield* update((host) => Result.succeed(MemoryHost.fail(host, kind, error)));
      for (const [label, subject] of subjects) yield* agree(subject, `${label}, ${kind} failing`);
      const failed = subjects.filter(([, subject]) => subject._tag === kind);
      for (const [label, subject] of failed) {
        const seen = yield* Effect.result(Subject.read(subject));
        expect(
          Result.isFailure(seen) ? failureWord(seen.failure) : "answered",
          `${label}: the host's failure`,
        ).toBe(failureWord(error));
      }
    }).pipe(
      Effect.provide(
        MemoryHost.layer(
          holdReviewCheckSeed(scene.seed),
          withMost(drawn.tight ? scene.most : 1000),
        ),
      ),
    );
  },
  run,
);

// SJ1. Plant: nest the change request's id under `id`, as the plan's sketch had it: the pack's plain subject no longer decodes.
it("SJ1 format: a subject is the listener's plain subject, and a key it does not know is refused", () => {
  const plain = [
    { _tag: "changeRequest", repository: "kamp-us/tea-fabrika", number: 41 },
    { _tag: "reviews", repository: "kamp-us/tea-fabrika", number: 42 },
    {
      _tag: "checks",
      repository: "kamp-us/tea-fabrika",
      commit: "0123456789abcdef0123456789abcdef01234567",
    },
  ];
  const strict = { onExcessProperty: "error" } as const;
  for (const each of plain) {
    const subject = Schema.decodeUnknownSync(Subject.Subject, strict)(each);
    expect(Schema.encodeSync(Subject.Subject)(subject)).toEqual(each);
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(Subject.Subject, strict)({ ...each, extra: true }),
      ),
    ).toBe(true);
  }
});

/** The listener's own subject, copied from `.kalfa/packs/fabrika/listener.fab.ts:13-21`: codehost cannot import the pack. */
const listenerSubject = Schema.TaggedUnion({
  changeRequest: {
    repository: Schema.NonEmptyString,
    number: Schema.Int.check(Schema.isGreaterThan(0)),
  },
  reviews: { repository: Schema.NonEmptyString, number: Schema.Int.check(Schema.isGreaterThan(0)) },
  checks: { repository: Schema.NonEmptyString, commit: Schema.NonEmptyString },
});

const letters = Arbitrary.array(Arbitrary.schema(Schema.Literals([..."abcxyz"])), {
  minLength: 1,
  maxLength: 6,
}).pipe(Arbitrary.map((each) => each.join("")));
const hex = (minLength: number, maxLength: number) =>
  Arbitrary.array(Arbitrary.schema(Schema.Literals([..."0123456789abcdef"])), {
    minLength,
    maxLength,
  }).pipe(Arbitrary.map((each) => each.join("")));

/** Repository paths the listener takes and codehost does not: one part, an empty, `.` or `..` part, a space, `#` or `:` in a part. */
const loosePath = Arbitrary.all({
  word: letters,
  shape: Arbitrary.schema(
    Schema.Literals([
      "one part",
      "empty part",
      "dot",
      "dot dot",
      "space",
      "hash",
      "colon",
      "lead",
      "trail",
    ]),
  ),
}).pipe(
  Arbitrary.map(({ word, shape }) => {
    const shapes = {
      "one part": word,
      "empty part": `${word}//${word}`,
      dot: `${word}/./${word}`,
      "dot dot": `${word}/../${word}`,
      space: `${word} ${word}/${word}`,
      hash: `${word}#/${word}`,
      colon: `${word}:/${word}`,
      lead: `/${word}`,
      trail: `${word}/`,
    };
    return shapes[shape];
  }),
);

/** Commit ids the listener takes and codehost does not: too short, too long, upper case, or not hex. */
const looseCommit = Arbitrary.all({
  short: hex(1, 39),
  long: hex(41, 45),
  upper: hex(39, 39),
  word: letters,
  shape: Arbitrary.schema(Schema.Literals(["short", "long", "upper", "word"])),
}).pipe(
  Arbitrary.map(({ short, long, upper, word, shape }) =>
    shape === "short"
      ? short
      : shape === "long"
        ? long
        : shape === "upper"
          ? `A${upper.toUpperCase()}`
          : `${word}g`.padEnd(40, "z"),
  ),
);

/** Change request numbers neither takes: zero, below zero, or not whole. */
const badNumber = Arbitrary.all({
  n: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
  shape: Arbitrary.schema(Schema.Literals(["zero", "negative", "fraction"])),
}).pipe(
  Arbitrary.map(({ n, shape }) => (shape === "zero" ? 0 : shape === "negative" ? -n : n + 0.5)),
);

// SJ1. Plant: loosen one field of `Subject` to the listener's (the repository path, the change number or the commit id to a plain string or
// number): a subject with a bad field decodes.
it.effect.prop(
  "SJ1 format: a repository path or a commit id the listener's looser subject takes, and a change number neither takes, is refused by codehost's subject",
  {
    path: loosePath,
    commit: looseCommit,
    number: badNumber,
    kind: Arbitrary.schema(Schema.Literals(KINDS)),
  },
  ({ path, commit, number, kind }) =>
    Effect.sync(() => {
      const strict = { onExcessProperty: "error" } as const;
      const good = {
        repository: "kamp-us/tea-fabrika",
        number: 41,
        commit: "0123456789abcdef0123456789abcdef01234567",
      };
      const shaped = (fields: typeof good | { [K in keyof typeof good]: unknown }) =>
        kind === "checks"
          ? { _tag: kind, repository: fields.repository, commit: fields.commit }
          : { _tag: kind, repository: fields.repository, number: fields.number };
      const decodes = (schema: Schema.Codec<unknown, unknown>, value: unknown) =>
        Result.isSuccess(Schema.decodeUnknownResult(schema, strict)(value));
      expect(decodes(Subject.Subject, shaped(good)), "a good subject decodes").toBe(true);
      const broken: ReadonlyArray<readonly [string, unknown, boolean]> = [
        ["repository path", shaped({ ...good, repository: path }), true],
        ...(kind === "checks"
          ? [["commit id", shaped({ ...good, commit }), true] as const]
          : [["change number", shaped({ ...good, number }), false] as const]),
      ];
      for (const [field, value, listenerTakes] of broken) {
        expect(decodes(listenerSubject, value), `${field}: the listener's subject`).toBe(
          listenerTakes,
        );
        expect(decodes(Subject.Subject, value), `${field}: codehost refuses it`).toBe(false);
      }
    }),
  run,
);

const commitOf = (ask: HostCommit.HostCommit) =>
  Effect.map(
    Effect.result(CodeHost.CommitWriter.use((writer) => writer.write(Write.commit(ask)))),
    Result.getOrThrow,
  );

// SJ2. Plant: keep the last answer of each subject in `Subject.read` and skip the read.
it.effect.prop(
  "SJ2 on the local host, a source branch moved with plain Git changes the change request subject's answer at the next Subject.read, and a check posted through the post check writer changes the checks answer",
  {
    drawn: changeScene,
    name: Arbitrary.schema(Schema.Literals(["build", "lint", "test"])),
    state: Arbitrary.schema(Schema.Literals(STATES)),
  },
  ({ drawn, name, state }) => {
    const world = changeWorld(drawn);
    const ask = (on: HostCommit.HostCommit["on"], n: number) =>
      new HostCommit.HostCommit({
        repository: world.repository,
        on,
        changes: world.edit(n, "new file"),
        message: `change ${n}\n`,
      });
    return Effect.gen(function* () {
      const first = yield* commitOf(
        ask(new HostCommit.NewBranch({ branch: world.source, parent: world.base }), 0),
      );
      const second = yield* commitOf(
        ask(new HostCommit.OnBranch({ branch: world.source, parent: first }), 1),
      );
      const opened = yield* ChangeRequests.open(
        world.repository,
        new ChangeRequest.OpenAsk({
          source: { repository: world.repository, name: world.source },
          target: world.target,
          title: world.title,
          description: world.description,
          draft: world.scene.draft,
        }),
      ).pipe(Effect.orDie);
      const cr = crSubject(opened.id);

      const before = yield* agree(cr, "the opened change request");
      const newest = (json: Option.Option<Schema.Json>) =>
        Option.flatMap(json, (value) =>
          Option.map(Schema.decodeUnknownSync(answers.changeRequest)(value), (each) => each.newest),
        );
      expect(newest(before), "its newest commit is the branch's").toEqual(Option.some(second));
      yield* pointBranch(world.repository, world.source, Option.some(first));
      const after = yield* changed(cr, before, "after the branch moved with plain Git");
      expect(newest(after), "its newest commit is where the branch is now").toEqual(
        Option.some(first),
      );

      const checks: Subject.Subject = {
        _tag: "checks",
        repository: world.repository,
        commit: first,
      };
      const unposted = yield* agree(checks, "the checks before the post");
      yield* Check.postCheck(world.repository, first, {
        name: Check.CheckName.make(name),
        state,
      }).pipe(Effect.orDie);
      const posted = yield* changed(checks, unposted, `after ${name} ${state} was posted`);
      expect(
        Option.map(posted, (value) => Schema.decodeUnknownSync(answers.checks)(value).checks),
      ).toEqual(Option.some([check(name, state)]));
    }).pipe(Effect.provide(hostAndWorld(world.seed, localSettings(withMost(1000)))));
  },
  run,
);

// SJ3 (V1 of ticket 3842). A listener gives an answer of at most 198,000 bytes and never cuts one, and other programs write summaries of up to
// 65,535 characters. Plant: encode the check set as the read gave it.
it.effect.prop(
  "SJ3 the summaries on a commit's checks, whoever wrote them, are in the read and never in a subject's answer, so no summary makes a watch's answer too large",
  { scene: reviewCheckScene, count: between(1, 6), size: between(1, 65_535) },
  ({ scene, count, size }) =>
    Effect.gen(function* () {
      const plain = Array.from({ length: count }, (_, n) => ({
        name: `${n} ${scene.marker}`,
        state: STATES[n % STATES.length]!,
      }));
      const summary = "\n".repeat(size);
      for (const each of plain)
        yield* update((host) =>
          MemoryHost.setCheck(
            host,
            scene.repository,
            scene.head,
            Schema.decodeUnknownSync(Check.Check)({ ...each, summary }),
          ),
        );
      const { checks } = yield* get(Read.Read.checks(scene.repository, scene.head));
      expect(checks.map((each) => each.summary === summary)).toEqual(plain.map(() => true));
      expect(
        yield* Subject.read({ _tag: "checks", repository: scene.repository, commit: scene.head }),
      ).toEqual({ checks: plain });
    }).pipe(Effect.provide(MemoryHost.layer(holdReviewCheckSeed(scene.seed), withMost(10)))),
  run,
);
