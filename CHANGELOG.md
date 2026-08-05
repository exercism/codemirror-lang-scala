# Changelog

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
