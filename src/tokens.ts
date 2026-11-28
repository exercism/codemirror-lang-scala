import {ContextTracker, ExternalTokenizer, InputStream, Stack} from "@lezer/lr"
import {
  spaces,
  newline,
  LineComment,
  BlockComment,
  DocComment,
  indent,
  dedent,
  insertSemi,
  noSemi,
  bracketedCondition,
  colonArgument,
  forDo,
  Comma,
  Capture,
  Operator,
  OperatorName,
  Splat,
  identifier,
  capitalIdentifier,
  ParamOpen,
  PostfixName,
  BacktickName,
  InterpolatorName,
  CaseKeyword,
  CaseModifier,
  ModifierWord,
  ExtensionKeyword,
  EndKeyword,
  CharLiteral,
  SymbolLiteral,
  Quote,
  Splice,
  StringStart,
  StringContent,
  StringEnd,
  RawStart,
  RawContent,
  RawEnd,
  IStringStart,
  IStringContent,
  IStringEnd,
  IRawStart,
  IRawContent,
  IRawEnd,
  Escape,
  InterpolationVar,
  InterpolationOpen
} from "./parser.terms.js"

const enum Ch {
  EOF = -1,
  Tab = 9,
  Newline = 10,
  VTab = 11,
  FormFeed = 12,
  Return = 13,
  Space = 32,
  Bang = 33,
  Quote = 34,
  Hash = 35,
  Dollar = 36,
  Percent = 37,
  Amp = 38,
  Apostrophe = 39,
  ParenL = 40,
  ParenR = 41,
  Star = 42,
  Plus = 43,
  Comma = 44,
  Dash = 45,
  Dot = 46,
  Slash = 47,
  Digit0 = 48,
  Digit9 = 57,
  Colon = 58,
  Semicolon = 59,
  Lt = 60,
  Eq = 61,
  Gt = 62,
  Quest = 63,
  At = 64,
  UpperA = 65,
  UpperZ = 90,
  BracketL = 91,
  Backslash = 92,
  BracketR = 93,
  Caret = 94,
  Underscore = 95,
  Backtick = 96,
  LowerA = 97,
  LowerD = 100,
  LowerU = 117,
  LowerZ = 122,
  BraceL = 123,
  Bar = 124,
  BraceR = 125,
  Tilde = 126,
  NonAscii = 161
}

// How far back a line is read to find the column it starts in. Lezer keeps a
// limited window behind the cursor, and a line indented further than this is
// not one anybody wrote on purpose.
const maxIndentation = 200

// `$` is a letter to Scala. The compiler reserves it for the names it makes up
// itself, and those names are written down in the standard library:
// `Function$1`, `Tuple$XXL`, `$anonfun`. It is deliberately not a character a
// name may *begin* with here, so the `${` of a splice is still read as a
// splice.
function isIdentifierChar(ch: number) {
  return (
    (ch >= Ch.LowerA && ch <= Ch.LowerZ) ||
    (ch >= Ch.UpperA && ch <= Ch.UpperZ) ||
    (ch >= Ch.Digit0 && ch <= Ch.Digit9) ||
    ch == Ch.Underscore ||
    ch == Ch.Dollar ||
    (ch >= Ch.NonAscii && !isSymbolChar(ch))
  )
}

function isIdentifierStart(ch: number) {
  return (
    (ch >= Ch.LowerA && ch <= Ch.LowerZ) ||
    (ch >= Ch.UpperA && ch <= Ch.UpperZ) ||
    ch == Ch.Underscore ||
    (ch >= Ch.NonAscii && !isSymbolChar(ch))
  )
}

// The mathematical and symbol blocks, which Scala spends on operators and never
// on names. Left in with the rest of the characters above ASCII, `⇒` is a name
// one character long, and it wins over the arrow it is: `case A ⇒ 1` reads as a
// pattern, an infix call and then a number with nothing joining them. Scala 2
// writes that arrow, and BIDMach and the libraries of its age write nothing
// else.
function isSymbolChar(ch: number) {
  return ch >= 0x2190 && ch <= 0x22ff
}

function isDigit(ch: number) {
  return ch >= Ch.Digit0 && ch <= Ch.Digit9
}

// The character the stream stands on. It is a number, but comparing it against
// one of the codes above narrows it to that code, and nothing tells TypeScript
// that `advance()` moves it on. So a loop that guarded on one character and
// then reads the next is read as comparing a constant against a constant.
// Every such read goes through here, where the type is as wide as the value.
function code(input: InputStream): number {
  return input.next
}

function isSpace(ch: number) {
  return (
    ch == Ch.Space || ch == Ch.Tab || ch == Ch.Newline || ch == Ch.Return ||
    ch == Ch.VTab || ch == Ch.FormFeed || ch == 160
  )
}

/// The characters Scala builds an operator out of. A name made only of these is
/// a method like any other, which is why `<+>` and `:::` need no place in the
/// grammar.
function isOperatorChar(ch: number) {
  switch (ch) {
    case Ch.Bang:
    case Ch.Hash:
    case Ch.Percent:
    case Ch.Amp:
    case Ch.Star:
    case Ch.Plus:
    case Ch.Dash:
    case Ch.Slash:
    case Ch.Colon:
    case Ch.Lt:
    case Ch.Eq:
    case Ch.Gt:
    case Ch.Quest:
    case Ch.At:
    case Ch.Backslash:
    case Ch.Caret:
    case Ch.Bar:
    case Ch.Tilde:
      return true
    default:
      // The mathematical and symbol blocks, which Scala allows and which is how
      // `⇒`, `←` and a library's own `∘` are written.
      return ch >= 0x2190 && ch <= 0x22ff
  }
}

function startsComment(input: InputStream, at = 0) {
  return input.peek(at) == Ch.Slash &&
    (input.peek(at + 1) == Ch.Slash || input.peek(at + 1) == Ch.Star)
}

function wordAt(input: InputStream, at: number, word: string) {
  for (let i = 0; i < word.length; i++) {
    if (input.peek(at + i) != word.charCodeAt(i)) return false
  }
  return !isIdentifierChar(input.peek(at + word.length))
}

// ── Regions ───────────────────────────────────────────────────────────────────

/// One open indentation region: the column its statements line up on. Braces
/// are not tracked, because a written block needs nothing counted; only a
/// region opened by indentation has a column to compare against.
class Region {
  readonly hash: number

