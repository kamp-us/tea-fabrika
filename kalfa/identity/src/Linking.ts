/**
 * Linking a human's account on another site: what a run gives, and `link`, the flow that shows the site's code, waits for the person's yes, then signs and
 * submits the `linked` change.
 *
 * **Details**
 *
 * `link` builds nothing: it reads the site from `Accounts`, the project from `Membership` and the key from `Device`, the three ports a caller provides. It
 * first asks the project whether a `linked` signed by the device's key could pass at all (`Project.checkLink`), so the person is never sent to the site only
 * to be refused after. Then it passes the site's `show` on as it is, and on `authorized` signs the `linked` with the device's key and submits it with no sender:
 * the project decides. Nothing is retried: a refusal of the site or of the project ends the run. An interrupt stops the site's wait, and nothing is signed.
 * No value it gives holds a token: the site's adapter drops it before `Accounts` answers. One `identity.link` span per run holds the site, the answer, and,
 * when linked, the account's number and the revision.
 */
import { Effect, Option, Schema, Stream } from "effect";

import { Accounts, OutsideAccount } from "./Accounts.ts";
import * as Change from "./Change.ts";
import { Device } from "./Device.ts";
import {
  type AccountsUnavailable,
  type AppRefused,
  ChangeRefused,
  type DeviceUnavailable,
  type IdentityUnavailable,
  type NotAuthorized,
} from "./Errors.ts";
import { Revision } from "./Ids.ts";
import { Membership } from "./Membership.ts";
import * as Signed from "./Signed.ts";

/**
 * What a link run gives, in order: what the person is shown (the site's code, hidden from every printed form, and the address to type it at), then the link
 * that landed: the account and the revision it was kept at. No case has a token.
 *
 * @category models
 */
export const Linking = Schema.TaggedUnion({
  show: { code: Schema.Redacted(Schema.String), address: Schema.String },
  linked: { account: OutsideAccount, revision: Revision },
});

export type Linking = typeof Linking.Type;

/** Why a run did not link: the site's refusal of the person or of our app, the project's refusal, or a port that could not answer. */
type Failure =
  | NotAuthorized
  | AccountsUnavailable
  | AppRefused
  | ChangeRefused
  | IdentityUnavailable
  | DeviceUnavailable;

/** The word a failed run's span answers: the failure's reason when it is one word, else its tag. */
const answerOf = (failure: Failure): string => {
  switch (failure._tag) {
    case "NotAuthorized":
    case "AccountsUnavailable":
    case "AppRefused":
    case "ChangeRefused":
      return failure.reason;
    case "DeviceUnavailable":
    case "IdentityUnavailable":
      return failure._tag;
  }
};

/**
 * Links the device's human to their account on the site `Accounts` names: show, then linked; or the failure that stopped it.
 *
 * @category flows
 */
export const link: Stream.Stream<Linking, Failure, Accounts | Membership | Device> = Stream.unwrap(
  Effect.gen(function* () {
    const accounts = yield* Accounts;
    const membership = yield* Membership;
    const device = yield* Device;

    yield* Effect.annotateCurrentSpan({ "kalfa.identity.site": accounts.site });

    const project = yield* Effect.flatMap(
      membership.view,
      Option.match({
        onNone: () => Effect.fail(new ChangeRefused({ reason: "NotCreated" })),
        onSome: Effect.succeed,
      }),
    );

    // Refused here, the site is never asked.
    yield* Effect.fromResult(project.checkLink(device.key, accounts.site));

    return accounts.authorize.pipe(
      Stream.mapEffect((value): Effect.Effect<Linking, Failure> =>
        value._tag === "show"
          ? Effect.succeed(value)
          : Effect.gen(function* () {
              const signed = yield* Signed.make(
                Change.Linked.make({ project: project.id, account: value.account }),
                device,
              );
              const revision = yield* membership.submit(signed);

              yield* Effect.annotateCurrentSpan({
                "kalfa.identity.answer": "linked",
                "kalfa.identity.account": value.account.id,
                "kalfa.identity.revision": revision,
              });

              return Linking.cases.linked.make({ account: value.account, revision });
            }),
      ),
    );
  }),
).pipe(
  Stream.tapError((failure) =>
    Effect.annotateCurrentSpan({ "kalfa.identity.answer": answerOf(failure) }),
  ),
  Stream.withSpan("identity.link"),
);
