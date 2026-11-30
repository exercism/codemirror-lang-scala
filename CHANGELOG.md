## 1.0.2

Keywords and built-ins are completed after another word and a space, as in `return fal`.

The word being typed is no longer offered as a name it declares itself.

## 1.0.1

The README is restructured. This release is the first published from GitHub Actions, with npm provenance.

# Changelog

## 1.0.0

This is Exercism's first release of the package, published as
`@exercism/codemirror-lang-scala`. It adds completion of the names in scope,
snippets and common methods after a dot, and parses objects named with symbols
and a lambda passed after a colon.

## 0.4.0 (2026-08-13)

The release that takes the grammar over the bar this project holds every grammar
of ours to. Over 64078 files of the same libraries, now grown, 90.81% parsed
with no error node before this release and 95.27% do. Error nodes fall from
51069 to 24284.

Scala 2's postfix call was the largest of them and had been left out on purpose,
because the rule gives `1 to 10` a second reading and nothing later in a file
says which was meant. It is a token decision instead. A word is postfix where it
closes the operand it stands after, in front of a bracket that shuts, a comma, a
semicolon or the end of its own line, since an infix call needs an operand there
and a postfix one can take nothing more. A word at the head of its line is
refused, which is what keeps the ambiguity out. So `Timeout(10 seconds)`,
`getLong("delay") minutes` and `val timeout: FiniteDuration = 5 second` all read
where every infix call is untouched.

`⇒` was a name one character long, because every character above ASCII was one.
It beat the arrow it is, so `case A ⇒ 1` read as a pattern, an infix call and a
number with nothing joining them. The symbol blocks belong to operators here and
to nothing else.

A parameter clause may stand on a line of its own, under what it belongs to:

    def get(c: String)
      (implicit km: KafkaManager): Future[Result] = ...

    abstract class Metric
    (
      val name: String
    ) extends EvalMetric

The bracket is a token of its own now, so the layout tokenizer can ask whether a
clause could open where it is looking rather than guess from the character. A
line beginning on a bracket anywhere else is still the statement it was.

A single lambda parameter may carry its type without brackets,
`tryWith(req) { result: CMResults => ... }`, which is spelled exactly like a
template body's self type, and only where the body stands says which. The self
type is weighted above it. The same form with `implicit` in front takes a type
carrying no arrow of its own, or `implicit request: RequestHeader =>` reads as a
parameter typed by the function from the header to the body and the block never
ends. That is how every controller in a Play application is written.

The rest are smaller. A script's first line, `#!/usr/bin/env amm`, which every
Ammonite script opens with. A macro's hole stands where an expression stands, so
where the parser has no room for one the `$` opens a name, which is
`import $ivy.` and `import $file.`. The star that ends a parameter list may
carry a space in front of it. And a type may be named out of operator characters
and applied in front of its arguments, `\/[E, A]`, which scalaz writes
throughout.

What is left is Scala 2's XML literals, which scalatest, Play and the DBpedia
extraction framework write pages of, and two directories of code that is not
meant to parse: Ammonite's test resources, which exist to produce compiler
errors, and REPL transcripts with the prompts still in them.

## 0.3.0 (2026-08-16)

Over 44185 files of cats, fs2, http4s, pekko, Play, scalatest, scalaz, Spark,
tapir, zio and both compilers, 85.51% of files parsed with no error node before
this release and 91.34% do now. Play goes 68.17% to 91.24%, Spark 76.29% to
94.90%, http4s 86.68% to 95.10%, pekko 88.88% to 98.84% and fs2 92.31% to
98.90%.

The largest of these was not a missing rule. `if (c)` and `if c then` both open
on a bracket, and `(c) { ... }` is a call carrying a block, so both readings of
a Scala 2 `if` survived the whole block after the condition and died on the
`else`. Lezer carries twelve stacks and prunes on a score once two of them run
long, and the one it dropped was often the one that was right. One failing file
in ten failed on a `} else {` a hundred lines in. The tokenizer now reads to
the bracket's own end and hands the parser a token saying which dialect wrote
it, so the question is settled in front of the condition.

