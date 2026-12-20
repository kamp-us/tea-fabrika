---
summary: What existing editors teach us about correcting a private agent proposal, an explicit acceptance, and later access from a Mac editor.
---

# Editing a proposal

Read on 2026-12-20 for [editing from the laptop](https://github.com/kamp-us/tea-fabrika/issues/3780). The first run needs a private review in
which the person can edit the agent's words. Only Accept installs the checked pair. The file rules, including who can
save and how a save survives restart, are settled in [the file decision](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521).

## Editing during review

- [Zed's Project Diff](https://zed.dev/docs/git#project-diff) displays editable excerpts of real files. The person can
  edit in the review and stage individual changes or entire files. Kalfa can borrow the interaction for private drafts.
- [VS Code 1.98](https://code.visualstudio.com/updates/v1_98/) renamed Accept and Discard to Keep and Undo because
  agent edits were being saved as they arrived. Its [current agent review guide](https://code.visualstudio.com/docs/agents/run/review-code-edits)
  confirms that tests already use pending edits. This is a counterexample for Kalfa. Before acceptance, tests and other
  callers must see the current files unless they are explicitly checking the private proposal.
- The [earlier editor study](https://github.com/kamp-us/tea-fabrika/blob/0c2654564c0a947d04f62215a26085bd5bca624d/.kalfa/research/flow-editorlib.md#L232-L247)
  separates asynchronous replies from the editing line and discards results for old text. It also proposes an optional
  external editor for longer scripts. It did not test whether outside events disrupt an open menu. Test this in the review.

A first-run example from the [file decision](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521)
and [line editing decision](https://github.com/kamp-us/tea-fabrika/issues/3780#issuecomment-7883514615) follows.

1. Scout proposes creating `~/bin/land.fab` and `~/profile.fab`. The profile imports `land`. Both files are absent. Ada
   opens Edit in the private review, changes a line and presses Enter. The draft is checked as a pair. No file exists yet.
2. Later Scout proposes changing the saved limit from two fixes to four. Ada changes it to three. She uses Down to reach
   the untouched exhaustion policy on the next line and edits it too. That adds a Tab stop. Restoring its original text
   removes the stop. Restore puts back a proposed deletion. Escape cancels a correction. A new question in
   the room leaves Ada's selection and edit alone. None of these operations needs another paid agent turn.
3. An invalid correction reports a private error in the review. Accept cannot install the pair until the current draft
   passes its checks. An old green result cannot approve even identical text after the underlying file or access changes.
4. While Ada reviews that offer, a later save removes and recreates `land.fab` with the original content. The path and
   bytes look unchanged. The file id and revision differ. Both writes must fail. Show only what Ada can still read. A new choice
   must use the new file id and revision. Revocation invalidates the old offer even after
   regrant. Never expose a version the person may no longer read.
5. On accepting the refreshed offer, Ada loses the reply after the commit. **My requests** finds the original result.
   The same request cannot save twice. Another fresh command sees the accepted script. An already started job keeps
   its own original script and step versions. Another person's prompt sees only what their chosen source allows.

## Later ways to open a file

| Approach               | What it offers                                               | Extra work for Kalfa                                                                                   |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Local editor on demand | Existing text editing tools                                  | Temporary file, editor lifetime, explicit upload with current access and original file id and revision |
| Full editor in Kalfa   | Direct private diagnostics, save status and conflict choices | Multiline editing, drafts and recovery, accessible navigation                                          |
| VS Code extension      | A tree in an existing editor without a Mac mount             | VS Code-specific adapter, version checks, recovery and extension compatibility                         |
| File Provider          | Finder-visible synchronized files                            | Native extension, local copies, reconciliation and removal                                             |
| WebDAV or FSKit        | Files open through ordinary Mac paths                        | Native file semantics, permissions, caching, safe replacement and conflicts                            |

[kubectl edit](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_edit/) lets the person choose the editor,
edit a local file and submit updates when they finish. On an update error a disk copy preserves the unapplied text. Its
[API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/#patch-and-apply) explain the exact condition
for a conflict on an update, a submitted `resourceVersion` that no longer matches. PATCH needs an explicit version
condition to guarantee lost-update detection. An editor file can stay open with old contents. For Kalfa the name alone
is insufficient even when the bytes match. A local editor's Save must distinguish a local draft from the owning computer's
accepted revision. Keep temporary text private and explain what can remain after a crash. The laptop's person chooses
the editor locally. No room command should be able to launch an arbitrary laptop program.

[VS Code's FileSystemProvider](https://code.visualstudio.com/api/references/vscode-api#FileSystemProvider) offers read,
write, rename and change notifications for custom URI schemes. Its write call takes a URI, bytes, and create and overwrite
flags. These carry no explicit base revision. The adapter needs to preserve the revision a draft was based on, even when
change notifications arrive or a name is reused. [Virtual workspaces](https://code.visualstudio.com/api/extension-guides/virtual-workspaces)
also require extensions to support non-local URIs. An arbitrary Mac editor cannot use that scheme directly.

Apple's [File Provider write callback](<https://developer.apple.com/documentation/fileprovider/nsfileproviderreplicatedextension/modifyitem(_:baseversion:changedfields:contents:options:request:completionhandler:)>)
receives a base version and a URL for the locally modified contents. Completion follows upload. Apple's
[File Provider talk](https://developer.apple.com/videos/play/wwdc2021/10182/) explains that unsynced changes stay on disk,
that a conflict can change the resulting item, and that macOS distinguishes downloaded files from files without local data.
[Domain removal](https://developer.apple.com/documentation/fileprovider/nsfileprovidermanager/domainremovalmode) can preserve
all downloaded data, preserve unsynced files, or remove all domain items. A server revocation cannot recall copies already
made available to other apps. A synced Save cannot itself prove Kalfa accepted both files together.

[Finder supports WebDAV servers](https://support.apple.com/en-ie/guide/mac-help/mchlp1546/27/mac/27).
[WebDAV RFC 4918](https://www.rfc-editor.org/rfc/rfc4918.html#section-8.6) explains why locks alone fail after expiry.
The editor must also check the version using HTTP ETags (tags that identify saved representations). [FSKit](https://developer.apple.com/documentation/fskit/)
lets a macOS app extension provide a filesystem, including over a URL resource. Its [volume operations](https://developer.apple.com/documentation/fskit/fsvolume)
include creating and removing items and optional open, close, read and write operations. In either case an editor may
save by creating a temporary sibling and renaming it over the original. A later adapter must recover that sequence and
check the base before replacing content. The same owner checks apply even if a local app expects writes to succeed offline.

## Two ways to lose the change

- Run `node kalfa/fabsh/prototype/edit/merge.mjs` from the repo root. [The example](../../kalfa/fabsh/prototype/edit/merge.mjs)
  starts with [Ada’s personal approval question](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952).
  Ada changes two fixes to three. A different edit restores the standard direct route to Delivery. Git combines them
  cleanly. A review that compares only against the current file shows one number changing. It misses the fact that
  Ada last saw a question before queueing. Compare the consequences against what she reviewed as well.
- Run `node kalfa/fabsh/prototype/edit/adapter.mjs` on Node 26. [The trial](../../kalfa/fabsh/prototype/edit/adapter.mjs)
  first reads a real file through an open descriptor, replaces the file by rename and reads it again. The descriptor
  still returns the original bytes. Reopening by path recovers the new local text. A separate owner id and revision
  protect the Kalfa file when someone replaces it with identical text. A pending request and a newer offline draft
  survive separately. The trial uses sample data in a private temporary folder and a SQLite owner. It models lint,
  interruption by rollback and disconnection. It does not exercise a real editor, permissions or a power failure.

## Limits

Keep the first build inside private proposal review. It has the fewest extra moving parts and lets a person correct the
agent for free while keeping a single checked acceptance. High confidence in the direction, based on these APIs and the file decision.
The costs of full editing, a local editor bridge, or a Finder mount depend on actual save and recovery behavior.
No external editor or Mac mount was run for this study. It does not settle offline draft storage outside Kalfa, how to map atomic
rename to Kalfa revisions, or whether particular editors and extensions preserve access restrictions in their caches.
