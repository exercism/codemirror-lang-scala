// The grammar tests prove the tree is right. These prove the things a tree is
// for: that the highlighter attaches tags to it, that the indenter knows where
// a body sits, and that a body folds. A styleTags entry naming a node that does
// not exist is the classic silent failure here, so it is worth a test that
// looks at the classes rather than at the tree.

import {test} from "node:test"
import assert from "node:assert"
import {scala, scalaLanguage} from "../dist/index.js"
import {highlightTree, tagHighlighter, tags as t} from "@lezer/highlight"
import {EditorState} from "@codemirror/state"
import {getIndentation, foldable} from "@codemirror/language"

const probe = tagHighlighter([
  {tag: t.moduleKeyword, class: "moduleKeyword"},
  {tag: t.definitionKeyword, class: "definitionKeyword"},
  {tag: t.controlKeyword, class: "controlKeyword"},
  {tag: t.modifier, class: "modifier"},
  {tag: t.self, class: "self"},
  {tag: t.string, class: "string"},
  {tag: t.escape, class: "escape"},
  {tag: t.special(t.string), class: "interpolator"},
  {tag: t.special(t.variableName), class: "special"},
  {tag: t.special(t.brace), class: "interpolation"},
  {tag: t.integer, class: "number"},
  {tag: t.float, class: "number"},
  {tag: t.character, class: "character"},
  {tag: t.atom, class: "atom"},
  {tag: t.bool, class: "bool"},
  {tag: t.null, class: "null"},
  {tag: t.lineComment, class: "comment"},
  {tag: t.blockComment, class: "comment"},
  {tag: t.docComment, class: "docComment"},
  {tag: t.meta, class: "meta"},
  {tag: t.typeName, class: "typeName"},
  {tag: t.namespace, class: "namespace"},
  {tag: t.definition(t.className), class: "classDefinition"},
  {tag: t.definition(t.typeName), class: "typeDefinition"},
  {tag: t.definition(t.function(t.variableName)), class: "functionDefinition"},
  {tag: t.definition(t.propertyName), class: "paramDefinition"},
  {tag: t.definition(t.variableName), class: "definition"},
  {tag: t.function(t.variableName), class: "functionCall"},
  {tag: t.variableName, class: "variableName"},
  {tag: t.operator, class: "operator"},
  {tag: t.arithmeticOperator, class: "operator"},
  {tag: t.definitionOperator, class: "definitionOperator"},
  {tag: t.typeOperator, class: "typeOperator"},
  {tag: t.derefOperator, class: "deref"},
  {tag: t.separator, class: "separator"},
  {tag: t.punctuation, class: "punctuation"},
  {tag: t.paren, class: "paren"},
  {tag: t.squareBracket, class: "squareBracket"},
  {tag: t.brace, class: "brace"}
])

/// Every (text, class) pair the highlighter produces for `source`.
function classify(source: string) {
  const tree = scalaLanguage.parser.parse(source)
  const found: [string, string][] = []
  highlightTree(tree, probe, (from, to, classes) => {
    found.push([source.slice(from, to), classes])
  })
  return found
}

/// Whether `text` was given `cls` somewhere in `source`.
function tagged(source: string, text: string, cls: string) {
  return classify(source).some(([found, classes]) => found === text && classes === cls)
}

function assertTagged(source: string, text: string, cls: string) {
  assert.ok(
    tagged(source, text, cls),
    `expected ${JSON.stringify(text)} to be ${cls} in ${JSON.stringify(source)}, got ` +
      JSON.stringify(classify(source).filter(([found]) => found === text))
  )
}

test("keywords are told apart by what they do", () => {
  assertTagged("package a", "package", "moduleKeyword")
  assertTagged("import a.b", "import", "moduleKeyword")
  assertTagged("class A", "class", "definitionKeyword")
  assertTagged("object A", "object", "definitionKeyword")
  assertTagged("trait A", "trait", "definitionKeyword")
  assertTagged("def f = 1", "def", "definitionKeyword")
  assertTagged("val x = 1", "val", "definitionKeyword")
  assertTagged("var x = 1", "var", "definitionKeyword")
  assertTagged("if (a) b else c", "if", "controlKeyword")
  assertTagged("if (a) b else c", "else", "controlKeyword")
  assertTagged("while (a) b", "while", "controlKeyword")
  assertTagged("for (a <- b) c", "for", "controlKeyword")
  assertTagged("x match { case _ => 1 }", "match", "controlKeyword")
  assertTagged("try a catch { case _ => 1 } finally b", "try", "controlKeyword")
  assertTagged("try a catch { case _ => 1 } finally b", "finally", "controlKeyword")
  assertTagged("throw e", "throw", "controlKeyword")
})

test("modifiers are modifiers", () => {
  assertTagged("abstract class A", "abstract", "modifier")
  assertTagged("final val x = 1", "final", "modifier")
  assertTagged("sealed trait A", "sealed", "modifier")
  assertTagged("implicit val x: T = t", "implicit", "modifier")
  assertTagged("lazy val x = 1", "lazy", "modifier")
  assertTagged("override def f = 1", "override", "modifier")
  assertTagged("private val x = 1", "private", "modifier")
  assertTagged("class A extends B", "extends", "modifier")
})

