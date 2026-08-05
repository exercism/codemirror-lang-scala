# @codincod/codemirror-lang-scala

This package implements [Scala](https://www.scala-lang.org/) language support
for the [CodeMirror](https://codemirror.net/) code editor: a
[Lezer](https://lezer.codemirror.net/) grammar, highlighting, indentation,
folding and completion for the core library.

The grammar is written from scratch. Scala has never had a Lezer grammar, and
what a CodeMirror 6 editor could reach for until now was the `clike` stream mode
in `@codemirror/legacy-modes`, which reads Scala as a curly-braced language with
a longer keyword list.

Both dialects are read by one grammar. A file may brace its blocks or indent
them, and may do both.

Written in part for [CodinCod](https://codincod.com/), a competitive coding
platform, where it colours the editor people solve puzzles in.

This code is released under an
[MIT license](https://codeberg.org/reeven/codemirror-lang-scala/src/branch/master/LICENSE).

## Usage

```javascript
import {EditorView, basicSetup} from "codemirror"
import {scala} from "@codincod/codemirror-lang-scala"

const view = new EditorView({
  parent: document.body,
  doc: `enum Shape:
  case Circle(radius: Double)
  case Rectangle(width: Double, height: Double)

object Shape:
  extension (shape: Shape)
    def area: Double = shape match
      case Circle(r)       => math.Pi * r * r
      case Rectangle(w, h) => w * h

@main def report(): Unit =
  val shapes = List(Shape.Circle(1.0), Shape.Rectangle(2.0, 3.0))
  for shape <- shapes do
    println(f"\${shape.area}%2.2f")
`,
  extensions: [basicSetup, scala()]
})
```

## What it reads

Measured against the stream mode it replaces, over 1072 files of Scala from
CodinCod's language-guessing pool: the stream mode carries a highlighting tag on
**85.76%** of the text in 7 colours, with 43.30% of it in the busiest one. This
package tags **100.00%** in 11 colours, with 36.17% in the busiest.

Over the same 1072 files, **83.68%** parse with no error node. Over the Scala 3
standard library and the dotty compiler, 1795 files and 16.11 MiB, **58.05%**
do. The compiler is the hardest Scala anybody writes and is measured because of
it; the section below says what it costs.

Three things took most of the work.

* **Scala 3 writes no braces.** A region opens where a line stands further right
  than the one that opened it, and closes at the first line to the left of it.
  The parser is handed zero-width `indent` and `dedent` tokens for the braces
  nobody wrote. A region is only ever opened where the grammar could take a
  body, so an argument list broken over lines opens nothing, and a class header
  continued on the next line is read as the header it still is.
* **A line break ends a statement.** Scala spends few semicolons, so one is
  inserted wherever a break ended something that could stand alone. The newline
  is kept in the parser's context rather than read back out of the text, because
  a zero-width token leaves the text exactly as it found it, and a token that
  cannot tell it has already fired will fire forever.
* **Scala 3 reserved nothing.** `end`, `open`, `inline`, `opaque`,
  `transparent`, `infix`, `extension` and `derives` are all ordinary names, and
  in this corpus they are: `end` is somebody's field or method wherever a
  collection has one. Each is decided by one word of lookahead in the tokenizer,
  so where the grammar wants the keyword it gets it, and everywhere else the
  name survives. `case` is decided the same
  way, which is what tells `case class Foo` from the `case Foo` that opens a
  clause, and `@inline` is an annotation rather than a modifier because of the
  character in front of it.

Smaller things worth naming.

* **Strings are cut into their pieces.** `s"hi $name, ${1 + 2}"` reaches the
  tree as an interpolator, its text, a variable and a block of code, so a theme
  can colour the hole differently from the string around it. A plain string
  takes escapes and no holes, and `"""raw"""` takes neither.
* **A name says what it is.** A capitalised name is a type and a lowercase one
  is a value, which is the whole of what tells `case Some(x)` matching from
  `case some` binding. A parameter, a definition and a use each reach a
  different node.
* **`*` is three tokens.** Multiplication, the star that ends a parameter list,
  and the one that spreads a sequence into an argument list. The last two are
  decided by what stands on either side of the star, because by the time the
  grammar sees it the parser has already chosen to multiply.

## What it does not read

* **Postfix notation.** `xs head` is legal Scala 2 and is not read as a call.
  Both readings of `1 to 10` parse, and keeping the postfix one would make every
  `x max y` in the corpus ambiguous for the sake of a form Scala 3 has
  deprecated.
* **Capture checking.** `List[A]^` and `C^{this}` are experimental syntax that
  the dotty library uses throughout and nothing else uses at all. It is most of
  the gap in the 58.05% above.
* **XML literals.** Dropped from Scala 3, and 0.6% of the corpus.
* **`try f() catch case e: E => g()` on one line.** The braced and the indented
  forms both work. Reaching a clause from a one-line `catch` makes an unbounded
  body reachable from an expression, and the generator does not terminate.
* **Match types, polymorphic function types, structural bounds** and the
  `given x: [T] => C[T]` form Scala 3.6 added.

## Measuring it yourself

```bash
npm run corpus -- path/to/scala/files
```

No corpus ships with the package, because none of that code is ours to
redistribute. Point it at your own; it counts files with no error node and
groups them by directory, so a project that drags the total down names itself.
