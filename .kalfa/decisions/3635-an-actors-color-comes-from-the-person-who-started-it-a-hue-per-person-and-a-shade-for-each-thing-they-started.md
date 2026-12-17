# An actor's color comes from the person who started it: a hue per person, and a shade for each thing they started

Every name in a room gets a color, people and agents alike, and a color for each actor ran out: of ten colors that pass
the contrast floor about six can be told apart, and one room already has seven actors. We decided that an actor's color
comes from the person who started it. A person holds a hue, and everything they started, and what those started, wears
a shade of it. We chose this because one look then says whose a thing is, a room needs one hue for each person in it,
and it reads a fact every process already has, its starter (0142).

## Considered Options

- A color for each agent alone, picked from its name out of a swatch: the design since 2026-11-07, and dropped. It was
  made for one person with several agents, so a person had no color.
- One list of colors for every actor, or two lists, four for names and six for flows: tried on a throwaway page. In a
  room of seven actors each version left a pair that shared a color or looked alike.

## Consequences

- An actor nobody started, such as fabsh itself, has no person behind it and so no hue. The tryout draws it plain.
- Shades differ mostly by being deeper or paler. Red, amber, green and indigo already mean stuck, running, done and
  your turn, so the hue circle leaves two wide arcs free, and a shift of hue alone cannot make four families.
- A row does not say who started a flow, so this color has no second cue on the row. `ps` has to name the starter in
  words, since color is never the only cue.
- The shades are picked by hand for now: four for each person, their own, a deeper one, a paler one and a neighbor.
  In the dark look four people each get four that pass 4.5:1. The light look has room for two people. A person with
  more than three things of their own sees a shade twice.
- The owner expects color math that makes a family from one color. The token build has no such value today: a token
  can point at another, and the stylesheet lint refuses color math.
- The approved color page and design language page still say an agent's color is picked by name and sits only in its
  mark and name tag, and that no warm hue is a pipe color. They change with the screen study's pull request
  ([issue 3570](https://github.com/kamp-us/tea-fabrika/issues/3570)). Whether a pipe's tint in the window follows its
  starter's hue is not decided.
- Nothing here is built. The tryout page and the scripts that picked and measured the shades are on a throwaway
  branch, never merged:
  [theme-lab](https://github.com/kamp-us/tea-fabrika/tree/umut/try-fabsh-color-tokens/fabrika/prototype/screen-study/theme-lab).
