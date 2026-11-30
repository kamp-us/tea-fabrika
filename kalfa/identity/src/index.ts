/**
 * The root entry point of `@kalfa/identity`: a project's keys, each change signed over exact bytes, and the pure value that applies them.
 *
 * **Details**
 *
 * `Project.created` and `project.apply` are plain calls that answer a `Result`; `Signed.make` is the one Effect, and the signer's own error and needs are its.
 */

/**
 * The changes to a project, and the one text each has.
 *
 * @category models
 */
export * as Change from "./Change.ts";

export {
  /**
   * A change a project does not take, and why.
   *
   * @category refusals
   */
  ChangeRefused,
} from "./Errors.ts";

export {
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
   * A project's id: 1 to 64 letters, digits, `-` and `_`.
   *
   * @category models
   */
  ProjectId,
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
   * A human of a project.
   *
   * @category models
   */
  Human,
  /**
   * A key of a project: what it acts as, whose it is, how it came in and whether it is still in.
   *
   * @category models
   */
  Key,
} from "./Key.ts";

export {
  /**
   * A project: its humans and keys, built only from signed changes.
   *
   * @category models
   */
  Project,
} from "./Project.ts";

/**
 * A change with the key that signed it, the exact text and the signature, and the one call that makes it.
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