  constructor(
    readonly parent: Region | null,
    readonly column: number
  ) {
    this.hash = (parent ? parent.hash * 31 : 0) + column + 1
  }
}

// Nothing is open. The column is the left margin rather than anything further
// left, because a region has to stand strictly further right than the one
// around it, and the outermost one is the file itself. Written as -1 the file's
// own first column counts as indented, and
//
//     package com.example
//
//     import scala.util.Try
//
// opens a body after the package clause and puts the rest of the file inside
// it.
const topLevel = new Region(null, 0)

/// What the tokenizer has to remember: which regions are open, and whether a
/// line break stands between the cursor and the token before it.
///
/// The line break cannot be read off the text, although it looks as though it
/// could. `insertSemi` has no width, so the text behind the cursor is the same
/// after one has been shifted as it was before, and a tokenizer reading the
/// text would emit a second, and a third, until the parse ran out of memory.
/// Held here instead, shifting the token clears it, and the question is asked
/// once per line break as intended.
class Context {
  readonly hash: number

  constructor(
    readonly region: Region,
    readonly newline: boolean
  ) {
    this.hash = region.hash * 2 + (newline ? 1 : 0)
  }
}

const startContext = new Context(topLevel, false)

/// The stack of open regions. `indent` pushes one at the column of the token
/// that opened it; `dedent` pops it. Whitespace and comments carry the line
/// break forward; every other token ends it.
export const trackRegions = new ContextTracker<Context>({
  start: startContext,
  shift(context, term, stack, input) {
    if (term == indent) return new Context(new Region(context.region, columnAt(input)), false)
    if (term == dedent) return new Context(context.region.parent ?? context.region, false)
    if (term == LineComment || term == BlockComment || term == DocComment || term == spaces) {
      return context
    }
    if (term == newline) return context.newline ? context : new Context(context.region, true)
    return context.newline ? new Context(context.region, false) : context
  },
  hash: context => context.hash
})

/// The column a position stands in, and whether anything but whitespace stands
/// in front of it on its line. A tab advances to the next multiple of eight.
function lineInfo(input: InputStream) {
  const before: number[] = []
  for (let offset = -1; offset > -maxIndentation; offset--) {
    const ch = input.peek(offset)
    if (ch == Ch.EOF || ch == Ch.Newline || ch == Ch.Return) break
    before.push(ch)
  }
  let column = 0,
    firstOnLine = true
  for (let pos = before.length - 1; pos >= 0; pos--) {
    const ch = before[pos]
    if (ch == Ch.Tab) column += 8 - (column % 8)
    else column++
    if (!isSpace(ch)) firstOnLine = false
  }
  return {column, firstOnLine}
}

function columnAt(input: InputStream) {
  return lineInfo(input).column
}

// The tokens Scala will not let a statement begin with. A line break in front
// of one of these carries the line above it on instead of ending it, which is
// the whole of the rule that decides where a statement stops.
//
// The list is the language reference read one production at a time, and the
// operators are the part of it Scala 3 changed: a line opening with `+` is a
// new statement in Scala 2 and the continuation of the one above it in Scala 3.
// Scala 2 wins here, because it is what the pool of real code is written in,
// and because the reading that starts a statement is the one a reader expects
// when the line is indented no further than its neighbours.
const continuingWords = [
  "catch", "derives", "do", "else", "extends", "finally", "forSome", "match",
  "then", "with", "yield"
]

/// Whether the brace of a block stands immediately behind the cursor, with
/// nothing but a line break between.
///
/// A separator goes between two things, and the first statement of a block has
/// nothing in front of it to be separated from. Inserting one there costs a
/// node nobody wants, and costs a self type outright: `{` and then a break and
/// then `self: T =>` shifts the separator before the parser has read far enough
/// to know a self type follows, and once it has, the self type is out of reach.
function opensBlock(input: InputStream) {
  for (let offset = -1; offset > -maxIndentation; offset--) {
    const ch = input.peek(offset)
    if (ch == Ch.EOF) return false
    if (!isSpace(ch)) return ch == Ch.BraceL
  }
  return false
}

/// The bracket that opens a parameter clause, which is the same character an
/// argument list and a tuple open with. Only the parser can tell them apart, so
/// it is asked, and the answer is what lets a clause stand on a line of its own.
export const parameterOpens = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next != Ch.ParenL || !stack.canShift(ParamOpen)) return
  input.advance()
  input.acceptToken(ParamOpen)
})

/// Whether what stands at the cursor carries the line above it on.
function continuesLine(input: InputStream, stack: Stack) {
  const next = input.next
  // A parameter clause under the line that names what it belongs to. Nothing
  // else opening on a bracket carries a line on, which is why this asks the
  // parser rather than the characters.
  if (next == Ch.ParenL) return stack.canShift(ParamOpen)
  switch (next) {
    case Ch.Dot:
    case Ch.Comma:
    case Ch.ParenR:
    case Ch.BracketR:
    case Ch.BraceR:
    case Ch.Semicolon:
    case Ch.Colon:
    case Ch.Eq:
    case Ch.Hash:
      return true
    // An operator that cannot also be written in front of its operand. `<`,
    // `>`, `*`, `&` and their kind have no prefix form in Scala, so a line
    // opening with one continues the line above; `+`, `-`, `~` and `!` do, and
    // are left to start a statement of their own.
    case Ch.Lt:
    case Ch.Gt:
    case Ch.Star:
    case Ch.Amp:
    case Ch.Bar:
    case Ch.Percent:
    case Ch.Caret:
    case Ch.Quest:
      return true
    case Ch.Slash:
      return !startsComment(input)
  }

  if (!isIdentifierStart(next)) return false
  for (const word of continuingWords) if (wordAt(input, 0, word)) return true
  return false
}

