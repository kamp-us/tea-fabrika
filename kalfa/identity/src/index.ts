/**
 * The root entry point of `@kalfa/identity`: a project's keys, humans, invites, agents and links to accounts on other sites, each change signed over exact
 * bytes, the pure value that applies them, sign-in and the sender it finds, the Membership service that keeps the changes, each with the time it was kept,
 * in a membership log, the Accounts port that authorizes our app on another site and answers the account, and `link`, the flow that links a human's
 * account on a site through `Accounts`, `Membership` and the `Device` port.
 *
 * **Details**
 *
 * `Project.created`, `project.apply`, `SignIn.check` and `Sheet.signer` are plain calls that answer a `Result`; `apply` takes a `Kept` change, so the time
 * an invite is accepted at comes with it. `Signed.make`, `Signed.accept` and `SignIn.prove` are Effects whose error and needs are the signers'. `Sheet.make`
 * is the one call that draws random bytes: a human's recovery sheet, its words and its key.
 * `Membership` reads and submits through a `MembershipLog`; `@kalfa/identity/memory` gives one kept in the process, and `@kalfa/identity/test` the laws
 * every log passes. `Accounts` is a port an adapter per site fills; `/memory` gives a memory site, and `/test` the laws every adapter passes.
 */

export {
  /**
   * The port that authorizes our app on one site and answers the account: an adapter per site fills it, through `Accounts.make`.
   *
   * @category services
   */
  Accounts,
  /**
   * What an authorize gives: the code and address the person is shown, then the account. No value holds a token.
   *
   * @category models
   */
  Authorizing,
  /**
   * An account on another site: the site and the site's own number for it.
   *
   * @category models
   */
  OutsideAccount,
} from "./Accounts.ts";

/**
 * The changes to a project, and the one text each has.
 *
 * @category models
 */
export * as Change from "./Change.ts";

export {
  /**
   * The port a flow signs through: the id of the device's key of kind `human`, and signing with it. Identity declares it and never provides it.
   *
   * @category services
   */
  Device,
} from "./Device.ts";

export {
  /**
   * The site could not answer an authorize: unreachable, or rate limited. A retry may help.
   *
   * @category failures
   */
  AccountsUnavailable,
  /**
   * The site said no to our app itself: device flow is off there (`switchedOff`), it does not know our client id (`unknownApp`), or it answered in a way
   * this kalfa does not read (`unexpected`). Only whoever runs the app can fix it.
   *
   * @category refusals
   */
  AppRefused,
  /**
   * A change a project does not take, and why.
   *
   * @category refusals
   */
  ChangeRefused,
  /**
   * The device could not sign: it holds no key of kind `human` (`missing`), or its key store did not sign (`failed`).
   *
   * @category failures
   */
  DeviceUnavailable,
  /**
   * The membership log could not answer: one of the Ledger's own three failures, which is also the cause.
   *
   * @category failures
   */
  IdentityUnavailable,
  /**
   * An authorize that gave no account: the person said no, or the code ran out. Final: run it again.
   *
   * @category refusals
   */
  NotAuthorized,
  /**
   * A sign-in refused: one answer for every reason, so it never tells who is in.
   *
   * @category refusals
   */
  SignInRefused,
  /**
   * The assertion did not prove the human approved this message.
   *
   * @category refusals
   */
  PresenceRefused,
  /**
   * A key that proved itself at sign-in and that the project never had. The gateway keeps its connection waiting.
   *
   * @category refusals
   */
  UnknownKey,
  /**
   * Typed words that are no sheet: not 12 words, a word off the list, or a checksum that fails. No word is in it.
   *
   * @category refusals
   */
  WordsRefused,
} from "./Errors.ts";

