# Inspect a program before starting it

Both prototype readers accept `help --program land`, `deps --program land` and
`help --process @land` with a trailing `as` name. These readers require the name.
They reject `help land`, `deps land` and `land --help` even with a name.

Run the [three checks](./inspection.test.mjs) from the repository root with Node.js 26.13.0.

```sh
node --test kalfa/program/prototype/flow-run/calls/ordinary/inspection.test.mjs
```

Two scripts import `land` from different packs. The checker catches a wrong import
and recognizes the process `@land`. Giving a field the kind `program` still leaves
both steps holding the string `land`. Even `missing` passes. The last check uses
invented data to show how a qualified path and a version keep the choices apart.

The checker has no such lookup. These checks start no programs and establish
nothing about permissions, live listeners or which declarations a caller can read.