/// The braces Scala 3 does not write. A region opens where a line stands
/// further right than the one that opened it, an item starts wherever a line
/// begins at exactly that column, and the region ends at the first line to the
/// left of it or at the end of the file.
///
/// Where the braces were written they are read by the grammar as themselves,
/// and none of this fires: `indent` is shiftable only in the handful of places
/// the grammar puts it, and a written block does not reach one.
export const layout = new ExternalTokenizer(
  (input: InputStream, stack: Stack) => {
    const context: Context = stack.context
    const region = context.region

    if (input.next == Ch.EOF) {
      if (region.parent && stack.canShift(dedent)) input.acceptToken(dedent)
      return
    }

    // Whitespace and comments are skipped by the grammar. The decision belongs
    // in front of the token they precede, not in front of them.
    if (isSpace(input.next) || startsComment(input)) return

    const {column, firstOnLine} = lineInfo(input)

    // A region never opens in front of a token that cannot begin a statement.
    // A class header broken over lines is the case that matters:
    //
    //     trait Foo
    //         extends Bar
    //         with Baz {
    //
    // `extends` stands further right than the line above it and a body could
    // begin there, so without this the header's own continuation is read as
    // the body it is still on its way to opening.
    if (
      firstOnLine &&
      column > region.column &&
      stack.canShift(indent) &&
      !continuesLine(input, stack)
    ) {
      return input.acceptToken(indent)
    }

    if (region.parent) {
      if (column < region.column && firstOnLine && stack.canShift(dedent)) {
        return input.acceptToken(dedent)
      }
      // A written closer standing where the region cannot hold it ends the
      // region first. Without this the `)` of
      //
      //     foo(bar, x match
      //       case 1 => 2)
      //
      // would be read as part of the clause's body.
      //
      // Only a closer sharing its line with what came before it, because a
      // closer standing at the head of its own line is already answered above:
      // one further left than the region ends it, and one level with the region
      // closes a brace opened inside it. That second case is
      //
      //     def loop(x: Int) =
      //       if (done) {
      //         ...
      //       } else {
      //
      // where the brace closes the `if` rather than the body the `if` is in,
      // and ending the region there loses the `else`.
      if (
        !firstOnLine &&
        (input.next == Ch.ParenR || input.next == Ch.BracketR || input.next == Ch.BraceR) &&
        stack.canShift(dedent)
      ) {
        return input.acceptToken(dedent)
      }
      // A comma ends a region for the same reason, once the region is the only
      // thing standing between it and the list it belongs to. An argument
      // written over two lines opens one on the second of them,
      //
      //     new Properties(
      //       nonZeroBase =
      //         Some(laws(A)),
      //       parent = Some(group)
      //     )
      //
      // and the comma after the value is all that says the region is over. It
      // has to be a comma the parser cannot already use, or `case Red, Green`
      // inside an enum ends the enum's body on its first line.
      if (!firstOnLine && input.next == Ch.Comma && stack.canShift(dedent) && !stack.canShift(Comma)) {
        return input.acceptToken(dedent)
      }
    }

    if (!context.newline) return
    if (!stack.canShift(insertSemi)) return
    if (continuesLine(input, stack)) return
    if (opensBlock(input)) return
    input.acceptToken(insertSemi)
  },
  {contextual: true}
)

// The same answer read the other way: a token of no width that exists only
// where a line break does not. `return` is the reason it is needed.
export const noSemicolon = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (isSpace(input.next) || startsComment(input)) return
  if (input.next == Ch.BraceR || input.next == Ch.Semicolon || input.next == Ch.EOF) return
  if (!(stack.context as Context).newline) input.acceptToken(noSemi)
}, {contextual: true})

// ── Conditions ────────────────────────────────────────────────────────────────

// How far a condition is read to find its own closing bracket. A condition
// longer than this is one nobody wrote by hand, and is read as Scala 2's, which
// is what a bracketed condition is nine times in ten.
const maxCondition = 2000

/// Which of the two conditions was written, answered in front of the bracket
/// that opens it. Scala 2 writes `if (x) ...` and Scala 3 `if x then ...`, and
/// a bracket may open either, since `(x)` is an expression like any other.
///
/// The parser cannot settle it where it stands. `(x) { ... }` is a call
/// carrying a block, so the Scala 3 reading survives the whole block after the
/// condition and dies on the `else`, by which time both stacks have a block in
/// them and Lezer has thrown one of them away. Read to the bracket's own end
/// instead, which is a few tokens off, and the question is answered before
/// either stack is built.
export const conditions = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next != Ch.ParenL || !stack.canShift(bracketedCondition)) return
  if (!closedByWord(input, opensWhile(input) ? "do" : "then")) {
    input.acceptToken(bracketedCondition)
  }
})

/// Whether the word behind the cursor is `while`, whose Scala 3 condition ends
/// on `do` where an `if`'s ends on `then`.
function opensWhile(input: InputStream) {
  let offset = -1
  while (input.peek(offset) == Ch.Space || input.peek(offset) == Ch.Tab) offset--
  const word = "while"
  for (let i = 0; i < word.length; i++) {
    if (input.peek(offset - i) != word.charCodeAt(word.length - 1 - i)) return false
  }
  return !isIdentifierChar(input.peek(offset - word.length))
}

/// Whether the word closing a Scala 3 condition stands after the bracket the
/// cursor is on. Strings and comments are stepped over, because a bracket
/// written inside one closes nothing.
function closedByWord(input: InputStream, word: string) {
  let depth = 0
  let pos = 0
  for (; pos < maxCondition; pos++) {
    const ch = input.peek(pos)
    if (ch == Ch.EOF) return false
    if (ch == Ch.Quote) {
      pos = endOfString(input, pos) - 1
      continue
    }
    if (ch == Ch.Slash && startsComment(input, pos)) {
      pos = endOfComment(input, pos) - 1
      continue
    }
    if (ch == Ch.ParenL || ch == Ch.BracketL || ch == Ch.BraceL) depth++
    else if (ch == Ch.ParenR || ch == Ch.BracketR || ch == Ch.BraceR) {
      if (--depth == 0) break
    }
  }
  if (depth != 0) return false

  pos++
  for (;;) {
    const ch = input.peek(pos)
    if (isSpace(ch)) pos++
    else if (ch == Ch.Slash && startsComment(input, pos)) pos = endOfComment(input, pos)
    else break
  }
  return wordAt(input, pos, word)
}

