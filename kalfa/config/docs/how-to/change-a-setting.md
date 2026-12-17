# How to change one setting in a configuration file

Use `SettingGroup.edit` to change a file's text in memory, or `SettingGroup.set` and `SettingGroup.remove` to change a
file on disk. Every comment, blank line and other key stays as it was. The examples use this group:

```ts
import { Setting, SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

const approver = Setting.make("delivery.approver", Schema.Literals(["people", "owner"])).pipe(
  Setting.withDefault("people"),
  Setting.withDescription("Who approves a landing."),
);

const Demo = SettingGroup.make("demo", approver);
```

## Change a file's text in memory

`edit(group, text, file)` reads no file and writes none: the text is the only input. `file` is `"repo"` or `"user"`, and
says which file the text is, so the file scope is checked and errors name the right file.

```ts
import { Effect } from "effect";

const text = ["[delivery]", 'approver = "people"   # the default', ""].join("\n");

const next = await Effect.runPromise(SettingGroup.edit(Demo, text, "repo").set(approver, "owner"));
// '[delivery]\napprover = "owner"   # the default\n'
```

- `set` replaces only the value's own text. A key the file lacks goes on a line of its own at the end of its table, or
  under a new header at the end.
- `remove` takes out one `key = value`, and its comma in an inline table. A comment after it on the same line stays.
- A set of the value the file already holds, or a remove of a key the file lacks, answers the same text.
- A record is compared key by key, so `set` writes only the keys that differ. An array is replaced whole, in the form it
  had: inline stays inline, and `[[name]]` blocks stay blocks.

## Change a file on disk

`set` and `remove` make the same edit on the real file. They need Effect's `FileSystem` and `Path`:

```ts
import { NodeServices } from "@effect/platform-node";

await Effect.runPromise(
  SettingGroup.set(Demo, approver, "owner", "repo", { repo: "/work" }).pipe(
    Effect.provide(NodeServices.layer),
  ),
);

await Effect.runPromise(
  SettingGroup.remove(Demo, approver, "user").pipe(Effect.provide(NodeServices.layer)),
);
```

- `repo` is the folder that holds `.<app>/`, the current folder when left out. The user file is found as the start finds
  it, from `$<APP>_HOME`, else `HOME`.
- The new text goes into `<file>.lock`, and one rename puts it over the file, the way git writes its config. A second
  change to the same file at the same time fails with reason `write`.
- After a crash, a stale lock blocks every change to that file until you remove the lock file by hand. The message
  names the file.
- A set makes the `.<app>/` folder when it is missing, but no folder above it.
- A link is followed to its target, so a file kept in a dotfiles folder stays a link.

## When the edit is refused

Each call fails with one `SettingsError`, and then the file or text is as it was. The message ends
`<file> was not changed.` and never holds a value. The reasons an edit adds are `edit` (the change cannot be made as one
key, or would change other data) and `write` (the file or its lock could not be written). The
[errors reference](../reference/errors.md) lists them all.

A file that already holds a bad value for the setting you edit can still be fixed: the check leaves that one old value
out.
