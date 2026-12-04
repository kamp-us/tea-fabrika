# Tutorials

A tutorial is a lesson: you follow it step by step, and at the end you have something working and know your way
around. There is one so far.

## Read your first setting

[Read your first setting](first-setting.md) takes you from an empty folder to a small Node program that reads one
setting, `service.port`. You run it four times. First it prints the default. Then you write a configuration file and it
prints the file's value and line. Then you set an environment variable and that wins. Last you write a wrong value and
watch the start stop with a message that names the file, the line and the setting.

It takes about ten minutes, and needs Node 22.19 or newer.

## After the tutorial

- To do one real task, such as reading one table in a Worker or handing settings to `@kalfa/github`, pick a
  [how-to guide](../how-to/index.md).
- To look up an export, a file name or an error reason, use the [reference](../reference/index.md).
- To see why the package works the way it does, read the [explanation](../explanation/index.md).
