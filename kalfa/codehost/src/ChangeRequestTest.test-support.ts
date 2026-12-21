import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Redacted, Result } from "effect";

import { changeScene, type ChangeWorld, changeWorld } from "./ChangeRequest.test-support.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { changeId, plain, SEED, shown, traced, withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { type HeldComment, onChangeRequest, plainComment } from "./Comment.test-support.ts";
import * as Errors from "./Errors.ts";
import type { Trouble } from "./HostCommit.test-support.ts";
import { ChangeRequests } from "./index.ts";
import * as Read from "./Read.ts";
import type * as Settings from "./Settings.ts";

export interface ChangeRequestSeed {
  readonly branches: ChangeWorld["branches"];
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly issues: ReadonlyArray<ChangeWorld["issue"]>;
  readonly author: ChangeWorld["author"]["account"];
}

export interface ChangeRequestSubject<R> {
  readonly host: (
    seed: ChangeRequestSeed,
    settings: Settings.Values,
  ) => Layer.Layer<
    CodeHost.CodeHost | CodeHost.OpenWriter | CodeHost.CloseWriter | CodeHost.CloseNoteWriter | R
  >;
  readonly branch: (
    repository: ChangeWorld["repository"],
    name: ChangeWorld["branches"][number]["name"],
  ) => Effect.Effect<Option.Option<ChangeWorld["newest"]>, never, R>;
  readonly comments: Effect.Effect<ReadonlyArray<HeldComment>, never, R>;
  readonly trouble: (
    name: "open" | "close",
    trouble: Option.Option<Trouble>,
  ) => Effect.Effect<void, never, R>;
}

export const CHANGE_REQUEST_LAWS = [
  "CR1",
  "CR2",
  "CR3-repeat",
  "CR5",
  "CR7-adapter",
  "L13",
] as const;

export const readChange = (id: ChangeRequest.ChangeRequestId) =>
  CodeHost.CodeHost.use((host) => host.get(Read.Read.changeRequest(id)));

const readList = (repository: ChangeWorld["repository"]) =>
  CodeHost.CodeHost.use((host) =>
    host.get(Read.Read.changeRequests(repository, new ChangeRequest.Filter({}))),
  );

const outcome = <E extends { readonly _tag: string }, A>(result: Result.Result<A, E>) =>
  Result.isFailure(result) ? result.failure._tag : "success";

const fields = (value: ChangeRequest.ChangeRequest) => {
  const { _tag, ...rest } = plain(value);

  return rest;
};

