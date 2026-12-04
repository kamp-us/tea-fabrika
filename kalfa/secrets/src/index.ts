/**
 * The root entry point of `@kalfa/secrets`: secrets held by name, declared in code, routed to a store and fetched hidden, and signing keys
 * that sign without leaving their store.
 *
 * **Details**
 *
 * Values are hidden from the moment a store hands them out. The memory store is `@kalfa/secrets/memory`, and the laws every store
 * passes are `@kalfa/secrets/test`.
 */
/**
 * The public key of each version a signing key has held, and the slot that keeps them.
 *
 * @category recording
 */
export * as PublicKeys from "./PublicKeys.ts";

/**
 * What a use leaves behind: the facts, and the slot that takes them.
 *
 * @category recording
 */
export * as Recorder from "./Recorder.ts";

/**
 * Declares a secret, which is fetched by yielding it.
 *
 * @category declarations
 */
export * as Secret from "./Secret.ts";

/**
 * The algorithms a signing key may use.
 *
 * @category signing
 */
export * as Signature from "./Signature.ts";

/**
 * What reads a held key into one that signs and cannot be exported, and checks a signature.
 *
 * @category signing
 */
export * as Signer from "./Signer.ts";

/**
 * Declares a signing key, which signs by calling `sign`.
 *
 * @category declarations
 */
export * as SigningKey from "./SigningKey.ts";

/**
 * The service a declared secret asks for its value, and the Layer that starts it.
 *
 * @category services
 */
export * as Secrets from "./Secrets.ts";

/**
 * The settings of the package: which store and item each secret name points to.
 *
 * @category settings
 */
export * as SecretsSettings from "./Settings.ts";

/**
 * The ports of a secret store and what it answers.
 *
 * @category stores
 */
export * as Store from "./Store.ts";

export * from "./Errors.ts";

export * from "./Name.ts";
