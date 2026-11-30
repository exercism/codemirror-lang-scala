// The `‸` in each snippet of code marks the cursor.

import {test} from "node:test"
import assert from "node:assert"
import {EditorState} from "@codemirror/state"
import {ensureSyntaxTree} from "@codemirror/language"
import {CompletionContext} from "@codemirror/autocomplete"
import type {Completion, CompletionResult, CompletionSource} from "@codemirror/autocomplete"
import {scala} from "../dist/index.js"

async function optionsAt(code: string) {
  const pos = code.indexOf("‸")
  const doc = code.slice(0, pos) + code.slice(pos + 1)
  const created = EditorState.create({ doc, selection: {anchor: pos}, extensions: [scala()] })
  // A busy machine can stop the first parse early, so finish it.
  ensureSyntaxTree(created, doc.length, 5000)
  const state = created.update({}).state
  const found: {option: Completion; from: number}[] = []
  for (const source of state.languageDataAt<CompletionSource>("autocomplete", pos)) {
    const result = (await source(new CompletionContext(state, pos, false))) as CompletionResult | null
    if (result) for (const option of result.options) found.push({option, from: result.from})
  }
  return {state, pos, found}
}

test("a word is completed after another word and a space", async () => {
  const {state, pos, found} = await optionsAt("def f(): Boolean =\n  return fal‸")
  const typed = found.filter(({option}) => option.label == "false").map(({from}) => state.sliceDoc(from, pos))
  assert.deepEqual(typed, ["fal"])
})

test("a snippet of several words is offered after its first word", async () => {
  const {found} = await optionsAt("case‸")
  assert.ok(found.some(({option}) => option.label == "case class"))
})

test("a snippet of several words is still offered while its last word is typed", async () => {
  let {state, pos, found} = await optionsAt("case cl‸")
  const match = found.find(({option, from}) =>
    (option.displayLabel ?? option.label) == "case class" && option.label.startsWith(state.sliceDoc(from, pos)))!
  const view = {state, dispatch: (spec: any) => (state = state.update(spec).state)}
  const apply = match.option.apply as Function
  apply(view, match.option, match.from, pos)
  assert.ok(state.doc.toString().startsWith("case class"))
})