export {
  /**
   * A site's own number for an account: a whole number from 1 to 2^53 - 1, never a login name.
   *
   * @category models
   */
  AccountId,
  /**
   * An agent's id: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the shape of a Ledger entry's id. It is never used again.
   *
   * @category models
   */
  AgentId,
  /**
   * An agent's name: 1 to 64 letters, digits, `-` and `_`, unique among its human's agents that are still here.
   *
   * @category models
   */
  AgentName,
  /**
   * A human's id: 1 to 64 letters, digits, `-` and `_`.
   *
   * @category models
   */
  HumanId,
  /**
   * A key's id: `ed25519:` and its public key in base64url, 43 characters, no padding.
   *
   * @category models
   */
  KeyId,
  /**
   * The ES256 public point of a registered passkey.
   *
   * @category models
   */
  PasskeyId,
  /**
   * A project's id: 1 to 64 letters, digits, `-` and `_`.
   *
   * @category models
   */
  ProjectId,
  /**
   * A change's place in the membership log, counting up from 1 with no gaps.
   *
   * @category models
   */
  Revision,
  /**
   * A site's short name, such as `github`: a lowercase letter, then up to 31 lowercase letters, digits and `-`.
   *
   * @category models
   */
  Site,
} from "./Ids.ts";

export {
  /**
   * What a key acts as.
   *
   * @category models
   */
  Kind,
} from "./Key.ts";

export type {
  /**
   * An agent of a project, keyed or summoned: its id, its name, the human it acts for and the key it signs in with, if it has one. A summoned agent holds
   * no key, and names the key that summoned it and the key that signed its `left`.
   *
   * @category models
   */
  Agent,
  /**
   * A human of a project and every time they joined: with the project, or by an invite.
   *
   * @category models
   */
  Human,
  /**
   * An invite of a project: the invite key's public key, the human, what it brings, who made it, when, and where it stands.
   *
   * @category models
   */
  Invite,
  /**
   * A key of a project: what it acts as, whose it is, how it came in and whether it is still in.
   *
   * @category models
   */
  Key,
  /**
   * A human's link to an account on another site, and the key of kind human that signed it. It is here while that key is in.
   *
   * @category models
   */
  Link,
} from "./Key.ts";

/**
 * A signed change with the time the membership log kept it at, and the one text a log keeps it as.
 *
 * @category models
 */
export * as Kept from "./Kept.ts";

export {
  /**
   * Links the device's human to their account on the site `Accounts` names: show, then linked.
   *
   * @category flows
   */
  link,
  /**
   * What a link run gives: the code and address the person is shown, then the account and the revision it was kept at. No case has a token.
   *
   * @category models
   */
  Linking,
} from "./Linking.ts";

export {
  /**
   * The one service an app reads a project from and submits signed changes to.
   *
   * @category services
   */
  Membership,
} from "./Membership.ts";

export {
  /**
   * Where a project's accepted changes are kept, in order, one per revision.
   *
   * @category services
   */
  MembershipLog,
  /**
   * An append that named the revision it read, and the log has moved.
   *
   * @category refusals
   */
  RevisionConflict,
} from "./MembershipLog.ts";

export {
  /**
   * A project: its humans and keys, built only from signed changes.
   *
   * @category models
   */
  Project,
} from "./Project.ts";

export {
  /**
   * Who an input came from: a window, computer, command or agent sender, each with the human it acts for.
   *
   * @category models
   */
  Sender,
} from "./Sender.ts";

/**
 * The recovery sheet: its label, `make` for a new sheet's words and key, and `signer` for the signer typed words give.
 *
 * @category models
 */
export * as Sheet from "./Sheet.ts";

/**
 * Sign-in: the challenge, the proof a client makes with `prove`, and the pure `check` that finds its sender.
 *
 * @category models
 */
export * as SignIn from "./SignIn.ts";

/**
 * A change with the key that signed it, the exact text and the signature, and the two calls that make one: `make`, and `accept` for an invite.
 *
 * @category models
 */
export * as Signed from "./Signed.ts";

export type {
  /**
   * What a client hands over to sign: a key id and a function that signs bytes.
   *
   * @category models
   */
  Signer,
} from "./Signed.ts";

/**
 * Whether Identity's slot is stamped or direct, or none when it is missing or malformed.
 *
 * @category destructors
 */
export { readOrigin } from "./Sent.ts";

/**
 * Passkey proof of one kept message.
 *
 * @category models
 */
export * as Presence from "./Presence.ts";
