# About the context

Every write goes through a writer that the program's context holds, and a recorder wraps that writer. That only holds
if the program cannot swap the writer out. It cannot through anything this package exports. It can through Effect
itself, and this page says how far that reaches.

## The context is the program's own

Effect keeps a context's services in a live `Map`. A program that runs on a context can write to that map, and from
then on the key it wrote gives what it wrote, on that context and on every fiber forked from it. That holds for every
key of this package, and the package cannot stop it: each `provide` copies the services into a new map of Effect's
own, so no context a layer hands out is the one a program holds, and a frozen `Map` still takes `set`.

So the context is a trusted line: only trusted code may run on it, as with any code in the process.

## What a write to the map cannot do

- **Reach a host.** Every service a memory host builds, its reads, its writers and its grants, is bound to its host
  when the layer is built. A service used after the write still reads and writes the real host, and a forged
  `MemoryHost` value opens only the forger's own.
- **Reach past its context.** The code outside the `provide`, and another build of the same layer, see none of it.
- **Change a service you already hold.** Take what you need with `yield*` before you run code you do not trust.

One case reaches further, and it is Effect's: a program run by `Effect.runPromise` with nothing provided holds
Effect's one shared empty context, so a write there is seen by every later run in the process.

## What the package does hold

Within the context, the package closes every door it owns. A `Read` and an `Ask` hold their parts in `#` fields, so no
object made by hand passes for one. A write, its class and its prototype are frozen when made, so a record says what the
host got whatever a program does to the write after. `Write` and every writer a host gives are frozen too, so no
program re-points a constructor or a writer for the code after it. The memory host's service value holds nothing a
program can call.

The memory host's law F8 pins both halves: what a write to the map can do, and what it cannot. If an Effect release
closes the map, F8 fails at its first check, and this page needs a new look.
