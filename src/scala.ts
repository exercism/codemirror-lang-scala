import {parser} from "./parser.js"
import {
  LRLanguage,
  LanguageSupport,
  TreeIndentContext,
  indentNodeProp,
  foldNodeProp,
  foldInside
} from "@codemirror/language"
import {styleTags, tags as t} from "@lezer/highlight"
import {scalaCompletion, localCompletionSource, snippets} from "./complete"

const braced = "Block TemplateBody RefinementType ImportSelectors Interpolation"

const bracketed =
  "ClassParameters ArgumentList LambdaParameters FunctionTypeParameters " +
  "ParenthesizedExpression TupleType PatternArguments TuplePattern"

const bracketedSquare = "TypeParameters TypeArguments AccessQualifier"

/// One step in from the line the bracket was opened on, and back out again on
/// the line that closes it.
///
/// `delimitedIndent` would do this, but it measures against whichever node
/// covers the start of that line, and the semicolon Scala 3 has inserted for it
/// covers the break it was inserted at. A body inside a body then measures
/// against the line above the one it is on. Scala is also written down a fixed
/// two spaces rather than aligned under the bracket, so nothing is lost by
/// working the indentation out here.
function bodyIndent(closing: string) {
  return (context: TreeIndentContext) => {
    const after = context.textAfter
    const space = after.match(/^\s*/)![0].length
    const closes = after.slice(space, space + closing.length) == closing
    return context.lineIndent(context.node.from) + (closes ? 0 : context.unit)
  }
}

export const scalaLanguage = LRLanguage.define({
  name: "scala",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        [braced]: bodyIndent("}"),
        [bracketed]: bodyIndent(")"),
        [bracketedSquare]: bodyIndent("]"),
        // A clause's body is indented under it although nothing was opened, and
        // the block a Scala 3 body stands in has no bracket to line up with.
        "CaseClause IndentedBlock": context =>
          context.lineIndent(context.node.from) + context.unit,
        BlockComment: () => null,
        DocComment: () => null
      }),
      foldNodeProp.add({
        [braced]: foldInside,
        "ClassParameters ArgumentList TypeParameters": foldInside,
        "BlockComment DocComment": node => ({from: node.from + 2, to: node.to - 2}),
        IndentedBlock: node => ({from: node.from, to: node.to})
      }),
      styleTags({
        "package import export": t.moduleKeyword,
        "class trait object enum def val var type given extension": t.definitionKeyword,
        "case new": t.definitionKeyword,
        "CaseKeyword CaseModifier": t.definitionKeyword,
        "ExtensionKeyword EndKeyword": t.definitionKeyword,
        "if else while do for yield match": t.controlKeyword,
        "try catch finally throw return then": t.controlKeyword,
        "abstract final sealed implicit lazy override": t.modifier,
        "private protected using derives": t.modifier,
        // `inline`, `opaque`, `open`, `transparent` and `infix` reach the
        // parser as one token, because the tokenizer is what tells them from
        // the names they are also spelled like.
        ModifierWord: t.modifier,
        "extends with forSome": t.modifier,
        "this super": t.self,
        null: t.null,
        Boolean: t.bool,
        IntegerLiteral: t.integer,
        FloatLiteral: t.float,
        CharLiteral: t.character,
        SymbolLiteral: t.atom,
        "String RawString InterpolatedString InterpolatedRawString": t.string,
        "StringStart StringEnd RawStart RawEnd": t.string,
        "IStringStart IStringEnd IRawStart IRawEnd": t.string,
        "StringContent RawContent IStringContent IRawContent": t.string,
        Escape: t.escape,
        InterpolatorName: t.special(t.string),
        InterpolationVar: t.special(t.variableName),
        InterpolationOpen: t.special(t.brace),
        "Interpolation/}": t.special(t.brace),
        "Quote Splice": t.special(t.brace),
        LineComment: t.lineComment,
        BlockComment: t.blockComment,
        DocComment: t.docComment,
        Annotation: t.meta,
        "Annotation/At Annotation/TypeName Annotation/Identifier": t.meta,
        TypeName: t.typeName,
        QualifiedName: t.namespace,
        "PackageClause/QualifiedName": t.namespace,
        "ClassDefinition/Definition ObjectDefinition/Definition": t.definition(t.className),
        "TraitDefinition/Definition EnumDefinition/Definition": t.definition(t.className),
        "TypeDefinition/Definition EnumCase/Definition": t.definition(t.typeName),
        "DefDefinition/DefName": t.definition(t.function(t.variableName)),
        "ClassParameter/Definition": t.definition(t.propertyName),
        "LambdaParameter/Definition": t.definition(t.variableName),
        Definition: t.definition(t.variableName),
        EndName: t.definition(t.variableName),
        "simpleExpression/ArgumentList": t.function(t.variableName),
        InfixName: t.function(t.variableName),
        PostfixName: t.function(t.propertyName),
        Identifier: t.variableName,
        BacktickName: t.variableName,
        Operator: t.operator,
        OperatorName: t.function(t.variableName),
        Star: t.arithmeticOperator,
        Splat: t.operator,
        Variance: t.modifier,
        "SubType SuperType ViewBound": t.typeOperator,
        "Arrow ContextArrow LeftArrow TypeLambdaArrow": t.definitionOperator,
        Capture: t.typeOperator,
        Eq: t.definitionOperator,
        Wildcard: t.special(t.variableName),
        Hash: t.derefOperator,
        At: t.operator,
        ".": t.derefOperator,
        "( )": t.paren,
        "[ ]": t.squareBracket,
        "{ }": t.brace,
        ", ;": t.separator,
        ":": t.punctuation,
        "|": t.separator
      })
    ]
  }),
  languageData: {
    commentTokens: {line: "//", block: {open: "/*", close: "*/"}},
    closeBrackets: {brackets: ["(", "[", "{", "'", '"']},
    indentOnInput: /^\s*(\}|\)|\]|case |else |catch |finally )$/
  }
})

/// Scala language support, with completion for keywords, snippets, the
/// standard library and the names declared in the file.
export function scala() {
  return new LanguageSupport(scalaLanguage, [
    scalaLanguage.data.of({autocomplete: scalaCompletion}),
    scalaLanguage.data.of({autocomplete: localCompletionSource})
  ])
}

export {parser, scalaCompletion, localCompletionSource, snippets}
