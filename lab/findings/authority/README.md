# Who decides that an input committed?

[`REPORT.md`](./REPORT.md) has the answer. To run it, from `lab/`:

```sh
npm install && (cd .. && pnpm install --frozen-lockfile)
node contenders/today/setup.mjs && node findings/authority/kalfa/setup.mjs
sh findings/authority/candidates.sh          # the three candidates, at the commits the report names
npx vitest run findings/authority            # about two minutes
node --no-warnings findings/authority/parts/show.ts sql workflow   # what a person sees, model by model
node --no-warnings findings/authority/rows.ts                      # every row today's product saves for one message
```

| Folder       | What it asks                                                                     |
| ------------ | -------------------------------------------------------------------------------- |
| `parts/`     | each durable part put back alone, for every model                                |
| `c7/`        | the undo twins, with real reopens and kills                                      |
| `copies/`    | two live copies on one folder                                                    |
| `snapshots/` | a snapshot that disagrees with its records                                       |
| `crash/`     | which places on disk a kill can separate, for every model that has more than one |
| `changed/`   | an accepted input under code that does not have it                               |
| `kalfa/`     | today's product: six commits, two marks for done, and how bad the gap is         |
| `lifted/`    | upstream's `Activity` over one record of our own                                 |
| `results/`   | raw output. `before-the-fix/` is record at `1d85a16` and component at `3919df3`  |