/// The offset just past the string beginning at `at`, whichever of the two
/// kinds it is.
function endOfString(input: InputStream, at: number) {
  if (input.peek(at + 1) == Ch.Quote && input.peek(at + 2) == Ch.Quote) {
    let pos = at + 3
    for (; pos < at + maxCondition; pos++) {
      const ch = input.peek(pos)
      if (ch == Ch.EOF) return pos
      if (ch == Ch.Quote && input.peek(pos + 1) == Ch.Quote && input.peek(pos + 2) == Ch.Quote) {
        return pos + 3
      }
    }
    return pos
  }
  let pos = at + 1
  for (; pos < at + maxCondition; pos++) {
    const ch = input.peek(pos)
    if (ch == Ch.EOF || ch == Ch.Newline || ch == Ch.Quote) return pos + 1
    if (ch == Ch.Backslash) pos++
  }
  return pos
}

/// The offset just past the comment beginning at `at`.
function endOfComment(input: InputStream, at: number) {
  if (input.peek(at + 1) == Ch.Slash) {
    let pos = at + 2
    while (input.peek(pos) != Ch.Newline && input.peek(pos) != Ch.EOF) pos++
    return pos
  }
  let pos = at + 2
  for (let depth = 1; depth > 0; ) {
    const ch = input.peek(pos)
    if (ch == Ch.EOF) break
    if (ch == Ch.Slash && input.peek(pos + 1) == Ch.Star) {
      pos += 2
      depth++
    } else if (ch == Ch.Star && input.peek(pos + 1) == Ch.Slash) {
      pos += 2
      depth--
    } else {
      pos++
    }
  }
  return pos
}

/// The `do` that opens the body of a for-loop, told from the `do` that opens a
/// do-while by asking the parser whether a loop is waiting for one. Only a
/// loop that has read its generators can take this token, and nothing else in
/// the language can.
export const loops = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next != Ch.LowerD || !wordAt(input, 0, "do") || !stack.canShift(forDo)) return
  input.advance(2)
  input.acceptToken(forDo)
})

/// The colon that carries an argument, told from the colon that ascribes a type
/// by whether the line ends after it. Scala 3 writes
///
///     xs.map: x =>
///       f(x)
///
/// where Scala 2 wrote brackets, and the dotty compiler is written in it from
/// end to end.
///
/// The colon has to be the last thing on its line. Scala also lets a function's
/// parameters stand between it and the end, `xs.map: x =>`, and that form is
/// deliberately left out: it is spelled the same way as the self type of a
/// template body, `trait E { self: T => ... }`, and reading one as the other
/// costs more than the form is worth.
///
/// The parser is asked first, and an argument is reachable only from an
/// expression, so the colon of `class Foo:` never arrives here at all.
export const colonArguments = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next != Ch.Colon || isOperatorChar(input.peek(1))) return
  if (!stack.canShift(colonArgument)) return
  if (!closesOnArgument(input)) return
  input.advance()
  input.acceptToken(colonArgument)
})

/// Whether the line ends after the colon at the cursor, or after the head of a
/// lambda written behind it. Scala 3.3 lets an argument open either way:
///
///     xs.foreach:
///       println(_)
///
///     xs.map: x =>
///       x * 2
function closesOnArgument(input: InputStream) {
  // Where the last two characters on the line stand, leaving out spaces and
  // comments, to tell whether it ends on `=>`.
  let last = -1, beforeLast = -1
  for (let pos = 1; pos < maxCondition; pos++) {
    const ch = input.peek(pos)
    if (ch == Ch.EOF || ch == Ch.Newline || ch == Ch.Return) {
      if (last == -1) return true
      return input.peek(beforeLast) == Ch.Eq && input.peek(last) == Ch.Gt &&
        last == beforeLast + 1 && !isOperatorChar(input.peek(beforeLast - 1)) &&
        startsLambdaHead(input)
    }
    if (ch == Ch.Slash && startsComment(input, pos)) {
      pos = endOfComment(input, pos) - 1
      continue
    }
    if (isSpace(ch)) continue
    beforeLast = last
    last = pos
  }
  return false
}

/// Whether a lambda's parameters follow the colon at the cursor: one lowercase
/// name or `_` standing alone before the arrow, or a bracketed list. A self
/// type, `self: Logger =>`, is the same shape with a type in that place.
function startsLambdaHead(input: InputStream) {
  let pos = 1
  while (isSpace(input.peek(pos))) pos++
  const first = input.peek(pos)
  if (first == Ch.ParenL) return true
  if (!(first >= Ch.LowerA && first <= Ch.LowerZ) && first != Ch.Underscore) return false
  while (isIdentifierChar(input.peek(pos))) pos++
  while (isSpace(input.peek(pos))) pos++
  return input.peek(pos) == Ch.Eq && input.peek(pos + 1) == Ch.Gt
}

// ── Comments ──────────────────────────────────────────────────────────────────

// `/* /* */ */` is one comment in Scala, which is a thing a regular token
// cannot say: it has to count. A second star opens documentation, which the
// compiler reads and a theme shows differently from the note somebody left
// about a workaround, and `/**/` is an empty comment rather than the start of
// an unterminated doc one.
export const comments = new ExternalTokenizer((input: InputStream) => {
  // The line a script is launched by. Only the first line of a file can hold
  // one, and every Ammonite script in the corpus opens with `#!/usr/bin/env
  // amm`. Scala's own compiler skips it the same way.
  if (input.pos == 0 && input.next == Ch.Hash && input.peek(1) == Ch.Bang) {
    let length = 2
    while (input.peek(length) != Ch.Newline && input.peek(length) != Ch.EOF) length++
    input.advance(length)
    return input.acceptToken(LineComment)
  }

  if (input.next != Ch.Slash) return

  if (input.peek(1) == Ch.Slash) {
    input.advance(2)
    while (code(input) != Ch.Newline && code(input) != Ch.Return && code(input) != Ch.EOF) {
      input.advance()
    }
    return input.acceptToken(LineComment)
  }

  if (input.peek(1) != Ch.Star) return
  input.advance(2)
  const doc = code(input) == Ch.Star && input.peek(1) != Ch.Slash
  for (let depth = 1; depth > 0; ) {
    const ch = code(input)
    if (ch == Ch.EOF) break
    if (ch == Ch.Slash && input.peek(1) == Ch.Star) {
      input.advance(2)
      depth++
    } else if (ch == Ch.Star && input.peek(1) == Ch.Slash) {
      input.advance(2)
      depth--
    } else {
      input.advance()
    }
  }
  input.acceptToken(doc ? DocComment : BlockComment)
})

// ── Operators ─────────────────────────────────────────────────────────────────