export const changeRequestSuite = <R>(
  name: string,
  subject: ChangeRequestSubject<R>,
  options: { readonly runs: number; readonly timeout: number },
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const layer = (
    world: ChangeWorld,
    changeRequests: ChangeRequestSeed["changeRequests"] = [],
    branches = world.branches,
  ) =>
    subject.host(
      { branches, changeRequests, issues: [world.issue], author: world.author.account },
      withMost(1000),
    );

  describe(`${name}: change request write laws`, () => {
    it.effect.prop(
      "CR1 open holds the exact live request and preserves branches and older requests",
      { drawn: changeScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = changeWorld(drawn);
          const [local, fork] = world.asks;
          const branchHeads = Effect.forEach(world.branches, ({ repository, name }) =>
            subject.branch(repository, name),
          );
          const cases = [
            {
              ask: local,
              held: [world.open, world.closed, world.merged, ...world.near, world.remote],
              newest: world.newest,
            },
            {
              ask: fork,
              held: [world.draft, world.closed, world.remote],
              newest: world.forkCommit,
            },
          ];
          for (const { ask, held, newest } of cases) {
            yield* Effect.gen(function* () {
              const before = yield* branchHeads;
              const opened = yield* ChangeRequests.open(world.repository, ask);
              expect(opened._tag).toBe(ask.draft ? "Draft" : "Open");
              expect(opened).toMatchObject({
                id: { repository: world.repository },
                source: { repository: Option.some(ask.source.repository), name: ask.source.name },
                target: ask.target,
                newest,
                title: ask.title,
                description: ask.description,
                author: world.author,
              });
              expect(yield* readChange(opened.id)).toEqual(Option.some(opened));
              expect(yield* Effect.forEach(held, (each) => readChange(each.id))).toEqual(
                held.map(Option.some),
              );
              expect(yield* branchHeads).toEqual(before);
            }).pipe(Effect.provide(layer(world, held)));
          }
          const failures = [
            { ask: local, held: [world.draft], branches: world.branches, tag: "AlreadyOpen" },
            {
              ask: new ChangeRequests.OpenAsk({ ...local, target: world.open.target }),
              held: [world.open],
              branches: world.branches,
              tag: "AlreadyOpen",
            },
            {
              ask: local,
              held: [],
              branches: world.branches.filter(
                (each) => each.name !== local.source.name || each.repository !== world.repository,
              ),
              tag: "NoSuchBranch",
            },
            {
              ask: fork,
              held: [],
              branches: world.branches.filter(
                (each) => each.name !== fork.target || each.repository !== world.repository,
              ),
              tag: "NoSuchBranch",
            },
          ];
          for (const { ask, held, branches, tag } of failures) {
            yield* Effect.gen(function* () {
              const before = yield* readList(world.repository);
              const heads = yield* branchHeads;
              expect(
                outcome(yield* Effect.result(ChangeRequests.open(world.repository, ask))),
              ).toBe(tag);
              expect(yield* readList(world.repository)).toEqual(before);
              expect(yield* branchHeads).toEqual(heads);
            }).pipe(Effect.provide(layer(world, held, branches)));
          }
          yield* done("CR1");
        }),
      run,
    );

    it.effect.prop(
      "CR2 close preserves fields, posts the exact note only on that request, and refuses ended or absent requests",
      { drawn: changeScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = changeWorld(drawn);
          const held = [
            world.draft,
            world.open,
            world.closed,
            world.merged,
            world.remote,
            world.remoteMissing,
          ];
          for (const change of [world.draft, world.open, world.closed]) {
            for (const note of [undefined, world.note]) {
              yield* Effect.gen(function* () {
                for (const count of [1, 2]) {
                  const closed = yield* ChangeRequests.close(change.id, note);
                  expect(closed._tag).toBe("Closed");
                  expect(fields(closed)).toEqual(fields(change));
                  expect(yield* readChange(change.id)).toEqual(Option.some(closed));
                  const comments = yield* subject.comments;
                  expect(comments).toHaveLength(note === undefined ? 0 : count);
                  for (const each of comments) {
                    expect(each.on).toEqual(
                      onChangeRequest(change.id.repository, change.id.number),
                    );
                    expect(each.text).toBe(note);
                  }
                  expect(yield* readChange(world.remote.id)).toEqual(Option.some(world.remote));
                }
              }).pipe(Effect.provide(layer(world, held)));
            }
          }
          yield* Effect.gen(function* () {
            for (const [id, tag] of [
              [world.merged.id, "ChangeRequestEnded"],
              [world.missing, "NoSuchChangeRequest"],
            ] as const) {
              const result = yield* Effect.result(ChangeRequests.close(id, world.note));
              expect(outcome(result)).toBe(tag);
              expect(Result.getFailure(result)).toMatchObject({ value: { id } });
            }
            expect(yield* subject.comments).toEqual([]);
            expect(yield* Effect.forEach(held, (each) => readChange(each.id))).toEqual(
              held.map(Option.some),
            );
          }).pipe(Effect.provide(layer(world, held)));
          yield* done("CR2");
        }),
      run,
    );

    it.effect.prop(
      "CR3-repeat open or find returns the live request before calling the writer again",
      { drawn: changeScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = changeWorld(drawn);
          for (const ask of world.asks) {
            yield* Effect.gen(function* () {
              const opened = yield* ChangeRequests.openOrFind(world.repository, ask);
              yield* subject.trouble(
                "open",
                Option.some(new Errors.HostRefused({ reason: "denied" })),
              );
              const changed = new ChangeRequests.OpenAsk({
                ...ask,
                target: world.open.target,
                title: "",
                description: "changed",
                draft: !ask.draft,
              });
              expect(yield* ChangeRequests.openOrFind(world.repository, changed)).toEqual(opened);
              expect(yield* readList(world.repository)).toEqual([opened]);
            }).pipe(Effect.provide(layer(world)));
          }
          yield* done("CR3-repeat");
        }),
      run,
    );

    it.effect.prop(
      "CR5 read back uncertain writes and preserve state on refusal",
      { drawn: changeScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = changeWorld(drawn);
          const [ask] = world.asks;
          const troubles: ReadonlyArray<readonly [Trouble, string, boolean]> = [
            [{ _tag: "Unclear", applies: false }, "WriteMayHaveApplied", false],
            [{ _tag: "Unclear", applies: true }, "WriteMayHaveApplied", true],
            [new Errors.HostUnavailable({}), "HostUnavailable", false],
            [new Errors.HostRefused({ reason: "denied" }), "HostRefused", false],
          ];
          for (const [trouble, tag, applied] of troubles) {
            yield* Effect.gen(function* () {
              yield* subject.trouble("open", Option.some(trouble));
              expect(
                outcome(yield* Effect.result(ChangeRequests.open(world.repository, ask))),
              ).toBe(tag);
              const after = yield* readList(world.repository);
              expect(after).toHaveLength(applied ? 2 : 1);
              expect(after[0]).toEqual(world.closed);
              if (applied) {
                expect(after[1]).toMatchObject({
                  _tag: "Draft",
                  title: ask.title,
                  newest: world.newest,
                });
              }
              yield* subject.trouble("open", Option.none());
              const opened = yield* ChangeRequests.openOrFind(world.repository, ask);
              if (applied) expect(opened).toEqual(after[1]);
            }).pipe(Effect.provide(layer(world, [world.closed])));
            for (const change of [world.draft, world.closed]) {
              yield* Effect.gen(function* () {
                const before = yield* readChange(change.id);
                const beforeComments = (yield* subject.comments).map(plainComment);
                expect(before).toEqual(Option.some(change));
                const expected = applied
                  ? Option.some(plain(new ChangeRequest.Closed({ ...change, _tag: "Closed" })))
                  : Option.map(before, plain);
                yield* subject.trouble("close", Option.some(trouble));
                expect(
                  outcome(yield* Effect.result(ChangeRequests.close(change.id, world.note))),
                ).toBe(tag);
                expect(Option.map(yield* readChange(change.id), plain)).toEqual(expected);
                const comments = (yield* subject.comments).map(plainComment);
                if (applied) {
                  expect(comments).toHaveLength(beforeComments.length + 1);
                  expect(comments.slice(0, beforeComments.length)).toEqual(beforeComments);
                  expect(comments.slice(beforeComments.length)).toMatchObject([
                    {
                      text: world.note,
                      on: `OnChangeRequest ${change.id.repository}#${change.id.number}`,
                    },
                  ]);
                } else {
                  expect(comments).toEqual(beforeComments);
                }
              }).pipe(Effect.provide(layer(world, [change])));
            }
          }
          for (const applies of [true, false]) {
            yield* Effect.gen(function* () {
              for (const kind of ["open", "close"] as const)
                yield* subject.trouble(kind, Option.some({ _tag: "Unclear", applies }));
              expect(
                outcome(yield* Effect.result(ChangeRequests.open(world.repository, ask))),
              ).toBe("AlreadyOpen");
              expect(
                outcome(yield* Effect.result(ChangeRequests.close(world.merged.id, world.note))),
              ).toBe("ChangeRequestEnded");
              expect(yield* readList(world.repository)).toEqual([world.merged, world.draft]);
              expect(yield* subject.comments).toEqual([]);
            }).pipe(Effect.provide(layer(world, [world.draft, world.merged])));
          }
          yield* done("CR5");
        }),
      run,
    );

    it.effect.prop(
      "CR7-adapter both writers are frozen and trace only public metadata",
      { drawn: changeScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = changeWorld(drawn);
          const [ask, fork] = world.asks;
          yield* Effect.gen(function* () {
            for (const writer of [yield* CodeHost.OpenWriter, yield* CodeHost.CloseWriter]) {
              expect(Object.isFrozen(writer)).toBe(true);
              expect(Reflect.ownKeys(writer)).toEqual(["write"]);
              expect(Reflect.set(writer, "write", undefined)).toBe(false);
            }
            const { answer: opened, spans: opening } = yield* traced(
              ChangeRequests.openOrFind(world.repository, ask),
            );
            const { spans: found } = yield* traced(
              ChangeRequests.openOrFind(world.repository, ask),
            );
            const { spans: closing } = yield* traced(ChangeRequests.close(opened.id, world.note));
            const failure = Option.some(
              new Errors.HostRefused({ reason: "denied", cause: Redacted.make(world.marker) }),
            );
            yield* subject.trouble("close", failure);
            const { spans: closeRefused } = yield* traced(
              Effect.result(ChangeRequests.close(opened.id, world.note)),
            );
            yield* subject.trouble("open", failure);
            const { spans: helperRefused } = yield* traced(
              Effect.result(ChangeRequests.openOrFind(world.repository, ask)),
            );
            yield* subject.trouble("open", Option.none());
            const { answer: forkOpened, spans: direct } = yield* traced(
              ChangeRequests.open(world.repository, fork),
            );
            const { spans: refused } = yield* traced(
              Effect.result(
                ChangeRequests.open(
                  world.repository,
                  new ChangeRequests.OpenAsk({ ...ask, target: world.open.target }),
                ),
              ),
            );
            const repo = { "kalfa.codehost.repository": world.repository };
            const id = { "vcs.change.id": String(opened.id.number) };
            const branches = {
              "vcs.ref.head.name": ask.source.name,
              "vcs.ref.base.name": ask.target,
            };
            const wip = { ...repo, ...branches, ...id, "vcs.change.state": "wip" };
            const check = (
              spans: typeof opening,
              name: string,
              attributes: Readonly<Record<string, string>>,
            ) => {
              const matching = spans.filter((span) => span.name === name);
              expect(matching).toHaveLength(1);
              expect(Object.fromEntries(matching[0]?.attributes ?? [])).toEqual(attributes);
              expect(matching[0]?.events).toEqual([]);
            };
            check(opening, "codehost.open", wip);
            check(opening, "codehost.openOrFind", wip);
            check(found, "codehost.openOrFind", wip);
            expect(found.find((span) => span.name === "codehost.open")).toBeUndefined();
            check(closing, "codehost.close", { ...repo, ...id, "vcs.change.state": "closed" });
            check(refused, "codehost.open", {
              ...repo,
              ...branches,
              "vcs.ref.base.name": world.open.target,
            });
            check(direct, "codehost.open", {
              ...repo,
              ...branches,
              "vcs.change.id": String(forkOpened.id.number),
              "vcs.change.state": "open",
            });
            check(closeRefused, "codehost.close", { ...repo, ...id });
            check(helperRefused, "codehost.openOrFind", { ...repo, ...branches });
            for (const span of [
              ...opening,
              ...found,
              ...closing,
              ...direct,
              ...refused,
              ...closeRefused,
              ...helperRefused,
            ]) {
              const visible = shown(span).join(" ");
              expect(visible).not.toContain(world.marker);
              expect(visible).not.toContain(encodeURIComponent(world.marker));
            }
          }).pipe(
            Effect.provide(
              layer(
                world,
                [],
                world.branches.filter((each) => each.name !== world.open.target),
              ),
            ),
          );
          yield* done("CR7-adapter");
        }),
      run,
    );

    // L13. Plant: send the note through the combined close, so a Draft or Open request reads Closed after its note; post it twice; post it on
    // an absent request.
    it.effect.prop(
      "L13 a close note posts exactly its note, once, on that request whatever its state, and changes no request; a request held nowhere is NoSuchChangeRequest and posts nothing; the writer is frozen and its one span keeps the repository, the number and the posted comment, never the note",
      { drawn: changeScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = changeWorld(drawn);
          const held = [
            world.draft,
            world.open,
            world.closed,
            world.merged,
            world.remote,
            world.remoteMissing,
          ];
          const targets = [world.draft, world.open, world.closed, world.merged];
          // Held nowhere: `world.missing`'s number is an issue here and a change request in the other repository.
          const absent = changeId(world.repository, world.missing.number + 1);
          yield* Effect.gen(function* () {
            const writer = yield* CodeHost.CloseNoteWriter;
            expect(Object.isFrozen(writer)).toBe(true);
            expect(Reflect.ownKeys(writer)).toEqual(["write"]);
            expect(Reflect.set(writer, "write", undefined)).toBe(false);
            const before = yield* Effect.forEach(held, (each) => readChange(each.id));
            expect(before).toEqual(held.map(Option.some));

            for (const [index, change] of targets.entries()) {
              const { answer, spans } = yield* traced(
                ChangeRequests.noteClose(change.id, world.note),
              );
              const comments = yield* subject.comments;
              expect(comments, `${change._tag}: one comment more`).toHaveLength(index + 1);
              const last = comments[index];
              expect(last?.id).toBe(answer.id);
              expect(last?.on).toEqual(onChangeRequest(change.id.repository, change.id.number));
              expect(last?.text).toBe(world.note);
              expect(
                yield* Effect.forEach(held, (each) => readChange(each.id)),
                `${change._tag}: no request changes`,
              ).toEqual(before);
              const named = spans.filter((span) => span.name.startsWith("codehost."));
              expect(named.map((span) => span.name)).toEqual(["codehost.closeNote"]);
              expect(Object.fromEntries(named[0]?.attributes ?? [])).toEqual({
                "kalfa.codehost.repository": change.id.repository,
                "vcs.change.id": String(change.id.number),
                "kalfa.codehost.comment.id": answer.id,
                "kalfa.codehost.comment.link": answer.link,
              });
              for (const span of spans) {
                const visible = shown(span).join(" ");
                expect(visible).not.toContain(world.marker);
                expect(visible).not.toContain(encodeURIComponent(world.marker));
              }
            }

            const posted = yield* subject.comments;
            const result = yield* Effect.result(ChangeRequests.noteClose(absent, world.note));
            expect(outcome(result)).toBe("NoSuchChangeRequest");
            expect(Result.getFailure(result)).toMatchObject({ value: { id: absent } });
            expect(yield* subject.comments).toEqual(posted);
            expect(yield* Effect.forEach(held, (each) => readChange(each.id))).toEqual(before);
          }).pipe(Effect.provide(layer(world, held)));
          yield* done("L13");
        }),
      run,
    );
  });
};
