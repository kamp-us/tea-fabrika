---
summary: How information hiding, OCaml, Elm and Rust separate public module names from implementation details, and what that means for a fabsh pack.
---

# What a pack can hide from its callers

[Ticket 3793](https://github.com/kamp-us/tea-fabrika/issues/3793) asks what a pack should offer its callers. This note
looks at how programming languages draw that boundary. The [public programs study](./fabrika-public-programs-sources.md)
covers callable operations and effects. The [ticket brief trial](./fabrika-ticket-brief-callers.md) checks the cost of
exposing a helper. Sources below were read on December 20, 2026.

## What the project has already chosen

The [pack](../../fabrika/packages/libfabrika/src/packs/GLOSSARY.md) is the dependency a project chooses.
The [pack decision](../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md) gives a pack its
program names, one group of settings and, for a remote pack, a pin and lock. A folder on its own loads nothing.
The [project tree](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706) shows a room
for each listed pack. A room holds names. Starting a program makes a process. These are different jobs.

[Each pack has one main file in `.fab`](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7896464726).
The open question is which names the file makes available to outside callers, and how it does so. A language can
put a public list in that file without making each group of related programs a new kind of object in the tree.

## What the sources establish

- **Information hiding.** The 1972 paper compares splitting a system by processing steps with splitting it around
  design choices that might change. In the second design, callers of circular shifts need neither the storage layout
  nor the choice of whether to compute shifts on demand. The paper later finds even the promised order of shifts
  too restrictive. A module can hide both data representation and processing order.
  [On the Criteria To Be Used in Decomposing Systems into Modules, pp. 1055 and 1056](https://john.cs.olemiss.edu/~hcc/csci658/notes/localcopy/Parnas_Criteria_Decomposing.pdf).
- **OCaml.** A signature lists the values and types a module makes available. A structure can implement more than
  its signature promises. The manual's priority queue exposes operations for creating, inserting and extracting.
  Its auxiliary removal function and the representation of queues are hidden by the signature. Calling the omitted
  function through that signature fails. The same structure may have different views through different signatures.
  [OCaml manual, section 2.2](https://ocaml.org/manual/4.10/moduleexamples.html#s%3Asignatures).
- **Elm.** Each module declares exposed values in its header. The official blog example exposes estimated reading
  time while keeping word counting inside the module. Elm also ties a module name to a file path, such as
  `Post` to `src/Post.elm`. Even with this physical layout rule, the compiler limits which values may be imported.
  The package has a separate list, `exposed-modules` in `elm.json`. The compiler marks the compiled
  interfaces of listed modules public, keeps the other compiled modules private, and gathers only public interfaces
  for foreign imports. A helper can be shared by files inside a package without becoming an import for its users.
  [Elm modules guide](https://guide.elm-lang.org/webapps/modules),
  [package outline decoder](https://github.com/elm/compiler/blob/0.19.1/builder/src/Elm/Outline.hs#L277-L287),
  [compiler, gatherInterfaces and gatherForeignInterfaces](https://github.com/elm/compiler/blob/0.19.1/builder/src/Elm/Details.hs#L462-L506).
  In the [Elm trial](./fabsh-pack-elm-trial.md), a caller can use `Array.get`, but only the package can
  import its internal `Elm.JsArray`. A private function in the caller's own project gives a different error.
- **Rust.** A public `use` declaration can give an item a public name even when its original path runs through a
  private module. The official example exposes `restaurant::hosting` from the private `front_of_house` module.
  This lets authors organize their implementation and callers use a simpler public path. The default library
  root is [src/lib.rs](https://doc.rust-lang.org/cargo/guide/project-layout.html). Package metadata lives in
  [Cargo.toml](https://doc.rust-lang.org/cargo/reference/manifest.html).
  [Rust Reference, use visibility](https://doc.rust-lang.org/stable/reference/items/use-declarations.html#use-visibility),
  [Rust book, re-exporting names](https://doc.rust-lang.org/book/ch07-04-bringing-paths-into-scope-with-the-use-keyword.html#re-exporting-names-with-pub-use).
- **Haskell.** A module may export something it defines or imports. This gives an explicit export list
  a checkable meaning. Each public name must refer to a real definition visible in the module.
  [Haskell 2010 Report, section 5.2](https://www.haskell.org/onlinereport/haskell2010/haskellch5.html).

The common idea is to choose which names and contracts others may rely on. Elm shows that file paths may still
matter inside a pack. Rust shows how callers can have public names that follow a different layout. OCaml shows
that an operation has a type as well as a name. The 1972 paper suggests a way to test each piece of the contract.
Which changes inside a module would force its callers to change?

## Tracker through this lens

The [Tracker protocol](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) already names
ordinary programs for reading and changing tickets. The project keeps its history on the Ledger and a separate
`tracker.fab` sync flow carries changes to its chosen provider. There is no dependency on a running Tracker for
a ticket read. The following sketch uses the approved [fabsh reader](../guidelines/programs/fabsh.md#reading-a-ticket).

```text
from /packs/fabrika use read_ticket

args --ticket
outputs found   { brief }
        missing { why }

read_ticket --ticket $ticket as lookup

@lookup: found   -> found!
@lookup: missing -> missing!
```

Here are three different names a caller might see.

| Name                            | What it means                                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `/packs/fabrika`, `read_ticket` | The pack and one callable program name. Its declared arguments and answers form the caller's contract.     |
| `ticket_brief`                  | A possible private calculation on supplied history, used in implementing the reader.                       |
| `@lookup`                       | This flow's running instance of the reader. Two flows may each use this name and start distinct instances. |

The public list could include `read_ticket` and omit `ticket_brief`. A native reader could share the latter as
code. With a private module system, even a script could use the helper internally. The existing
[reader trial](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/read_ticket.fab)
uses two separate steps. It does not implement private pack imports. A separately callable calculation would
need its own public contract if a future caller wants to reproduce a brief from supplied facts.

Run the sketch twice. Ticket 7 has revision 4 and two criteria. The first reader returns those facts while
the GitHub provider is down. During recovery, a person reopens the second criterion, producing revision 5,
and the sync flow retries an outstanding change. A second flow with a new `@lookup` reads revision 5. The first
brief remains a report of revision 4. Repeating the private calculation on the saved revision 4 history can
reproduce it, but cannot establish whether the criterion is still open. A change to the helper's internal layout need not
make either reader caller change its import.

This also separates module access from process lifetime. Listing the pack or bringing a public name into
scope does not start its program. The step starts `@lookup`. The project can separately start its sync flow
with `summon tracker ... as tracker`, which has its own lifetime. A public program still needs the same
sender and runtime checks when it acts. The pack name and the local process label convey no permission.
[Fabsh, bringing names in and choosing a ticket provider](../guidelines/programs/fabsh.md#bringing-names-in).

## Two changes inside the reader

1. Move or rename the code that computes a brief. Keep the public reader's behavior. The
   [Node trial](./fabsh-pack-exports-trial.md) keeps the same calls working through a rename. The
   [script version rule](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521)
   still counts changed versions of nested programs. After a restart an accepted job keeps the code it started
   with. Unchanged caller text alone cannot show that the code behind it stayed the same.
2. Make reading history depend on the running sync process. The [fabsh trial](./fabsh-private-dependencies.md)
   kept the same reader arguments and answers. The same caller failed when the process was absent. A private
   name can be omitted from imports while the caller still needs to know what the program will require.

The [main file trial](./fabsh-pack-main.md) compares two ways to choose the public names once. Derive each public program's
arguments, inputs, events, answers and declared needs from the checked definitions. A second list written by
hand could miss the new dependency. The check depends on the definitions and connections available to the
checker. Writing the same facts in a different file format would prove nothing extra by itself.

## Limits

Import checks cannot prove who may read a project ticket or whether a provider write succeeded. None of
these trials implements a pack loader. The spelling, internal imports, exact first public names and which
independent calculations to support remain open on the ticket.