test("Scala 3 keeps its soft keywords apart from names", () => {
  assertTagged("inline def f = 1", "inline", "modifier")
  assertTagged("opaque type T = Int", "opaque", "modifier")
  assertTagged("transparent inline def f = 1", "transparent", "modifier")
  assertTagged("enum E:\n  case A", "enum", "definitionKeyword")
  assertTagged("given x: T = t", "given", "definitionKeyword")
  assertTagged("extension (x: Int)\n  def f = 1", "extension", "definitionKeyword")

  // The same words spelled as names stay names, which is the whole reason they
  // are decided by lookahead rather than reserved.
  assertTagged("val end = 1", "end", "definition")
  assertTagged("f(open)", "open", "variableName")
})

test("literals", () => {
  assertTagged("val x = 42", "42", "number")
  assertTagged("val x = 3.14", "3.14", "number")
  assertTagged("val x = 'c'", "'c'", "character")
  assertTagged("val x = true", "true", "bool")
  assertTagged("val x = null", "null", "null")
  assertTagged("val x = 'sym", "'sym", "atom")
  assertTagged("this.x", "this", "self")
})

test("strings, escapes and interpolation", () => {
  assertTagged('val s = "hi"', '"hi"', "string")
  assertTagged('val s = "a\\nb"', "\\n", "escape")
  assertTagged('val s = s"$name"', "s", "interpolator")
  assertTagged('val s = s"$name"', "$name", "special")
  assertTagged('val s = s"${a + b}"', "${", "interpolation")

  // A plain string holds no code, so the dollar in one is a dollar.
  assert.ok(
    !tagged('val s = "$name"', "$name", "special"),
    "a plain string should not interpolate"
  )
})

test("comments, including the nested and documented kinds", () => {
  assertTagged("// note\nval x = 1", "// note", "comment")
  assertTagged("/* note */ val x = 1", "/* note */", "comment")
  assertTagged("/* a /* b */ c */ val x = 1", "/* a /* b */ c */", "comment")
  assertTagged("/** doc */ val x = 1", "/** doc */", "docComment")
})

test("definitions are told from uses", () => {
  assertTagged("class Point", "Point", "classDefinition")
  assertTagged("object Main", "Main", "classDefinition")
  assertTagged("trait Shape", "Shape", "classDefinition")
  assertTagged("type Alias = Int", "Alias", "typeDefinition")
  assertTagged("def compute = 1", "compute", "functionDefinition")
  assertTagged("val total = 1", "total", "definition")
  assertTagged("class A(size: Int)", "size", "paramDefinition")
  assertTagged("val x: String = y", "String", "typeName")
  assertTagged("val x = y", "y", "variableName")
})

test("annotations", () => {
  // The highlighter joins neighbours that carry the same tag, so an annotation
  // arrives as one range.
  assertTagged("@tailrec def f = 1", "@tailrec", "meta")
})

test("operators", () => {
  assertTagged("a + b", "+", "operator")
  assertTagged("a * b", "*", "operator")
  assertTagged("a <+> b", "<+>", "operator")
  assertTagged("val x = 1", "=", "definitionOperator")
  assertTagged("x => x", "=>", "definitionOperator")
  assertTagged("for (a <- b) c", "<-", "definitionOperator")
  assertTagged("class A[T <: B]", "<:", "typeOperator")
  assertTagged("a.b", ".", "deref")
})

/// The indentation the editor would put on a new line typed at the end.
function indentAtEnd(source: string) {
  const state = EditorState.create({doc: source, extensions: [scala()]})
  return getIndentation(state, source.length)
}

test("a body is indented under what opened it", () => {
  assert.equal(indentAtEnd("object A {\n"), 2)
  assert.equal(indentAtEnd("f(\n"), 2)
  assert.equal(indentAtEnd("val xs = List(\n  1,\n"), 2)

  // A block inside a block lines up under the one it is in.
  const nested = "class A {\n  def f = {\n    1\n  }\n}"
  const state = EditorState.create({doc: nested, extensions: [scala()]})
  assert.equal(getIndentation(state, state.doc.line(3).from), 4)
})

test("a closing bracket goes back out", () => {
  const state = EditorState.create({doc: "object A {\n  val x = 1\n}", extensions: [scala()]})
  assert.equal(getIndentation(state, state.doc.line(3).from), 0)
})

test("blocks fold", () => {
  const source = "object A {\n  def f = 1\n}"
  const state = EditorState.create({doc: source, extensions: [scala()]})
  const range = foldable(state, 0, state.doc.line(1).to)
  assert.ok(range, "an object body should fold")
  assert.equal(source.slice(range!.from, range!.to).trim(), "def f = 1")
})

test("a doc comment folds", () => {
  const source = "/**\n * note\n */\nval x = 1"
  const state = EditorState.create({doc: source, extensions: [scala()]})
  assert.ok(foldable(state, 0, state.doc.line(1).to), "a doc comment should fold")
})

test("the language knows how a comment is written", () => {
  const state = EditorState.create({doc: "val x = 1", extensions: [scala()]})
  const data = state.languageDataAt<{line?: string}>("commentTokens", 0)
  assert.equal(data[0]?.line, "//")
})
