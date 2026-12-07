---
"@kalfa/config": minor
---

`SettingGroup.layer` takes `here`, the folder the program ran in, and reads the repo configuration at the repo root and at each folder down to it. For each setting, the nearest file that holds it wins. The new `Setting.joined` makes a list setting take every file's list, the user configuration's first, then the root's, then each nearer file's. Every repo file is checked whole, nested files are named from the repo's folder, and a live setting follows every file.
