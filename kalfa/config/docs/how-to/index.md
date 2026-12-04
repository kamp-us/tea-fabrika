# How-to guides

Each guide does one real task, for someone who already knows the basics. If you have not used the package yet, start
with the [tutorial](../tutorials/first-setting.md).

## Declaring and reading

- [How to declare an app's settings](declare-settings.md): a default, a description, which files may set it, a setting
  only a file may set, a live setting, a length of time, and command-line flags.
- [How to read one TOML table and fail naming the key](read-one-table.md): start a group from a configuration text you
  already hold, as a Worker does, and read the refusal as data.
- [How to give `@kalfa/github` its settings](hand-settings-to-github.md): join GitHub's settings into your app's group
  and hand the values to `GitHubLive.layer`.

## Changing files

- [How to change one setting in a configuration file](change-a-setting.md): edit a file's text in memory, or a file on
  disk, keeping every comment.
- [How to commit the editor's schema and the settings reference](schema-and-reference.md): give editors a JSON Schema
  and people a Markdown page, and check both in a test.

## Processes and commands

- [How to give settings to a process that cannot read files](settings-for-a-worker.md): stream snapshots from the
  process that reads the files to one that cannot.
- [How to mount the config command](mount-the-config-command.md): give your app `config get`, `set`, `remove`, `list`,
  `schema` and `reference`.
