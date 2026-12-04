# Turbo cache

Turborepo's remote cache: where turbo keeps a task's outputs so another machine can replay them. The words are turbo's own.

## Language

**Artifact**:
The bytes turbo uploads for one task, with the four `x-artifact-*` headers it sends beside them.
_Avoid_: blob, entry, object (R2's word for where one is kept)

**Team**:
The name an artifact is kept under: turbo's `teamId` when it sends one, else its `slug`.
_Avoid_: owner, namespace

**Hash**:
turbo's name for one task's inputs, and so for its artifact.
_Avoid_: key, id

**Token hash**:
The SHA-256 of the bearer token, as hex. It is all the Worker holds of the token, and it opens nothing alone.
_Avoid_: token secret, password
