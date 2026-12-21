// A law that takes a file's text as a value, as `import text from "./changerequest.fab.ts?raw"`.
declare module "*?raw" {
  const text: string;
  export default text;
}