Read now, and not before:

* A class's constructor modifiers, `class Api @Inject() (val cache: Cache)`.
  The annotation took every bracket it could reach, so the constructor's
  parameters became its arguments and the `val` in them had nowhere to stand.
* `$` as the name it is. `$"id"` is a column in Spark and `$(param)` reads one,
  and between them they were in a third of the Spark files that failed.
* `for x <- xs do f(x)`, Scala 3's loop, written with the word Scala 2 opens a
  do-while with. The word started a do-while that then ate the rest of the
  block looking for a `while` to close it.
* The argument Scala 3 writes without brackets: a line ending on a colon, and
  the block under it. The form that puts a function's parameters between the
  colon and the end of the line is not read, because it is spelled the same way
  as a template body's self type.
* An operator imported by name, `import cats.{Applicative, ~>}`.
* `'['`, which is the character and not the opening of a macro.
* An operator-named extractor, `case -\/(a) =>`, which is how scalaz writes the
  two sides of a disjunction.
* A comma ending the indentation region an argument opened over two lines,
  `parent =` and the value under it.

`new It[A](x)` no longer opens a body of its own. A template body may be opened
by a brace or by a colon; the form opened by nothing but the line under it is
now reachable only from `with` and `extension`, which are the two places Scala
writes it. Standing at the end of a clause, a `new` was opening one and
swallowing the clause after it.

## 0.2.1 (2026-08-06)

The repository link, which npm renders as a link and a browser cannot follow
with `git+` in front of it.

## 0.2.0 (2026-08-05)

Over 29546 files of cats, zio and the two Scala compilers, 69.72% of files
parsed with no error node before this release and 87.31% do now. Over the 1072
files of CodinCod's own pool, 83.68% and 86.29%.

Read now, and not before:

* `???`, the standard library's value for something nobody has written yet. It
  was read as a prefix operator missing its operand, and the error node it left
  was the largest single shape in the corpus. An operator with an operand on
  neither side is a name.
* `s"""..."""`. One rule covered both kinds of interpolated string, so both
  contents were shiftable inside either and the tokenizer asking the parser
  which it was in got the wrong answer. The string ended at its first quote and
  the rest of the file went with it.
* `?`, the type Scala 3 spells where Scala 2 spelled `_`. A method named `?` is
  still read wherever an operator name can stand.
* Capture checking: `IterableOnce[A]^`, `AnyRef^{ll}`, `class Box[X^]`.
* Match types, type lambdas, polymorphic function types, and `A Ior B`, the
  infix type application cats and zio are written in.
* Kind projector's `Map[K, *]`.
* `inline` and `erased` modifying a parameter, and Scala 2's `= macro impl[A]`.
* A trailing comma in any bracketed list.
* A self type. `trait E extends T {` reached the brace as a refinement on `T`
  rather than as E's own body, and the self type inside it went with it.
* A catch clause on the line of its try, `try f() catch case e: E => g()`.
* A given's `with` body, and a given that goes unnamed.
* A lowercase extractor, `case emptyWord(s) =>`, which is how a regular
  expression is matched on.
* A refinement standing as a type, which is what `({ type l[X] = F[X] })#l`
  needs, `import a.b as c`, `$x` as a hole in quoted code, an annotated package
  clause, and a pattern alternative told apart from a union type.

Two things changed shape in the tree. No separator is inserted between an
opening brace and the first statement of a block, since a separator goes
between two things. `new Foo { ... }` reaches a `TemplateBody` rather than a
`RefinementType`.

## 0.1.0 (2026-08-05)

First release.

A Lezer grammar for Scala 2 and Scala 3, with highlighting, indentation,
folding and completion for the core library. Braced and indented blocks are both
read, statements end where a line break ended them, and Scala 3's soft keywords
are decided in the tokenizer so an ordinary name spelled the same way survives.
