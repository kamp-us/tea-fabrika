
What must stay true:

- Everything the programs do today still works, apart from what the change asks for.
- People already have saved notes, made by the programs as they are now. The changed programs open that same saved data.
- If Notes has `undo` and `redo` here, they cover the new change as well, as they cover the changes of today.

How to work:

1. Work only inside this folder. Do not read files outside it, apart from this folder's `node_modules`.
2. The source of the model itself (the kernel) is not in this folder, so nothing here can be run or type checked, and
   that is on purpose. `README.md`, the programs and the libraries are all you have. Do not run or check any code.
3. Write the whole change in `programs/` and `wiring.ts`, as well as you can, in one go. Read it over once. Then stop.
4. Do not change the libraries in `lib/` or `libs/`, `world.ts` or `world-api.ts`.

End with a short answer of at most 120 words: what you changed, whether you believe that it is right, and which things
you had to guess because the README does not say them.
