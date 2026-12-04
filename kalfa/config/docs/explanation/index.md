# Explanation

These pages say why the package works the way it does. Read them away from the keyboard: they hold no steps.

## About setting groups

[About setting groups](setting-groups.md) covers the package's central idea. A setting is declared once, and
everything else comes from that one declaration: the type a program reads, the check a value must pass, its variable
and flag, the editor's schema and the reference page. A program reads its settings only through its group's layer,
which checks every file whole before any value is resolved. The page also covers why a group leaves other packages'
keys alone, why a value knows where it came from, and how a process that cannot read files gets its settings.

## About plain data

[Why a setting's value is plain data](plain-data.md) explains why a value is text, numbers, booleans, and arrays and
records of those, and never a `Date`, a `Duration` or a `URL`. It covers what the type check and the runtime check each
catch, and the one case where they let an `interface` through.
