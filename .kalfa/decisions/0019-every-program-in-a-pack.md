# Every program is in a pack, and settings belong to the pack

There are no loose programs, except the programs in `/bin`, which the system installs and which are in no pack (0129): even a repo's own program lives in a pack and is named `<pack>/<program>`. A pack declares one settings schema that all its programs read; a program has no settings of its own and sees only its own pack's values. The price is that a one-file program needs a `pack.toml`.

Decision 0114 brings back the whole pack design in today's words: a pack is a dependency a project lists, pins and locks,
and a pack's settings are one Configuration setting group under the Fabrika app.
