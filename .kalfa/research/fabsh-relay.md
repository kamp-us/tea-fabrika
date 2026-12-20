---
summary: What Relay’s compiler and runtime teach Kalfa about checking a whole .fab script while keeping each program’s inputs and answers small.
---

# What can Kalfa borrow from GraphQL and Relay?

**Let the checker see everything a call needs. Give each step only what it declared.** A new requirement two calls down
can invalidate the project’s wiring without adding a field to the parent’s answer. That is the useful part of Relay
for [Kalfa’s program declarations](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877344156).

I read the September 2025 GraphQL specification, Relay’s compiler, runtime and generated examples at
[`d69a248f6`](https://github.com/facebook/relay/tree/d69a248f63726fef137068b963a7b4951148491b) and the
[decisions on dependencies](https://github.com/kamp-us/tea-fabrika/issues/3764) on 2026-12-20. The following sections distinguish source readings from the local experiment.

## Try the compiler on a Ledger read

[Run the two examples](../../kalfa/program/prototype/flow-run/calls/ordinary/composed-reads/README.md) with the pinned Relay compiler and runtime, GraphQL, and the repository's packages.
Adding `decision` to only the child changed the outgoing request and the child's TypeScript type. The parent's result
type stayed identical. A schema without that field failed before the read ran. The demo used a real in-memory Ledger
and sample events. After a new commit, the [view](../../kalfa/program/prototype/flow-run/calls/ordinary/composed-reads/relay-ledger/view.ts) ignored a late
approval for the old commit. That application rule is separate from the selection Relay compiles.

## Follow one variable through three files

GraphQL lets a caller [select fields](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%202%20--%20Language.md#L384-L410) and include a reusable
[fragment](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%202%20--%20Language.md#L579-L593). Every operation reaching a fragment, even indirectly, must
[declare its variables](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%205%20--%20Validation.md#L1806-L1817) and [use compatible types](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%205%20--%20Validation.md#L2034-L2062).
The service [checks actual values before execution](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%206%20--%20Execution.md#L75-L97).
Relay puts each fragment [beside its consumer](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/website/docs/guided-tour/rendering/fragments.mdx#L259-L273).

Read the three files Relay generated for one query. Names are shortened here.

1. [ParentQuery](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/__tests__/__generated__/RelayReaderTestCreatesFragmentPointersWithFragmentOwnerWhenOwnerIsProvidedParentQuery.graphql.js#L21-L134) takes `$size`. Its public result for `me` carries a reference to
   `UserProfile`. Its instructions for storing the response include `id`, `name` and `profilePicture(size: $size) { uri }`.
2. [UserProfile](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/__tests__/__generated__/RelayReaderTestCreatesFragmentPointersWithFragmentOwnerWhenOwnerIsProvidedUserProfile.graphql.js#L19-L64) declares **no arguments**. It reads `id` and `name` and passes a
   reference to `UserProfilePicture`.
3. [UserProfilePicture](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/__tests__/__generated__/RelayReaderTestCreatesFragmentPointersWithFragmentOwnerWhenOwnerIsProvidedUserProfilePicture.graphql.js#L19-L73) reads `size` as a `RootArgument`. The runtime
   [records the object ID, fragment arguments and owning request](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/RelayReader.js#L1814-L1824) and
   [recovers the owner’s variables](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/RelayModernSelector.js#L84-L121). The middle component never forwards `size`.

This is data masking. The parent can arrange a read without depending on the child’s fields.
[`useFragment`](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/website/docs/api-reference/hooks/use-fragment.mdx#L51-L65) takes an opaque reference (`$key`), returns the selected
data (`$data`) and follows updates. The reference answers “which object and under which request?” It supplies
neither authorization nor evidence of when the host last confirmed the answer.

## Where the two languages meet

The [compiler](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/compiler/crates/relay-compiler/src/build_project/generate_artifacts.rs#L403-L449) produces host-language types alongside a
[`ConcreteRequest`](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/util/RelayConcreteNode.js#L21-L33). At runtime
[`createOperationDescriptor`](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/RelayModernOperationDescriptor.js#L42-L76) binds one invocation’s variables.

- `params: RequestParameters` carries [text or a persisted ID](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/util/RelayConcreteNode.js#L138-L168) for the
  [network](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/RelayModernEnvironment.js#L417-L428).
- `operation: NormalizationOperation` guides [writing the response into records](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/RelayResponseNormalizer.js#L90-L109).
- `fragment: ReaderFragment` tells [the store reader](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/RelayModernStore.js#L475-L491) what this caller sees.

The bridge also runs the other way. A [generated resolver example](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/__tests__/__generated__/RelayReferenceMarkerTestResolverWithFragmentDependencyQuery.graphql.js#L18-L124)
exposes a nullable number named `counter`. It checks the imported function’s signature in Flow, points the reader
at that function and sends the server only a fragment selecting `me { id }`. Yet the
[function](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/store/__tests__/resolvers/LiveCounterResolver.js#L17-L50) gets the count from an imported global store.
A signature check can miss a dependency. Kalfa’s [delivery check](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877344156) still matters.

## Two runs of land on one Mac mini

The fabsh design [checks argument uses without reading live processes](https://github.com/kamp-us/tea-fabrika/blob/61e199ba2dc278adf4281695b56be7ebdccf5179/.kalfa/guidelines/programs/fabsh.md#L277-L287).
Keep [the operation a native handler uses](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877344156) visible to that checker across
[nested steps](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7874518754). The caller can ask for a [ticket brief](https://github.com/kamp-us/tea-fabrika/blob/61e199ba2dc278adf4281695b56be7ebdccf5179/.kalfa/guidelines/programs/fabsh.md#L300-L325),
a [build result](https://github.com/kamp-us/tea-fabrika/blob/61e199ba2dc278adf4281695b56be7ebdccf5179/kalfa/ci/README.md#L19-L33) or [reviews](https://github.com/kamp-us/tea-fabrika/blob/61e199ba2dc278adf4281695b56be7ebdccf5179/kalfa/codehost/src/Read.ts#L198-L213).
[Effect layers supply backends](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7879512109). The project supplies a running listener.
The closest match to a fragment reference is [the service bound to a saved pull request](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877488477).
Its type says which operations a handler may ask for. Each invocation supplies the subject.

**A check worth trying.** Keep the parent script and the child’s answers unchanged. Add a review watch inside the
child. A listener that only reports pushes should now fail the launch check, with the path to that child.
Repeat with a native child. This costs two cases in the [existing comparison](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7874518754).
Confidence is high in the expected result because the same rule covers both languages.

- **Bind values per call.** [PR 41 allows `5min` and PR 42 allows `30sec`](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877814910).
  Relay supports [explicit fragment arguments](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/website/docs/api-reference/graphql/graphql-directives.mdx#L36-L64). Its
  [provided variables](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/website/docs/api-reference/graphql/graphql-directives.mdx#L66-L80) assume stable values. The default network
  [holds a cache](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/network/RelayNetwork.js#L34-L57) [keyed by the provider function](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/packages/relay-runtime/util/withProvidedVariables.js#L26-L61).
  Copying that cache for a shared settings provider could give the second run the first run’s duration.
- **Check the live listener separately.** [Introspection](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%204%20--%20Introspection.md#L423-L459) can describe arguments,
  defaults and results. Compare each duration with the listener’s [active limit](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877870559).
  A `60sec` minimum rules out the second run at launch.
- **Count each successful check.** After both reads succeed, 30 seconds of silence makes PR 42 due.
  A [confirmed unchanged answer counts](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877843683). A
  [Relay store subscriber](https://github.com/facebook/relay/blob/d69a248f63726fef137068b963a7b4951148491b/website/docs/principles-and-architecture/runtime-architecture.mdx#L89-L103) can stay silent when the result is unchanged.
  Watching changes alone loses the evidence Kalfa needs.

## What this cannot tell us

GraphQL [merges compatible fields](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%205%20--%20Validation.md#L550-L569) with the same
[response name within a selection set](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%206%20--%20Execution.md#L396-L412). [Aliases](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%202%20--%20Language.md#L522-L540) can separate two
calls with different arguments. Neither rule decides when two runs can share a host read.
[Subscriptions leave acknowledgments and retries open](https://github.com/graphql/graphql-spec/blob/89d93ebbe05db06787646d76a696ead8de117b2b/spec/Section%206%20--%20Execution.md#L258-L266).
Relay’s example cannot settle Kalfa’s permissions, durable delivery, or whether generating code adds value beyond
deriving both views from the existing declarations.
