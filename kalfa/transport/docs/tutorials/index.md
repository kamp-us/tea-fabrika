# Tutorials

A tutorial is a lesson. You follow it step by step, see a result at each step, and come out able to use the package.
It skips options and the reasons behind each step: the [how-to guides](../how-to/index.md) and the
[explanation](../explanation/index.md) hold those.

## Send your first values across a socket

[Send your first values across a socket](./first-values.md) takes you from an empty folder to a small Node program that
joins two sockets in memory. One end sends three typed values, and the other end reads them back. Then you send a value
the far end's schema does not accept, and watch it refused with a `FormatError`.

It takes about ten minutes, and needs Node 26 or newer and pnpm.

## After the tutorial

- To do one real task, such as mounting the gateway in a Durable Object, pick a [how-to guide](../how-to/index.md).
- To look up a function, an error or a close code, use the [reference](../reference/index.md).
- To see why the package works the way it does, read the [explanation](../explanation/index.md).
