// A test that takes a file's text as a value, as `import entry from "./entry.sh?raw"`.
declare module "*?raw" {
  const text: string;
  export default text;
}
