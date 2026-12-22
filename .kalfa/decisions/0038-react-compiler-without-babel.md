# Windows are React Compiler compatible from the first file, with no Babel

A React window follows the React Compiler's rules from its first `.tsx` file, because a window that breaks them
freezes once compiled. The design uses oxc's native compiler without Babel. The [compiler guidelines](../guidelines/practice/react-compiler.md)
give the rules and the retired implementation's evidence.
