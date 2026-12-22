/**
 * What a step's line says after its result word. A program's text may already start with that word, so that the text
 * reads well alone: the word is never said twice.
 */
export const afterResult = (result: string, text: string) => {
  if (new RegExp("^" + result + "\\b", "u").test(text)) return text.slice(result.length);
  return text.trim() ? " " + text : "";
};
