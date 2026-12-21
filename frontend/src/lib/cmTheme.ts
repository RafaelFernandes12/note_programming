// Tema do CodeMirror com as cores do design (tokens do style.css), no lugar do oneDark.
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const c = (name: string) => `var(--color-${name})`;

export const notesHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: c("pink") },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.attributeValue], color: c("green") },
  { tag: [t.number, t.bool, t.null, t.atom, t.integer, t.float], color: c("purple") },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName, t.standard(t.variableName)], color: c("yellow") },
  { tag: [t.definition(t.function(t.variableName))], color: c("yellow") },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: c("cyan") },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment, t.meta], color: c("faint"), fontStyle: "italic" },
  { tag: [t.heading], color: c("text"), fontWeight: "700" },
  { tag: [t.link, t.url], color: c("link") },
  { tag: [t.invalid], color: c("red") },
  { tag: [t.propertyName, t.attributeName], color: c("text") },
  { tag: [t.variableName, t.operator, t.punctuation, t.bracket], color: c("text") },
]);

export const notesTheme = [
  EditorView.theme(
    {
      "&": { backgroundColor: "transparent", color: c("text"), fontSize: "14px" },
      ".cm-content": { caretColor: c("text"), padding: "0" },
      ".cm-line": { lineHeight: "21px", padding: "0" },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: c("text") },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "#8a5cf559 !important" },
      ".cm-gutters": { backgroundColor: "transparent", border: "none", color: c("faint") },
      ".cm-lineNumbers .cm-gutterElement": { minWidth: "36px", padding: "0 14px 0 0", fontSize: "13px", lineHeight: "21px", textAlign: "right" },
      ".cm-activeLineGutter": { backgroundColor: "transparent", color: c("muted") },
      ".cm-activeLine": { backgroundColor: "transparent" },
      ".cm-matchingBracket": { backgroundColor: c("accent-soft"), outline: "none" },
      ".cm-placeholder": { color: c("faint") },
      ".cm-tooltip": { backgroundColor: c("raise"), border: `1px solid ${c("line-strong")}`, borderRadius: "8px", color: c("text") },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: c("accent-soft"), color: c("text") },
      ".cm-searchMatch": { backgroundColor: "#e0de7133" },
      ".cm-panels": { backgroundColor: c("chrome"), color: c("text") },
    },
    { dark: true },
  ),
  syntaxHighlighting(notesHighlight),
];
