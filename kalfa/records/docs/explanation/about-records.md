# About records

Any repo with agents has the same need: a place for the docs its agents read, and a way to say what each kind of doc is
for. A decision, a runbook and a note are different kinds, and each has its own rules. This package keeps that list.

## A record, a kind and a prompt

A **record** is one Markdown file, such as one decision or one runbook. A **record kind** is a folder of them with a
name and a **prompt**, the kind's rules in plain words. The prompt is the one place that says what goes in a record of
that kind and how to write one, so an agent that is about to write a record reads the prompt and not a style guide it has
to find.

A record's **summary** is its one line in the kind's list, so an agent can pick a record without opening it. It is a
frontmatter value the kind names, or the first level-one heading of the body. A record with no summary is reported and
kept in the list, because a hidden record is one nobody finds.

## Why kinds are data

Which kinds a repo keeps is its own choice, so the list is a setting in `.kalfa/kalfa.toml`, not code. A new repo adds a
kind by writing a table, and the same `kalfa records` reads it.

Kinds join as you go down. The root's file names the kinds every folder sees, and a folder's own file adds its kinds, so a
package can keep notes that move with it. Two kinds never share a name, and none sits inside another's folder, so a record
belongs to one kind and a path says which.

## Why the checks live here too

The checks (the map's length and the runbooks' shape) read the same files the kinds name, and report through the same
Diagnostics, so one command answers both "what do we have" and "is it in shape". They are not settings: the map's 200
lines come from Claude Code's memory guide, and a runbook's headings are what an on-call person needs in a hurry.

## What it costs

A repo's kinds are read from files at each run, so a typo is found when a verb starts, at its line, and not when a record
is written. The listing only reads: it never fixes a record or makes a folder.

The package reads the repo it runs in and imports no product code. It peers on `@kalfa/cli` the way a plugin does, so a
breaking change to the host's `Subcommand` is a new minor version of the host and leaves the plugin's range.