// Everything Scala reserves out of the characters an operator is made of. A run
// matching one of these exactly is punctuation and is left to the grammar,
// which has a rule expecting it; anything else is somebody's method.
//
// The check is on the whole run rather than its first characters, which is what
// tells `=` from `==` and `<` from `<:`. Scala reads an operator to its end for
// the same reason, and it is why `a <= b` is one comparison rather than a
// subtype bound followed by an assignment.
// `?` is here for the type nobody named, `Map[String, ?]`. Scala 2 spelled that
// `_` and left `?` free for a method, and a few libraries took it. The type is
// in every Scala 3 file that abstracts over one, and the method is in a handful
// of them, so the character is punctuation and the grammar takes `?` back as an
// operator name where one can stand.
const reservedOperators = new Set([
  "=", "=>", "=>>", "<-", "<:", ">:", "<%", "#", "@", ":", "|", "*", "?", "?=>",
  "⇒", "←"
])

// `xs*` passes a sequence where several arguments were wanted, and `Int*`
// collects them. Both are a star standing where nothing follows it, and the
// grammar cannot see that: by the time the star is read the parser has already
// chosen to multiply. So the star that ends a list is its own token, decided
// here by what stands on either side of it.
//
// The character in front matters as much as the one behind. `import a.{*, b}`
// and `import a.*` are stars with a comma after them that end nothing.
// The bracket may stand on the next line, which is how an argument list broken
// over several lines ends, so the line break is skipped along with the spaces.
function splatsList(input: InputStream) {
  let before = -1
  for (let offset = -1; ; offset--) {
    const ch = input.peek(offset)
    if (ch != Ch.Space && ch != Ch.Tab) {
      before = ch
      break
    }
  }
  if (!isIdentifierChar(before) && before != Ch.BracketR && before != Ch.ParenR) return false
  for (let offset = 1; ; offset++) {
    const ch = input.peek(offset)
    if (isSpace(ch)) continue
    return ch == Ch.ParenR || ch == Ch.Comma
  }
}

// `IterableOnce[A]^` is a type carrying what it captures, and `AnyRef^{ll}` one
// carrying which. The caret is an ordinary operator name as well, and a library
// that spells exclusive-or with it writes `a ^ b`, so the two are told apart by
// what stands on either side: a capture closes a type it touches, and what
// follows it is either the brace of its own set or something no value could
// begin with.
function capturesReferences(input: InputStream) {
  const before = input.peek(-1)
  if (!isIdentifierChar(before) && before != Ch.BracketR && before != Ch.ParenR) return false
  if (input.peek(1) == Ch.BraceL) return true
  for (let offset = 1; ; offset++) {
    const ch = input.peek(offset)
    if (ch != Ch.Space && ch != Ch.Tab) return !startsOperand(ch)
  }
}

export const operators = new ExternalTokenizer((input: InputStream) => {
  if (input.next == Ch.Star && splatsList(input)) {
    input.advance()
    return input.acceptToken(Splat)
  }

  if (input.next == Ch.Caret && capturesReferences(input)) {
    input.advance()
    return input.acceptToken(Capture)
  }

  if (!isOperatorChar(input.next)) return

  let length = 0,
    text = ""
  for (;;) {
    const ch = input.peek(length)
    if (!isOperatorChar(ch)) break
    // A comment opens on characters an operator is made of, and wins. `a /* b`
    // is a comment, and `x /+ y` is an operator, so the run stops at the slash
    // only when a comment follows it.
    if (ch == Ch.Slash && startsComment(input, length)) break
    text += String.fromCharCode(ch)
    length++
  }

  if (!length || reservedOperators.has(text)) return
  input.advance(length)
  input.acceptToken(standsAlone(input, length) ? OperatorName : Operator)
})

/// Whether the operator run is a name rather than an operator: nothing in front
/// of it that could end an operand, and nothing behind it that could begin one.
///
/// An infix operator has something to its left and a prefix operator something
/// to its right, so a run with neither is neither. In practice it is `???`, the
/// method Scala's library gives a value nobody has written yet, which stands
/// where a value stands and is in one Scala file in eight.
///
/// Neither side crosses a line. A line ending in an operator carries onto the
/// next one, `xs ++` and then `ys`, and a run reached at the start of a line has
/// nothing to its left by this reading whatever stood above it. Both readings
/// leave the operator an operator, which is what those two want.
function standsAlone(input: InputStream, length: number) {
  let before = -1
  for (let offset = -length - 1; ; offset--) {
    const ch = input.peek(offset)
    if (ch != Ch.Space && ch != Ch.Tab) {
      before = ch
      break
    }
  }
  if (endsOperand(before)) return false

  for (let offset = 0; ; offset++) {
    const ch = input.peek(offset)
    if (ch != Ch.Space && ch != Ch.Tab) return !startsOperand(ch)
  }
}

/// The characters a value may end on, which is every name, every literal and
/// every bracket a value closes with.
function endsOperand(ch: number) {
  return isIdentifierChar(ch) || ch == Ch.ParenR || ch == Ch.BracketR ||
    ch == Ch.BraceR || ch == Ch.Quote || ch == Ch.Backtick
}

/// The characters a value may begin on. A quote is one of them twice over, for
/// the string and for the character before it.
function startsOperand(ch: number) {
  return isIdentifierStart(ch) || isDigit(ch) || ch == Ch.ParenL ||
    ch == Ch.BracketL || ch == Ch.BraceL || ch == Ch.Quote ||
    ch == Ch.Apostrophe || ch == Ch.Backtick || ch == Ch.Underscore ||
    ch == Ch.Dollar
}

