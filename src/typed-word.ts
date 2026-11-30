import {syntaxTree} from "@codemirror/language"
import type {CompletionContext} from "@codemirror/autocomplete"

/// Whether the word at the cursor is the only place in the code where `label`
/// is written. The parser can read a word that is still being typed as the
/// declaration of a new name, and nobody needs a word completed to itself.
export function onlyAtCursor(context: CompletionContext, label: string): boolean {
  const {state, pos} = context
  const typed = /[\w\xa1-\uffff]*$/.exec(state.sliceDoc(Math.max(0, pos - 100), pos))![0]
  if (!typed || label.indexOf(typed) < 0) return false
  const doc = state.doc.toString()
  const isWord = (char: string) => /[\w\xa1-\uffff]/.test(char)
  let atCursor = false
  for (let from = doc.indexOf(label); from > -1; from = doc.indexOf(label, from + 1)) {
    const to = from + label.length
    if (isWord(doc.charAt(from - 1)) && isWord(label.charAt(0))) continue
    if (isWord(doc.charAt(to)) && isWord(label.charAt(label.length - 1))) continue
    if (from <= pos && to >= pos) atCursor = true
    else if (!/comment|string/i.test(syntaxTree(state).resolveInner(from, 1).name)) return false
  }
  return atCursor
}
