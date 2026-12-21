// Y2, the project's types: what `created`, `apply` and `sender` answer, what `apply` takes, the constructor nobody can call, the thirty-seven reasons and the keys' two unions. They are checked by the compiler
// (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the law's lines and
// takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect, Option, Result } from "effect";

import type { ChangeRefused } from "./Errors.ts";
import type * as Ids from "./Ids.ts";
import type { Kept } from "./Kept.ts";
import { type Key, Origin, State } from "./Key.ts";
import { Project } from "./Project.ts";
import type { Sender } from "./Sender.ts";
import type { Signed } from "./Signed.ts";

type Reasons =
  | "NotAChange"
  | "NotCreated"
  | "AlreadyCreated"
  | "OtherProject"
  | "UnknownKey"
  | "KeyOut"
  | "BadSignature"
  | "NotHuman"
  | "KeyKnown"
  | "NotIn"
  | "SelfRevoke"
  | "SheetNotRevoked"
  | "AgentKnown"
  | "NameTaken"
  | "UnknownInvite"
  | "InviteExpired"
  | "InviteTaken"
  | "NotAccepted"
  | "WrongKind"
  | "NoSheet"
  | "SheetCarried"
  | "OtherHuman"
  | "HumanKnown"
  | "UnknownHuman"
  | "NoDevice"
  | "DeviceCarried"
  | "SeenAhead"
  | "KeysChanged"
  | "NoSender"
  | "OtherSender"
  | "UnknownAgent"
  | "NotSummoned"
  | "AgentLeft"
  | "AccountKnown"
  | "SiteLinked"
  | "PasskeyRequired"
  | "NotAdmitted";

// Y2. Plant: make `apply` answer an Effect (the answer lines fail); make the constructor public (the `new` line compiles); add a reason of `string` (the thirty-seven
// reasons line fails); make `revokedBy` optional (the out line compiles); make `sender` answer a `Sender | undefined` (the sender line fails); let `apply` take a
// `Signed` (the `Signed` line compiles); drop `SiteLinked` or `NotAdmitted` (the thirty-seven reasons line fails).
const projectTypes = (
  signed: Signed,
  kept: Kept,
  project: Project,
  id: Ids.ProjectId,
  key: Ids.KeyId,
  human: Ids.HumanId,
) => {
  // Both answer a Result and nothing that runs: no Effect and no Promise. `apply` takes a kept change, with its time.
  expectTypeOf(Project.created(signed)).toEqualTypeOf<Result.Result<Project, ChangeRefused>>();
  expectTypeOf(project.apply(kept)).toEqualTypeOf<Result.Result<Project, ChangeRefused>>();
  expectTypeOf(project.apply(kept)).not.toExtend<Effect.Effect<unknown, unknown, unknown>>();
  expectTypeOf(project.apply(kept)).not.toExtend<PromiseLike<unknown>>();
  expectTypeOf(Project.created(signed)).not.toExtend<PromiseLike<unknown>>();
  expectTypeOf<Parameters<Project["apply"]>>().toEqualTypeOf<[kept: Kept]>();

  // @ts-expect-error a signed change with no time is no kept change
  const untimed = project.apply(signed);

  // The refusal says its reason, one of thirty-seven, and nothing else.
  expectTypeOf<ChangeRefused["reason"]>().toEqualTypeOf<Reasons>();

  // A key's sender is an Option of a Sender.
  expectTypeOf(project.sender(key)).toEqualTypeOf<Option.Option<Sender>>();

  // A key's origin and state are the unions the key schemas make, and a value of each is a key's.
  expectTypeOf<Key["origin"]>().toEqualTypeOf<Origin>();
  expectTypeOf<Key["state"]>().toEqualTypeOf<State>();

  const inState: Key = {
    id: key,
    kind: "human",
    human,
    origin: Origin.cases.created.make({}),
    state: State.cases.in.make({}),
  };

  const outState: Key = {
    id: key,
    kind: "window",
    human,
    origin: Origin.cases.granted.make({ grantedBy: key }),
    state: State.cases.out.make({ revokedBy: key, revokedKey: key }),
  };

  // @ts-expect-error a key that is out says who revoked it
  const noRevoker = State.cases.out.make({ revokedKey: key });
  // @ts-expect-error a key that is out says which key was named
  const noNamed = State.cases.out.make({ revokedBy: key });
  // @ts-expect-error a key that was granted says who granted it
  const noGranter = Origin.cases.granted.make({});
  // @ts-expect-error a project is made by `created` and `apply` only: its constructor is private
  const made = new Project(id, [], []);
  // And no constructor type takes it, whatever its parameters: a private constructor is no public one.
  expectTypeOf<typeof Project>().not.toExtend<abstract new (...args: never) => unknown>();

  return [inState, outState, noRevoker, noNamed, noGranter, made, untimed];
};

it("Y2 type: Project.created and apply answer a Result with no Effect or Promise, apply takes a Kept and a Signed does not compile there, sender answers an Option of a Sender, the constructor is private, a refusal's reason is one of thirty-seven, and a key's origin and state are unions that name who", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(projectTypes).toBeFunction();
});