/// Scala 2's postfix call. `Timeout(10 seconds)` is `10.seconds`, and a word
/// standing after a value with nothing behind it to operate on is a method
/// taking no arguments. 2.13 put the form behind an import and Scala 3 removed
/// it, and a decade of published Scala is written in it: `10 seconds`,
/// `250 millis`, `x.get bits`, `getLong("delay") minutes`.
///
/// The grammar cannot have this and the infix call both. `1 to 10` parses twice
/// over as a range and as a postfix call with a stray `10` under it, and nothing
/// later in the file says which was meant, so the rule was left out and every
/// postfix call in the corpus failed with it.
///
/// Two questions settle it here, and neither is one the parser can ask alone.
/// The word has to close its operand, standing in front of a bracket that shuts,
/// a comma or a semicolon, since an infix call would need an operand there and a
/// postfix one can take nothing more. And the parser has to have a whole
/// expression already, which is what keeps the `b` of `f(a, b)` an ordinary name
/// where the `seconds` of `f(10 seconds)` is not.
export const postfixNames = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next < Ch.LowerA || input.next > Ch.LowerZ) return

  // A word at the head of its line is the statement under the one above it,
  // whatever stands after it. Refusing one here is what keeps the reading
  // unambiguous: `val x = foo` and then `bar` on the next line is two
  // statements, and offering a postfix call there would leave both readings
  // alive to the end of the file.
  if (startsItsLine(input)) return

  let length = 0
  while (isIdentifierChar(input.peek(length))) length++
  if (!closesTheOperand(input, length)) return
  if (reservedWords.has(wordOf(input, length))) return
  if (softKeyword(input, length)) return
  if (!stack.canShift(PostfixName)) return

  input.advance(length)
  input.acceptToken(PostfixName)
})

/// Whether nothing more can stand after the word at the cursor: a bracket that
/// shuts, a comma, a semicolon, or the end of the line the operand is on.
/// `val timeout: FiniteDuration = 5 second` is the last of those, and it is how
/// a good half of these are written.
function closesTheOperand(input: InputStream, at: number) {
  for (let pos = at; ; pos++) {
    const ch = input.peek(pos)
    if (ch == Ch.Space || ch == Ch.Tab) continue
    if (ch == Ch.Slash && startsComment(input, pos)) return true
    return (
      ch == Ch.ParenR || ch == Ch.BracketR || ch == Ch.BraceR ||
      ch == Ch.Comma || ch == Ch.Semicolon ||
      ch == Ch.Newline || ch == Ch.Return || ch == Ch.EOF
    )
  }
}

/// Whether nothing but blank space stands between the cursor and the line break
/// above it.
function startsItsLine(input: InputStream) {
  for (let offset = -1; offset > -maxIndentation; offset--) {
    const ch = input.peek(offset)
    if (ch == Ch.EOF || ch == Ch.Newline || ch == Ch.Return) return true
    if (ch != Ch.Space && ch != Ch.Tab) return false
  }
  return false
}

function wordOf(input: InputStream, length: number) {
  let word = ""
  for (let at = 0; at < length; at++) word += String.fromCharCode(input.peek(at))
  return word
}

/// The words Scala reserves, which a method may not be named with and so cannot
/// be one standing here.
const reservedWords = new Set([
  "abstract", "case", "catch", "class", "def", "do", "else", "enum", "export",
  "extends", "false", "final", "finally", "for", "forSome", "given", "if",
  "implicit", "import", "lazy", "macro", "match", "new", "null", "object",
  "override", "package", "private", "protected", "return", "sealed", "super",
  "then", "this", "throw", "trait", "true", "try", "type", "val", "var",
  "while", "with", "yield"
])

// ── Names ─────────────────────────────────────────────────────────────────────

// Scala spells a type `Foo` and everything else `foo`, and a word is sorted by
// the case of its first letter. The distinction is the whole of what lets a
// constructor pattern be told from the name it binds: `case Some(x)` matches,
// and `case some(x)` would be an extractor nobody wrote.
//
// A word standing immediately in front of a quote is not a name at all but the
// interpolator of the string behind it, which is how `s"$x"` is written.
export const names = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next == Ch.Backtick) {
    let length = 1
    while (
      input.peek(length) != Ch.Backtick &&
      input.peek(length) != Ch.Newline &&
      input.peek(length) != Ch.EOF
    ) {
      length++
    }
    if (input.peek(length) != Ch.Backtick || length == 1) return
    input.advance(length + 1)
    return input.acceptToken(BacktickName)
  }

  if (!isIdentifierStart(input.next) && !namesItself(input, stack)) return
  const upper = input.next >= Ch.UpperA && input.next <= Ch.UpperZ

  let length = 0
  while (isIdentifierChar(input.peek(length))) length++

  // A lone underscore is the wildcard, which the grammar has a token of its
  // own for. `_1` and `_root_` are names like any other.
  if (length == 1 && input.next == Ch.Underscore) return

  // Scala lets a name end in symbols after an underscore: `value_=` is the
  // setter for `value`. Read to the end of that too, or the grammar sees an
  // assignment where a definition was written.
  if (input.peek(length - 1) == Ch.Underscore && isOperatorChar(input.peek(length))) {
    while (isOperatorChar(input.peek(length))) length++
  }

  if (input.peek(length) == Ch.Quote) {
    input.advance(length)
    return input.acceptToken(InterpolatorName)
  }

  // `case` is two words. In front of `class` or `object` it modifies the
  // definition behind it; everywhere else it opens a clause. Told apart here,
  // the grammar can say that a clause's body holds no clause of its own, which
  // is what stops one `case` from swallowing the next.
  if (length == 4 && wordAt(input, 0, "case")) {
    let at = 4
    while (input.peek(at) == Ch.Space || input.peek(at) == Ch.Tab) at++
    const modifies = wordAt(input, at, "class") || wordAt(input, at, "object")
    input.advance(4)
    return input.acceptToken(modifies ? CaseModifier : CaseKeyword)
  }

  const soft = softKeyword(input, length)
  if (soft) {
    input.advance(length)
    return input.acceptToken(soft)
  }

  input.advance(length)
  input.acceptToken(upper ? capitalIdentifier : identifier)
})

/// Whether the `$` at the cursor is a method somebody named rather than the
/// opening of a splice. Spark's is the one people meet: `$"id"` is a column and
/// `$(param)` reads one, and between them they are in a third of the files of
/// Spark that this grammar could not read.
///
/// A splice is `${` or `$name`, and both are read before this by `quotes`. So
/// the question here is only whether anything follows the character that a
/// splice could have taken, and where nothing does, the `$` is the whole name.
function namesItself(input: InputStream, stack: Stack) {
  if (input.next != Ch.Dollar || input.peek(1) == Ch.BraceL) return false
  if (!isIdentifierStart(input.peek(1))) return true
  // `$ivy` and `$file` are Ammonite's, and a script importing one is not a
  // place a macro's hole could stand. The parser is asked, so `$x` inside a
  // quote is still the hole it is everywhere in dotty.
  return !stack.canShift(Splice)
}

