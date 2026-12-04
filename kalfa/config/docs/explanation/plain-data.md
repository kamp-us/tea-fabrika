# Why a setting's value is plain data

A setting's value is text, numbers, booleans, and arrays and records of those, branded or not. A `Date`, a `Duration`, a
`URL` or a `Map` is never a value. This was decided in
[ADR 0089](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0089-a-settings-value-is-plain-data.md).

## Why

A value travels. It is written to a TOML file, read from an environment variable, printed by `config get` as JSON,
compared to the last value to see whether it changed, and carried to a Worker inside a snapshot. Plain data does each of
these the same way every time. A `Date` or a `URL` does not: each has its own idea of equality, its own way to print, and
its own way to come back from JSON.

So the package holds the plain form, and a program decodes it where it reads it. A length of time is held as
`Setting.DurationText`, text such as `"10 seconds"`, and read with `Schema.DurationFromString`. An address is held as
text and read with `Schema.URLFromString`. The check still happens at the start: `DurationText` refuses `"ten"` and
`"0 seconds"`, so a bad value stops the start with its file and line, not later when the program reads it.

## The two checks

**The type check.** `Setting.make` checks the schema's decoded type. A schema that decodes to a `Date`, a `Duration`, a
`Map` or a class does not compile, and the compiler's message names the part that is not plain.

The type check looks at a type's structure, not at whether it was written with `type` or `interface`. An `interface`
with no index signature is refused, since the type alone cannot tell it from a class. But an `interface` that declares
an index signature, such as `readonly [key: string]: number`, passes. That is not a reason to use one: ADR 0089 says to
write a value's type as a `type` alias. Whether its rule should cover more interfaces is open in
[#2364](https://github.com/kamp-us/tea-fabrika/issues/2364).

**The runtime check.** Separately, the group looks at the actual values, prototypes included. It refuses a default that
is a `Date`, a `Duration`, a `URL` or a `Map` instance, even one that slipped past the types. Every start gives readers
fresh, deep-frozen copies of arrays and records, so no reader can change a value another reader sees.

## What this costs

A program decodes a length of time or an address itself, one line where it reads it. In return, every value prints,
compares and travels the same way, and the editor's schema can check it exactly.
