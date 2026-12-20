# Practice on the project computer

Throwaway evidence for [a newcomer’s first day](https://github.com/kamp-us/tea-fabrika/issues/3779). [Prior art](../../../../.kalfa/research/onboarding-by-doing.md) and [the first trial’s failure](https://github.com/kamp-us/tea-fabrika/issues/3779#issuecomment-7884811930).

Open [onboarding.html](./onboarding.html) from disk. Choose **Try a practice change**, then **Edit the title**. Type `login` and press Enter. Try `# @t7 release`, reopen, then press Tab and Enter. The post leaves the question open. The direct answer releases the sample. **Next job** uses an unfamiliar question. **Ask for help** shows which words another person sees. Reload resets the trial.

The page reads the [project lesson](./project/.kalfa/etc/onboarding.fab) next to [start.fab](./project/.kalfa/etc/start.fab), the [second project](./second/.kalfa/etc/onboarding.fab) and the [built-in alternative](./standard/bin/kalfatutor.fab) from inline copies. Start files and lesson files have different jobs. The two sample programs in `/bin/samples` let the trial work with zero project packs. All example names are provisional.

[The reader](./reader.mjs), [cursor](./draft.mjs) and [completion](./complete.mjs) build on the [parser](https://github.com/kamp-us/tea-fabrika/tree/9227e84e7/kalfa/fabsh/prototype/parser) and [settings](https://github.com/kamp-us/tea-fabrika/tree/17663decab6910715cf75e8baf23bfa37aef8f20/kalfa/fabsh/prototype/settings) trials. Tab, space, Tab now finds the argument on a direct answer. The [runner](./flow.mjs) understands just these sample programs and routes. It has no live operations.

## Rerun from the repository root

Use Node 26 with a frozen workspace install, Python 3, Git and tar. The last command needs the [archived checker commit](https://github.com/kamp-us/tea-fabrika/tree/8a6cd7c877adb1577a788a178e5874c2f0140ff5/kalfa/program/prototype/flow-run).

```sh
node kalfa/permissions/prototype/onboarding/room.mjs
node kalfa/program/prototype/onboarding/host.mjs
node kalfa/program/prototype/onboarding/restart.mjs
python3 kalfa/fabsh/prototype/onboarding/routes.py
```

- [Room access](../../../permissions/prototype/onboarding/room.mjs) uses Kalfa’s in-memory Permissions model. Following the welcome room lets a later reader in. Own access does not. Check room access, the person’s grant and the originating room’s grant together. Ada can push from the project and cannot push from practice. The host combines three checks on one snapshot and supplies the real origin.
- [Persistence trials](../../../program/prototype/onboarding/README.md) separate protected contents from shared facts and try a lost release reply.
- [The flow comparison](./routes.py) prints the archived reader’s failure on quoted titles. In a temporary copy it replaces only step word splitting with the shared reader. All three files then pass. The checker catches a missing answer and an automatic retry loop. It accepts skipping verification. Given a commit-shaped sample event, it accepts a route to the real Delivery declaration when available and refuses the identical file without it. A well-typed file alone cannot guarantee isolation.

## Limits

The page simulates project hosting, people, guide turns, charges, restart and the next job. The separate probes run specific library functions. They do not exercise a complete kernel, real service, live delivery, paid guide or actual newcomer. No production isolation claim follows from this trial.