// The words Scala 3 added without reserving them. Every one of them is also
// somebody's variable: `end` is a loop bound 1928 times in the corpus this was
// measured against, `open` is a method on a file, and `inline` is a CSS word
// somebody stored in a string. So none of them can be a keyword outright.
//
// Left as plain names, though, they lose: `inline def f = 1` parses as the name
// `inline` standing alone and then a definition, which is a reading with no
// error in it and the wrong one. Both readings survive to the end of the file
// and nothing later says which was meant.
//
// The answer is the one `case` needed: read one word further. A modifier is
// followed by another modifier or by the thing it modifies, `extension` by the
// bracket of its parameter, and `end` by the name of what it closes and then
// the end of its line. Anywhere else the word is a name, and stays one.
function softKeyword(input: InputStream, length: number): number | null {
  // `@inline def f = 1` annotates the definition rather than modifying it, and
  // the word after an `@` is the name of the annotation whatever else it
  // spells. Reading it as a modifier breaks every `@inline` in the corpus,
  // which in a library written for the JVM is most of them.
  if (input.peek(-1) == Ch.At) return null

  if (wordAt(input, 0, "extension")) {
    const next = skipBlanks(input, length)
    return next == Ch.ParenL || next == Ch.BracketL ? ExtensionKeyword : null
  }

  if (wordAt(input, 0, "end")) return closesBlock(input, length) ? EndKeyword : null

  for (const word of parameterModifierWords) {
    if (wordAt(input, 0, word)) {
      return modifies(input, length) || namesAParameter(input, length) ? ModifierWord : null
    }
  }

  for (const word of modifierWords) {
    if (wordAt(input, 0, word)) return modifies(input, length) ? ModifierWord : null
  }
  return null
}

const modifierWords = ["infix", "opaque", "open", "transparent"]

// The two words that may modify a parameter as well as a definition, written
// `def f(inline x: Int)` and `def f(erased x: String)`. What stands after them
// there is somebody's parameter name, so the list below cannot decide them.
const parameterModifierWords = ["erased", "inline"]

const modifiedBy = [
  "abstract", "case", "class", "def", "enum", "erased", "extension", "final",
  "given", "implicit", "infix", "inline", "lazy", "object", "opaque", "open",
  "override", "private", "protected", "sealed", "trait", "transparent",
  "type", "val", "var"
]

/// Whether a definition, or another modifier, stands after the word.
function modifies(input: InputStream, at: number) {
  let pos = at
  while (input.peek(pos) == Ch.Space || input.peek(pos) == Ch.Tab) pos++
  if (pos == at) return false
  for (const word of modifiedBy) if (wordAt(input, pos, word)) return true
  return false
}

/// Whether a parameter stands after the word: a name, and then the colon that
/// gives it its type. A word standing in front of that is a modifier and
/// nothing else, since a name of its own would have to be the parameter.
function namesAParameter(input: InputStream, at: number) {
  let pos = at
  while (input.peek(pos) == Ch.Space || input.peek(pos) == Ch.Tab) pos++
  if (pos == at || !isIdentifierStart(input.peek(pos))) return false
  while (isIdentifierChar(input.peek(pos))) pos++
  while (input.peek(pos) == Ch.Space || input.peek(pos) == Ch.Tab) pos++
  return input.peek(pos) == Ch.Colon && input.peek(pos + 1) != Ch.Colon
}

/// Whether the `end` at the cursor closes a block: a name or a keyword after
/// it, and then nothing else on the line.
function closesBlock(input: InputStream, at: number) {
  let pos = at
  while (input.peek(pos) == Ch.Space || input.peek(pos) == Ch.Tab) pos++
  if (pos == at || !isIdentifierStart(input.peek(pos))) return false
  while (isIdentifierChar(input.peek(pos))) pos++
  while (input.peek(pos) == Ch.Space || input.peek(pos) == Ch.Tab) pos++
  const after = input.peek(pos)
  return after == Ch.Newline || after == Ch.Return || after == Ch.EOF
}

/// The first character at or after `at` that is not a space or a tab.
function skipBlanks(input: InputStream, at: number) {
  let pos = at
  while (input.peek(pos) == Ch.Space || input.peek(pos) == Ch.Tab) pos++
  return input.peek(pos)
}

// ── Quotes ────────────────────────────────────────────────────────────────────

// One apostrophe, four meanings. `'a'` is a character, `'name` is the symbol
// Scala 2 wrote and Scala 3 dropped, and `'{` and `'[` open the held code of a
// macro. They are told apart by reading forward, which is cheap here because
// the answer is never more than a few characters away.
export const quotes = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  // A hole in quoted code is written `${ ... }` around an expression, and `$x`
  // where the expression is one name. The second spelling is most of the holes
  // in dotty's macros.
  //
  // A hole stands where an expression stands and nowhere else, so where the
  // parser has no room for one the `$` opens a name instead. That is Ammonite's
  // `import $ivy.`, `import $file.` and `import $repo.`, which are ordinary
  // names to the compiler and are what a script written to be run rather than
  // compiled begins with.
  if (input.next == Ch.Dollar && (input.peek(1) == Ch.BraceL || isIdentifierStart(input.peek(1)))) {
    if (input.peek(1) == Ch.BraceL || stack.canShift(Splice)) {
      input.advance()
      return input.acceptToken(Splice)
    }
  }

  if (input.next != Ch.Apostrophe) return

  // `'['` is the character, and `'[T]` is a type held for a macro. The first
  // has the closing apostrophe two characters along and the second does not,
  // which is the whole of the difference and has to be asked first: read the
  // other way round, every `'['` and `'{'` in the corpus opens a macro that
  // never closes.
  const closes = input.peek(2) == Ch.Apostrophe

  if (!closes && (input.peek(1) == Ch.BraceL || input.peek(1) == Ch.BracketL)) {
    input.advance()
    return input.acceptToken(Quote)
  }

  if (input.peek(1) == Ch.Backslash) {
    let length = 2
    if (input.peek(2) == Ch.LowerU) {
      length = 3
      while (isHex(input.peek(length))) length++
    } else {
      length = 3
      // An octal escape, which Scala deprecated and old code still holds.
      while (input.peek(length) >= Ch.Digit0 && input.peek(length) <= 55) length++
    }
    if (input.peek(length) != Ch.Apostrophe) return
    input.advance(length + 1)
    return input.acceptToken(CharLiteral)
  }

  if (input.peek(2) == Ch.Apostrophe && input.peek(1) != Ch.EOF && input.peek(1) != Ch.Newline) {
    input.advance(3)
    return input.acceptToken(CharLiteral)
  }

  if (isIdentifierStart(input.peek(1))) {
    let length = 1
    while (isIdentifierChar(input.peek(length))) length++
    input.advance(length)
    return input.acceptToken(SymbolLiteral)
  }
})

