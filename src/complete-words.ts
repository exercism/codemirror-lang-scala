import {insertCompletionText, pickedCompletion, completeFromList} from "@codemirror/autocomplete"
import type {Completion, CompletionContext, CompletionResult, CompletionSource} from "@codemirror/autocomplete"

/// Works like `completeFromList`, for lists in which some labels are several
/// words. `completeFromList` counts every character of every label as part of
/// a word, so one label with a space makes it read `return fal` as a single
/// word, and it offers nothing. This source matches the last word on its own.
/// After `case cl` it still offers `case class`, which replaces both words.
export function completeWords(list: readonly Completion[]): CompletionSource {
  let words: string[] = []
  for (const {label} of list) words = words.concat(/\s/.test(label) ? label.match(/\w+/g)! : label)
  const source = completeFromList(words) as (context: CompletionContext) => CompletionResult | null
  return (context) => {
    const result = source(context)
    if (!result) return null
    const line = context.state.doc.lineAt(result.from)
    const before = line.text.slice(0, result.from - line.from)
    return {...result, options: list.map((option) => continued(option, before))}
  }
}

// When the first words of a label are already typed, the part that is left is
// what gets matched against the word at the cursor.
function continued(option: Completion, before: string): Completion {
  const {label, apply = label} = option
  for (let space = label.lastIndexOf(" "); space > 0; space = label.lastIndexOf(" ", space - 1)) {
    const typed = label.slice(0, space + 1)
    const start = before.length - typed.length
    if (start < 0 || before.slice(start).toLowerCase() != typed.toLowerCase()) continue
    if (start > 0 && /\w/.test(before[start - 1])) continue
    return {
      ...option,
      label: label.slice(space + 1),
      displayLabel: label,
      apply: (view, _, from, to) => {
        const phraseFrom = from - typed.length
        if (typeof apply == "function") return apply(view, option, phraseFrom, to)
        view.dispatch({
          ...insertCompletionText(view.state, apply, phraseFrom, to),
          annotations: pickedCompletion.of(option),
        })
      },
    }
  }
  return option
}
