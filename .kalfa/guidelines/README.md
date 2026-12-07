# Guidelines

These pages explain how fabrika and the family look, behave and work, and why: our long design document. Each page is
one area's rules, read whole, and edited in place when a rule changes. The code lives elsewhere: tokens and parts in
`@kalfa/design`, behavior in the kalfa packages and `next/`. A page names the code; it never copies it.

## The levels

Each folder is a level. The brand at the top drives everything under it.

| Folder         | A page goes here when it…                                                       |
| -------------- | ------------------------------------------------------------------------------- |
| `principles/`  | says what makes the whole family one, with no part or screen in it              |
| `foundations/` | holds what every part uses: color, type, layers, keys, words                    |
| `components/`  | covers one named part, of the chassis or shared, such as a popover or the palette |
| `patterns/`    | says how several parts combine for one job, such as settings or shared panes  |
| `programs/`    | covers one program's own screens and rules, such as fabsh, or the tracker's labels and areas |
| `practice/`    | covers how we work, not what a person sees                                      |

A page that fits two levels goes where most of its rules sit. A text area is `<area>.md`; a visual area is a folder,
`<area>/README.md`, with real shots from the built app in `<area>/shots/`. List the folders to see the areas; this
page keeps no index of them.

## Changing a page

A page starts with frontmatter whose `summary` says in one line what the page covers. The first line after the
frontmatter says the page's status: **Proposed DATE.** or **Approved DATE.** A page is written and changed with the
[guidelines skill](../../.agents/skills/guidelines/SKILL.md), in a pull request the owner says yes to.
