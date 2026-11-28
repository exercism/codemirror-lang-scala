import {test} from "node:test"
import assert from "node:assert"
import {EditorState} from "@codemirror/state"
import {CompletionContext} from "@codemirror/autocomplete"
import type {CompletionResult} from "@codemirror/autocomplete"
import {scala, scalaCompletion, localCompletionSource} from "../dist/index.js"

// The cursor goes where the `|` is.
function complete(source: typeof scalaCompletion, doc: string, explicit = false) {
  const pos = doc.indexOf("|")
  const state = EditorState.create({doc: doc.slice(0, pos) + doc.slice(pos + 1), extensions: [scala()]})
  return source(new CompletionContext(state, pos, explicit)) as CompletionResult | null
}

function labels(result: CompletionResult | null) {
  return result ? result.options.map(o => o.label) : []
}

const locals = (doc: string) => labels(complete(localCompletionSource, doc, true))
const globals = (doc: string) => labels(complete(scalaCompletion, doc))

test("keywords, types and snippets are offered", () => {
  const got = globals("object A {\n  de|\n}")
  assert.ok(got.includes("def"))
  assert.ok(got.includes("Int"))
  assert.ok(got.includes("println"))
  assert.ok(got.includes("case class"))
})

test("collection methods are offered after a dot, and keywords are not", () => {
  const got = globals("val xs = List(1)\nxs.ma|")
  assert.ok(got.includes("map"))
  assert.ok(!got.includes("def"))
  assert.ok(!got.includes("Int"))
})

test("nothing is offered inside strings or comments", () => {
  assert.equal(complete(scalaCompletion, 'val s = "he|llo"'), null)
  assert.equal(complete(scalaCompletion, "// some wor|ds"), null)
  assert.equal(complete(scalaCompletion, "/* some wor|ds */"), null)
  assert.equal(complete(localCompletionSource, 'val s = "he|llo"'), null)
  assert.equal(complete(localCompletionSource, "// some wor|ds"), null)
})

test("the code inside an interpolation is completed", () => {
  const got = locals('def greet(name: String) = s"Hello, ${na|}"')
  assert.ok(got.includes("name"))
})

test("a definition's own name is left alone", () => {
  assert.equal(complete(localCompletionSource, "val coun| = 1"), null)
  assert.equal(complete(localCompletionSource, "def coun|(): Int = 1"), null)
})

test("names declared at the top of the file", () => {
  const got = locals(`
object Bob {
  val shout = "Whoa"
  def response(statement: String): String = s|
  private def isQuestion(s: String) = s.endsWith("?")
}

case class Point(x: Int, y: Int)
`)
  for (const name of ["Bob", "shout", "response", "statement", "isQuestion", "Point"]) {
    assert.ok(got.includes(name), name)
  }
  // `s` belongs to isQuestion's parameters.
  assert.ok(!got.includes("s"))
  // `x` and `y` belong to Point.
  assert.ok(!got.includes("x"))
})

test("parameters and locals are only offered inside their function", () => {
  const doc = `
def first(a: Int): Int = {
  val doubled = a * 2
  doubled
}

def second(b: Int): Int = |
`
  const got = locals(doc)
  assert.ok(got.includes("first"))
  assert.ok(got.includes("second"))
  assert.ok(got.includes("b"))
  assert.ok(!got.includes("a"))
  assert.ok(!got.includes("doubled"))
})

test("Scala 3 indented bodies are scopes too", () => {
  const got = locals(`
object Main:
  def total(xs: List[Int]): Int =
    val sum = xs.foldLeft(0)(_ + _)
    s|

  def other(ys: List[Int]) = ys
`)
  assert.ok(got.includes("sum"))
  assert.ok(got.includes("xs"))
  assert.ok(got.includes("total"))
  assert.ok(got.includes("other"))
  assert.ok(!got.includes("ys"))
})

test("lambda parameters, pattern bindings and generators", () => {
  const lambda = locals("val f = List(1).map(item => it|)")
  assert.ok(lambda.includes("item"))

  const pattern = locals(`
def f(o: Option[Int]) = o match {
  case Some(value) => v|
  case None => 0
}`)
  assert.ok(pattern.includes("value"))

  const generator = locals("val ys = for (x <- List(1); y = x * 2) yield |")
  assert.ok(generator.includes("x"))
  assert.ok(generator.includes("y"))

  const tuple = locals("val (left, right) = (1, 2)\nval z = |")
  assert.ok(tuple.includes("left"))
  assert.ok(tuple.includes("right"))
})

test("a case clause's bindings stay in their clause", () => {
  const got = locals(`
def f(o: Option[Int]) = o match {
  case Some(value) => value
  case None => |
}`)
  assert.ok(!got.includes("value"))
  assert.ok(got.includes("o"))
})

test("type parameters, enums, traits and imports", () => {
  const got = locals(`
import scala.collection.mutable
import scala.util.{Try, Random => Rng}

sealed trait Shape
enum Colour:
  case Red, Green

def pick[A](as: List[A]): A = |
`)
  for (const name of ["mutable", "Try", "Rng", "Shape", "Colour", "A", "as", "pick"]) {
    assert.ok(got.includes(name), name)
  }
  assert.ok(!got.includes("Random"))
})

test("extension methods are offered in the scope around them", () => {
  const got = locals(`
extension (n: Int)
  def squared: Int = n * n

val nine = |
`)
  assert.ok(got.includes("squared"))
  assert.ok(!got.includes("n"))
})

test("an empty word only completes when asked for", () => {
  assert.equal(complete(localCompletionSource, "val a = 1\nval b = |"), null)
  assert.ok(labels(complete(localCompletionSource, "val a = 1\nval b = |", true)).includes("a"))
})
