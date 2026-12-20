# Try a shared fabsh job

Download either HTML file with **Download raw file** on GitHub and open it in a browser.
Each page works on its own. You need no server, account or install. Reload to start over.

- [Ask Scout](./shared-flow-controls.html). Change the number of review fixes. Compare **Changes** with
  **Full file**, then download the `.fab` file without starting the job. Try **Leave the merge to me** and
  **Prototype this**. In **Lost reply**, retry the same decision and check that the job and cost stay the same.
- [Export history](./history-export.html). Choose **Export history** and compare plain text with JSON Lines.
  Turn on **Include my private replies** and switch from Ada to Noor. The preview closes. Open a new export
  and check whose replies appear. Delete a post during another preview and try again.

The people and jobs are fictional. Downloads are real. A saved file stays on your computer.
The [decision on shared controls](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952)
covers the first build. The [research notes](../../../.kalfa/research/shared-flow-controls.md) explain what the trials found.

## Keep a copy

From a clone of this repository, save just the demos, examples, checks and notes without switching branches.

```sh
git fetch --no-tags origin research/shared-flow-controls
git archive -o shared-flow-controls.zip FETCH_HEAD kalfa/fabsh/prototype .kalfa/research/shared-flow-controls.md
```

## Repeat the checks

For the [four workflows and their profile](./flows/README.md), run the checker in that folder's guide.
It uses an earlier version of the program fixtures. The research notes use three more.
If your clone lacks those commits, fetch them from this repository first.

```sh
git fetch --no-tags origin \
  8a6cd7c877adb1577a788a178e5874c2f0140ff5 \
  67ee3bd1047087455ed33e30b432c52ee5ed1e33 \
  a5eb743e454d0557feb161ed836187b562793d9f \
  ca0db74663a4d08c85e7c01deb47c427fff5fd29
```

The optional browser checks use Python 3.12, Playwright and Chromium. In a Python virtual environment,
run these commands from the extracted folder or the repository root on this branch.
If Chromium is already installed, set `CHROMIUM_PATH` to its executable and skip the browser install.

```sh
python3 -m pip install playwright==1.62.0
python3 -m playwright install chromium
python3 kalfa/fabsh/prototype/check_shared_flow_controls.py
python3 kalfa/fabsh/prototype/check_history_export.py
```

The checks exercise seven job scenarios at four window sizes and compare 30 exports with their previews.
They run the pages offline. They cannot verify live permissions, agent charges, crash recovery across machines
or a real merge.
