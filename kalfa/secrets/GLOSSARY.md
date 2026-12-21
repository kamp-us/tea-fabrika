# Secrets

Values few may read, known to everyone else only by their names: fetched by those allowed, or used to sign without ever leaving.

## Language

**Secret**:
A value that someone allowed may fetch, such as an API key. It is a secret from the moment it is made, and it never becomes a signing key. A person puts its value straight into its secret store; kalfa never takes a value in.
_Avoid_: credential, password, token, a bare key

**Signing key**:
A key pair whose private key Secrets signs with. Nobody fetches it, not even the one it belongs to. It is a signing key from the moment it is made, and it never becomes a secret. It is either given or generated, for life.
_Avoid_: secret key, a bare key

**Given signing key**:
A signing key handed to us from outside, such as a code host's app key. A person puts it into its secret store, like a secret's value, and a person replaces it there.
_Avoid_: imported key, external key

**Generated signing key**:
A signing key made by generate, inside its secret store or on the way into it. It is the only kind that kalfa rotates.
_Avoid_: created key, minted key

**Secret name**:
The public name of a secret or a signing key. It is safe to write anywhere, and it is the only way other contexts refer to one.
_Avoid_: key, id, ref, handle

**Fetch**:
Getting a secret's value by its name. The value comes back hidden from logs. A name that does not exist is an error, never an empty value. Only a secret can be fetched. Permissions decides whether a sender may, and the allowance must be for this secret and no other. Secrets records each fetch before the value comes back: the name, the store and the version, never the value. The app records who asked, as its permission decision.
_Avoid_: get, read, load, resolve

**Sign**:
Secrets uses a signing key to make a signature over some bytes, and the private key never leaves. Only a signing key can sign. A signature says which version made it. Permissions decides whether a sender may, and each signing is recorded as a fetch is. Where no ledger can be reached yet, as when a client signs to connect, the record is kept and sent once one can.
_Avoid_: encrypt, seal

**Version**:
One signing key that a secret name has held. A rotation makes a new version, and the newest one signs.
_Avoid_: generation, key id

**Public key**:
The part of a signing key that anyone may read, used to check its signatures. Every version's public key stays readable, so signatures made before a rotation still check. It is kept as a version, an algorithm and the SPKI bytes, and a version is the fingerprint of that public key.
_Avoid_: public half, verify key

**Private key's place**:
Where a signing key's private key sits while it signs: in the store (the secret store signs inside itself), in the runtime (our runtime holds it and refuses to hand it out), or in memory (it is loaded into our own process). A signing key names the loosest place it accepts.
_Avoid_: security level, tier

**Secret store**:
The adapter that holds the values, such as a password manager, a keychain or a cloud's secrets. Each secret name points to exactly one store. A store says what it can do: hold a value, sign inside itself, generate a signing key inside itself.
_Avoid_: vault, backend, provider

**Route**:
The setting that points a secret name at its secret store and its item there. A route to a store that cannot do what the name needs is refused when the process starts, never at a fetch or a signing.
_Avoid_: mapping, binding

**Private route**:
A route to a person's own secret store, set only in their own settings file.
_Avoid_: local override, fallback

**Item**:
A secret store's own label for the thing a secret name points to, such as an environment variable's name.
_Avoid_: address, path, ref

**Worker secret**:
A secret set on one Cloudflare Worker, which the Worker reads on its env by the secret's binding name. The Cloudflare store's item is that name. A person sets it with Wrangler or the dashboard, and nobody can read it back there. Cloudflare calls each env entry a binding; that is the platform's word, never a route.
_Avoid_: Cloudflare secret (reads as the account's Secrets Store), env var, Worker variable

**Worker version**:
One upload of a Cloudflare Worker, with its code and its secrets. Changing a Worker secret makes a new one, so its id is the version of every value on that Worker's env.
_Avoid_: deployment (that picks which versions serve), release, revision

**Generate**:
Making a new signing key, inside its secret store where the store can, and otherwise in our own process, which writes it to the store at once. Only the public key comes out, so no person or agent ever sees the private key. The store's own login always gates it, and code that acts for a sender also needs Permissions' yes.
_Avoid_: create, mint, issue

**Mark**:
What a secret store saves with each signing key it generates: made by kalfa, with this algorithm. Kalfa rotates only a key with a mark of the algorithm its declaration names, so a key a person put in by hand is never rotated.
_Avoid_: tag, label, flag, provenance

**Rotate**:
Replacing a secret's value, or making a new version of a signing key, under the same secret name. An old secret value stops working at once. Kalfa rotates only a generated signing key, gated as generate is; a person rotates a secret or a given signing key in its store, and Secrets records the change when it sees it.
_Avoid_: renew, refresh, roll

**Recorder**:
The slot that takes a fact each time a secret is used: the name, the store and the version of the use, never the value. An app fills it with the ledger; the memory store fills it with a list, for tests.
_Avoid_: logger, audit log, journal

**Keeping recorder**:
The recorder for the one signing that comes before any ledger connection: a command's own sign-in. It keeps that use's entry, lets the signature come back, and appends the entry once, as soon as the ledger connects. Every other use is recorded before it returns.
_Avoid_: buffer, outbox, queue, offline recorder
