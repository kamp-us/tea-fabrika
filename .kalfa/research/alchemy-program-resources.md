---
summary: "Can Alchemy provision a Kalfa program’s storage, and what still has to be checked when a flow starts?"
---

# Can Alchemy provision storage for a Kalfa program?

**Yes. The host can declare a bucket once, bind it to its Worker and give the program a small Effect service.**
The [cache does this today](../../kalfa/turbo-cache/src/TurboCache.ts#L41-L59).
In a [type check with Kalfa’s runner](../../kalfa/program/prototype/alchemy-storage/storage.ts),
removing the service or the binding failed. **Binding another project’s bucket under the same name passed.**

For [the first run](https://github.com/kamp-us/tea-fabrika/issues/3464), first ask what needs saving.
A process already has [a journal on the Ledger](../../kalfa/program/src/cloudflare/index.ts#L7-L12).
The [hosted design](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063)
gives each process an object of the same class and shares one project Ledger. Cloudflare
[provisions a namespace for the class](https://github.com/cloudflare/cloudflare-docs/blob/90da68c5f55c03c53af18f3c0d72723dec898d6c/src/content/docs/durable-objects/reference/durable-objects-migrations.mdx#L128-L131)
and [creates objects on access](https://github.com/cloudflare/cloudflare-docs/blob/90da68c5f55c03c53af18f3c0d72723dec898d6c/src/content/docs/durable-objects/api/namespace.mdx#L19).
Starting another builder needs no cloud deployment.

**Recommendation for the Mac mini.** Keep the review watch and the drain deadline on the project Ledger.
For extra files, install a project store once. Give the two `land` runs a service limited to the reports each
caller can use. A local directory could back that service on the mini. On Cloudflare, a bucket could do it.
Changing the binding alone cannot copy existing files or verify ownership. Both checks belong in the plan.
This is a proposed split. The experiment here exercises the Alchemy side.

## A separate store for build reports

Suppose a tool needs to check whether a report file exists. This is a type experiment with the current library.
The names and the use of R2 are examples. In the [host](../../kalfa/program/prototype/alchemy-storage/storage.ts#L39-L69),
`objects` holds the Ledger and runner class bindings.

```ts
const project = Effect.gen(function* () {
  const reports = yield* Cloudflare.R2.Bucket("Reports").pipe(Alchemy.RemovalPolicy.retain());
  return yield* Cloudflare.Worker("Project", {
    main: "./worker.ts",
    env: { ...objects, REPORTS: reports },
  });
});
```

Alchemy [turns the bucket reference into a Worker binding](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/cloudflare/src/Workers/Worker.ts#L849-L871).
The [runner’s app](../../kalfa/program/prototype/alchemy-storage/storage.ts#L10-L37) wraps the bucket’s `head` call.
It gives the tool one operation, `has(key)`. A missing file returns false. A failed read gives `read_failed`.

```ts
type Env = Cloudflare.InferEnv<typeof project>;
const services = (env: Env) => reportsLayer(env.REPORTS);
RunnerObject({ programs: [check], ledger, services });
```

This follows the [runner’s own test](../../kalfa/program/src/cloudflare/Runner.integration.test.ts#L39-L59).
The app can deploy a plain class through Alchemy while
[Kalfa’s runner and Ledger use platform types](../decisions/3196-kalfa-packages-reach-cloudflare-through-the-platform.md).
The [runner builds the Layer synchronously](../../kalfa/program/src/cloudflare/RunnerObject.ts#L149-L185)
and [uses that context on each wake](../../kalfa/program/src/cloudflare/internal/runner.ts#L184-L190).
Keep the read inside the operation. A shared Layer alone cannot enforce one caller’s authority.

**Two existing examples explain where the data goes.**

- The [cache stack](../../fabrika/apps/turbo-cache/alchemy.run.ts#L9-L17) yields a
  [Worker](../../fabrika/apps/turbo-cache/src/worker.ts#L14-L22). Its
  [Layer](../../kalfa/turbo-cache/src/TurboCache.ts#L41-L59) declares the R2 bucket, obtains
  `ReadWriteBucket(Bucket)` and supplies `ReadWriteBucketBinding`. The
  [server](../../kalfa/turbo-cache/src/Server.ts#L43-L59) knows only `put`, `get` and `head`.
  Cache objects expire after 30 days. That policy would be dangerous for a journal.
- The [bot stack](../../fabrikalfa/app/alchemy.run.ts#L21-L27) uses `Alchemy.localState()` in development
  and `Cloudflare.state()` for the deployment record. The [bot’s records](../../fabrikalfa/app/src/worker.ts#L81-L127)
  live in the Ledger on its Durable Object’s own storage. Recovering Alchemy’s state alone would leave
  those records unaccounted for.

## What the installed version supports

The [workspace](../../pnpm-workspace.yaml#L25-L28) pins Alchemy and its Cloudflare package to
`2.0.0-beta.85`. The build uses [Effect 4.2.1](../../pnpm-workspace.yaml#L101-L103) and patches for the
[local runtime](../../pnpm-workspace.yaml#L173-L181) and [Worker build](../../pnpm-workspace.yaml#L201-L210).
Older [beta.77](https://registry.npmjs.org/alchemy/2.0.0-beta.77) examples use
`alchemy/AWS` and `alchemy/Cloudflare`. The [old async package](https://registry.npmjs.org/alchemy/0.94.0)
used lowercase subpaths. Both differ from these Effect providers.

- **Cloudflare.** The [`@alchemy.run/cloudflare` provider list](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/cloudflare/src/Providers.ts#L470-L598)
  includes D1 databases, KV namespaces and R2 buckets. Effect Workers can use
  [the binding Layer](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/cloudflare/src/R2/BucketBinding.ts#L10-L55)
  to register R2 during deployment and resolve it from the environment at use.
- **AWS.** [The matching `@alchemy.run/aws` package](https://registry.npmjs.org/@alchemy.run%2faws/2.0.0-beta.85) requires
  exactly this Alchemy beta. It would be an addition to the [root workspace](../../pnpm-lock.yaml).
  It ships [S3 buckets](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/aws/src/S3/Bucket.ts#L562-L565)
  and [DynamoDB tables](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/aws/src/DynamoDB/Table.ts#L521-L524).
  [One stack can merge both providers](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/examples/cloudflare-hyperdrive-aws-vpc/alchemy.run.ts#L9-L27).
  The runtime still needs a client and access. For example,
  [a Lambda binding](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/website/src/content/docs/infrastructure-as-effects/binding.mdx#L16-L76)
  grants `GetItem` for the chosen table. It says nothing about which Kalfa caller may use it.
- **Our own resource.** [The second type check](../../kalfa/program/prototype/alchemy-storage/custom.ts) declares
  `Resource<"Example.ReportStore", Props, Stored>`. `Provider.succeed` makes the installer’s operations
  into a Layer. Use [`Provider.effect`](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Provider.ts#L412-L545)
  to build one with dependencies. [`reconcile` handles creation and updates](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Provider.ts#L350-L399).
  Both it and `delete` must tolerate repeats. [`read` and `diff`](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Provider.ts#L261-L300)
  are optional. A read should distinguish absence, a failed lookup and
  [a store owned elsewhere](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/AdoptPolicy.ts#L83-L108).

## What can go wrong

**Two programs declare the same store.** In this version, [two declarations of the same type at the same path](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Resource.ts#L355-L409)
can return the first resource without comparing properties. A second program asking for longer retention could
silently get the first policy. A project could declare a shared store once and check all users against its policy.
That would require a check outside Alchemy. In [experiment 264](https://github.com/kamp-us/tea-fabrika/blob/8b997623af4d6f52f15872c474bb0fcb78b7c3d1/experiments/264-hands-as-an-alchemy-resource.md#L84-L109),
the old resource’s cleanup deleted the new one because both used the logical name. Giving each replacement its
own physical name using `instanceId` fixed that test.

**A program disappears.** [Kalfa’s reconciliation design](https://github.com/kamp-us/tea-fabrika/issues/1758#issuecomment-7068417635)
[requires explicit absence](../decisions/1805-a-managed-item-is-removed-only-by-absent.md) to remove a managed item.
Omitting it leaves it unmanaged and reported. Alchemy can [plan deletion on omission](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Plan.ts#L2226-L2274).
A previously applied [`retain()`](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/RemovalPolicy.ts#L4-L24)
keeps the resource but drops tracking. [Changing retention alone](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Apply.ts#L756-L803)
can still show a no-op in a plan. R2 [refuses a normal delete of a nonempty bucket](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/cloudflare/src/R2/Bucket.ts#L599-L620).
Also check changes **inside** a Worker. Its [class exports](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/cloudflare/src/Workers/WorkerProvider.ts#L5717-L5738)
can request [permanent deletion of a Durable Object class’s data](https://github.com/cloudflare/cloudflare-docs/blob/90da68c5f55c03c53af18f3c0d72723dec898d6c/src/content/docs/durable-objects/reference/durable-objects-migrations.mdx#L139-L178).

**The process dies.** [Experiment 264](https://github.com/kamp-us/tea-fabrika/blob/8b997623af4d6f52f15872c474bb0fcb78b7c3d1/experiments/264-hands-as-an-alchemy-resource.md#L84-L99)
got a dead pid back from an unchanged deploy. [Drift detection](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Drift.ts#L534-L544)
found it missing. [Experiment 281](https://github.com/kamp-us/tea-fabrika/blob/8b997623af4d6f52f15872c474bb0fcb78b7c3d1/experiments/281-a-program-declares-what-should-exist.md#L19-L43)
ran `Stack.make`, `Plan.make` and `Apply.apply` in local workerd. Its
[providers wrote stand-in Ledger entries](https://github.com/kamp-us/tea-fabrika/blob/8b997623af4d6f52f15872c474bb0fcb78b7c3d1/experiments/281-a-program-declares-what-should-exist.md#L381-L397).
No supervisor ran. Neither trial establishes that a running program can safely change the host.

## What this means for a flow

1. **Inspect.** [The checker reads published requirements](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7879914165)
   without starting the inspected program. [The runtime parts](../../kalfa/program/src/internal/parts.ts#L6-L18)
   erase TypeScript requirements. [Building an Alchemy stack runs its program](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.85/packages/alchemy/src/Stack.ts#L318-L365).
   Neither gives a portable list by itself. A future storage declaration could name the operation and its scope,
   leaving the project to select an adapter. No storage syntax is settled here.
2. **Deploy.** [The installed policy and one external installer](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556)
   govern ordinary cloud changes. Check the exact plan, including storage, bindings and state changes,
   obtain the owner’s passkey approval and recheck before switching. If a write’s result is unclear, follow
   the saved request and verify the host before retrying. A fresh plan needs a fresh approval if its effects change.
3. **Start and use.** A [backend choice](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7879512109)
   cannot show that `@github` serves a review watch. [Check the listener’s saved start](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7879152313).
   An accepted `30sec` requirement [blocks a switch from a `10sec` minimum to `60sec`](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7881183396)
   even before the first watch. [Restricting new starts](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7881520796)
   needs separate authority. It approves no deployment.

## What the custom resource actually did

The [local trial](../../kalfa/program/prototype/alchemy-storage/lifecycle.test.ts#L1-L56) loads the installed
Alchemy package and runs `Plan.make` and `Apply.apply`. Both the state store and the installer’s backing store
live in memory. The fake installer names each physical store by the instance id Alchemy supplies.

| Change                                                                                                                            | Result in this trial                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Create, repeat and edit](../../kalfa/program/prototype/alchemy-storage/lifecycle.test.ts#L58-L70)                                | One create, no second write, then one update on the original store.                                                                                                                                                        |
| [Declare the same key twice with different descriptions](../../kalfa/program/prototype/alchemy-storage/lifecycle.test.ts#L72-L78) | The first description won silently.                                                                                                                                                                                        |
| [Omit and then restore the declaration](../../kalfa/program/prototype/alchemy-storage/lifecycle.test.ts#L80-L94)                  | By default the installer deleted the store. With `retain()` the first store survived, Alchemy forgot it and restoring the declaration created a second store. Other providers may reject reuse or adopt an existing store. |
| [Change only the removal policy](../../kalfa/program/prototype/alchemy-storage/lifecycle.test.ts#L96-L106)                        | The plan showed `noop`. Applying it changed whether the next omission deleted the data.                                                                                                                                    |
| [Lose the store outside the installer](../../kalfa/program/prototype/alchemy-storage/lifecycle.test.ts#L108-L117)                 | Repeating an unchanged declaration showed `noop` and left the store missing.                                                                                                                                               |

For a project installer, show the saved and proposed removal policies alongside the actual target even when
the provider reports `noop`. Check all users of one logical store together before building the stack. Keep
the association with the physical store when a program disappears. Require an explicit approved removal
before deleting its data. A preflight still needs evidence that the intended store exists and is usable.

## Repeat the checks

On this research branch, from the repository root with Node 26.13.0 and pnpm 12.26.0, run

```sh
pnpm install --frozen-lockfile
pnpm exec tsc -p kalfa/program/prototype/alchemy-storage
pnpm exec vitest run kalfa/program/prototype/alchemy-storage/lifecycle.test.ts
```

With TypeScript 7.0.2 the command passed. Removing the five `@ts-expect-error` comments exposes the refusals.
The [runner cases](../../kalfa/program/prototype/alchemy-storage/storage.ts#L68-L83) cover missing services, an empty
Layer and a missing binding. The [provider cases](../../kalfa/program/prototype/alchemy-storage/custom.ts#L38-L44)
cover a missing delete operation and a missing property. Changing the bucket under `REPORTS` still compiles.

**What this cannot tell us.** The five tests ran a custom provider against a fake installer. No Cloudflare or AWS
resources, Workers or Kalfa processes ran. The checks cover no live permission, data migration, recovery or
charge. Whether any first-run program needs a
separate store, who owns it and how long to retain its data remain project decisions.