function isHex(ch: number) {
  return (ch >= 48 && ch <= 57) || (ch >= 97 && ch <= 102) || (ch >= 65 && ch <= 70)
}

// ── Strings ───────────────────────────────────────────────────────────────────

// Scala writes a string four ways, and the difference that matters is whether
// anything inside it is code.
//
// | Written | Ends on | Escapes | Holes |
// | --- | --- | --- | --- |
// | `"a"` | a quote, or the line | `\n`, `\uXXXX` | none |
// | `"""a"""` | three quotes, over any number of lines | none | none |
// | `s"a"` | a quote, or the line | `\n`, `\uXXXX` | `$name` and `${expr}` |
// | `s"""a"""` | three quotes, over any number of lines | none | `$name` and `${expr}` |
//
// A plain string holds no code, and this is the half of it worth getting right:
// a regular expression full of `$` is written in one, and reading those as
// holes would colour the rest of the pattern as Scala.
//
// Which of the four is being read is asked of the parser rather than remembered
// here. The content tokens are shiftable only inside their own kind of string,
// so `canShift` says where the tokenizer stands, and that is also what makes
// `s"a ${b("c")} d"` work: inside the hole no content token can be shifted, so
// the quote opens a string of its own.
//
// Declared as a fallback tokenizer, which is what lets it run at all. Lezer
// stops at the first tokenizer that reads something the parser can use, and
// inside a string, where a run of letters looks like a name to anything that
// does not know better, the name tokenizer always reads something.
export const strings = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (stack.canShift(StringContent)) return readQuoted(input, StringContent, StringEnd, false)
  if (stack.canShift(IStringContent)) return readQuoted(input, IStringContent, IStringEnd, true)
  if (stack.canShift(RawContent)) return readRaw(input, RawContent, RawEnd, false)
  if (stack.canShift(IRawContent)) return readRaw(input, IRawContent, IRawEnd, true)

  if (input.next != Ch.Quote) return

  const triple = input.peek(1) == Ch.Quote && input.peek(2) == Ch.Quote
  // An interpolator was shifted immediately before this, and it is the only
  // thing that puts the parser in a state expecting the interpolated opener.
  const interpolated = stack.canShift(triple ? IRawStart : IStringStart)

  if (triple) {
    input.advance(3)
    return input.acceptToken(interpolated ? IRawStart : RawStart)
  }
  input.advance()
  input.acceptToken(interpolated ? IStringStart : StringStart)
}, {fallback: true})

/// A hole, where one has been opened at the cursor. `${` holds an expression,
/// and `$name` is the short way to write the commonest expression there is.
function readHole(input: InputStream) {
  if (input.next != Ch.Dollar) return false
  if (input.peek(1) == Ch.BraceL) {
    input.advance(2)
    input.acceptToken(InterpolationOpen)
    return true
  }
  if (isIdentifierStart(input.peek(1))) {
    let length = 1
    while (isIdentifierChar(input.peek(length))) length++
    input.advance(length)
    input.acceptToken(InterpolationVar)
    return true
  }
  return false
}

function startsHole(input: InputStream) {
  const after = input.peek(1)
  return after == Ch.BraceL || isIdentifierStart(after)
}

/// One step through a quoted string: the closing quote, an escape, a hole, or
/// the run of ordinary characters up to whichever of those comes first.
function readQuoted(input: InputStream, content: number, end: number, holes: boolean) {
  if (input.next == Ch.Quote) {
    input.advance()
    return input.acceptToken(end)
  }
  if (input.next == Ch.Backslash) return readEscape(input)
  if (holes && readHole(input)) return
  // A quoted string cannot hold a line break. Ending it at one keeps an
  // unterminated string from colouring the rest of the file.
  if (input.next == Ch.Newline || input.next == Ch.Return || input.next == Ch.EOF) {
    return input.acceptToken(end)
  }

  let read = 0
  for (;;) {
    const ch = input.next
    if (ch == Ch.EOF || ch == Ch.Quote || ch == Ch.Backslash ||
        ch == Ch.Newline || ch == Ch.Return) break
    if (holes && ch == Ch.Dollar && startsHole(input)) break
    input.advance()
    read++
  }
  if (read) input.acceptToken(content)
}

/// One step through a triple-quoted string. It ends on three quotes, and where
/// more than three stand together the last three are the ones that close it, so
/// a run is counted rather than matched.
function readRaw(input: InputStream, content: number, end: number, holes: boolean) {
  const run = quoteRun(input)
  if (run >= 3) {
    if (run > 3) {
      input.advance(run - 3)
      return input.acceptToken(content)
    }
    input.advance(3)
    return input.acceptToken(end)
  }
  if (holes && readHole(input)) return
  if (input.next == Ch.EOF) return input.acceptToken(end)

  let read = 0
  for (;;) {
    if (input.next == Ch.EOF) break
    if (input.next == Ch.Quote) {
      const ahead = quoteRun(input)
      if (ahead >= 3) break
      input.advance(ahead)
      read += ahead
      continue
    }
    if (holes && input.next == Ch.Dollar && startsHole(input)) break
    input.advance()
    read++
  }
  if (read) input.acceptToken(content)
}

function quoteRun(input: InputStream) {
  let run = 0
  while (input.peek(run) == Ch.Quote) run++
  return run
}

/// `\n`, `\$`, and the `\uXXXX` that runs on for four more characters.
function readEscape(input: InputStream) {
  input.advance()
  const kind = input.next
  if (kind == Ch.EOF || kind == Ch.Newline) return
  input.advance()
  if (kind == Ch.LowerU) {
    for (let read = 0; read < 4 && isHex(input.next); read++) input.advance()
  }
  input.acceptToken(Escape)
}
