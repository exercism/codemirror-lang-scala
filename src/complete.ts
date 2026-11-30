import {syntaxTree} from "@codemirror/language"
import {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
  completeFromList,
  ifNotIn,
  snippetCompletion as snip
} from "@codemirror/autocomplete"
import {SyntaxNode, NodeWeakMap} from "@lezer/common"
import type {Text} from "@codemirror/state"
import {completeWords} from "./complete-words"
import {onlyAtCursor} from "./typed-word"

/// Snippets for the constructs written most often. They use braces, which
/// Scala 2 and Scala 3 both accept.
export const snippets: readonly Completion[] = [
  snip("def ${name}(${params}): ${Unit} = {\n\t${}\n}", {
    label: "def", detail: "definition", type: "keyword"
  }),
  snip("val ${name} = ${value}", {label: "val", detail: "definition", type: "keyword"}),
  snip("var ${name} = ${value}", {label: "var", detail: "definition", type: "keyword"}),
  snip("if (${condition}) {\n\t${}\n}", {label: "if", detail: "block", type: "keyword"}),
  snip("if (${condition}) {\n\t${}\n} else {\n\t${}\n}", {
    label: "if", detail: "/ else block", type: "keyword"
  }),
  snip("${value} match {\n\tcase ${pattern} => ${}\n}", {
    label: "match", detail: "expression", type: "keyword"
  }),
  snip("case ${pattern} => ${}", {label: "case", detail: "clause", type: "keyword"}),
  snip("for (${x} <- ${xs}) {\n\t${}\n}", {label: "for", detail: "loop", type: "keyword"}),
  snip("for (${x} <- ${xs}) yield ${x}", {
    label: "for", detail: "/ yield", type: "keyword"
  }),
  snip("while (${condition}) {\n\t${}\n}", {label: "while", detail: "loop", type: "keyword"}),
  snip("try {\n\t${}\n} catch {\n\tcase ${e}: ${Exception} => ${}\n}", {
    label: "try", detail: "/ catch", type: "keyword"
  }),
  snip("class ${Name}(${params}) {\n\t${}\n}", {
    label: "class", detail: "definition", type: "keyword"
  }),
  snip("case class ${Name}(${params})", {
    label: "case class", detail: "definition", type: "keyword"
  }),
  snip("object ${Name} {\n\t${}\n}", {label: "object", detail: "definition", type: "keyword"}),
  snip("trait ${Name} {\n\t${}\n}", {label: "trait", detail: "definition", type: "keyword"}),
  snip("enum ${Name} {\n\tcase ${A}, ${B}\n}", {
    label: "enum", detail: "definition", type: "keyword"
  }),
  snip("sealed trait ${Name}", {label: "sealed trait", detail: "definition", type: "keyword"})
]

const keywords: readonly Completion[] = (
  "abstract case catch class def do else enum export extends extension false " +
  "final finally for given if implicit import lazy match new null " +
  "object override package private protected return sealed super this throw " +
  "trait true try type val var while with yield " +
  "derives end infix inline opaque open then transparent using"
).split(" ").map(label => ({label, type: "keyword"}))

const types: readonly Completion[] = [
  "Any", "AnyRef", "AnyVal", "Nothing", "Null", "Unit", "Boolean", "Byte",
  "Short", "Int", "Long", "Float", "Double", "Char", "String", "Symbol",
  "BigInt", "BigDecimal", "Array", "List", "Vector", "Seq", "IndexedSeq",
  "Set", "Map", "Iterable", "Iterator", "LazyList", "Stream", "Range",
  "Option", "Some", "None", "Either", "Left", "Right", "Try", "Success",
  "Failure", "Future", "Promise", "Tuple2", "Ordering", "Ordered", "Numeric",
  "Throwable", "Exception", "RuntimeException", "IllegalArgumentException",
  "StringBuilder", "PartialFunction", "Function1", "Enumeration", "Product",
  "Serializable", "ClassTag", "Regex", "Duration", "Using"
].map(label => ({label, type: "type"}))

const globals: readonly Completion[] = [
  "println", "print", "printf", "readLine", "require", "assert", "assume",
  "implicitly", "summon", "identity", "math"
].map(label => ({label, type: "function"}))

/// Methods of the standard collections, strings and options. They are offered
/// after a dot, where the editor can't know the receiver's type.
const methods: readonly Completion[] = [
  "map", "flatMap", "filter", "filterNot", "collect", "foreach", "fold",
  "foldLeft", "foldRight", "reduce", "reduceLeft", "scanLeft", "head",
  "headOption", "tail", "last", "lastOption", "init", "take", "takeWhile",
  "drop", "dropWhile", "slice", "splitAt", "span", "partition", "groupBy",
  "grouped", "sliding", "zip", "zipWithIndex", "unzip", "reverse", "sorted",
  "sortBy", "sortWith", "distinct", "flatten", "mkString", "isEmpty",
  "nonEmpty", "size", "length", "contains", "exists", "forall", "find",
  "indexOf", "count", "sum", "product", "min", "max", "minBy", "maxBy",
  "toList", "toSeq", "toSet", "toMap", "toArray", "toVector", "toString",
  "toInt", "toLong", "toDouble", "toChar", "toUpperCase", "toLowerCase",
  "trim", "split", "isDigit", "isLetter", "isUpper", "isLower", "isWhitespace",
  "getOrElse", "orElse", "getOrElseUpdate", "updated", "keys", "values",
  "apply", "copy", "andThen", "compose", "curried", "tupled", "lift"
].map(label => ({label, type: "method"}))

// Completion stays quiet in these nodes. The string nodes are the pieces of a
// string, so that the code inside `${...}` still gets completion.
const dontComplete = [
  "String", "RawString", "StringContent", "RawContent",
  "IStringStart", "IStringContent", "IStringEnd",
  "IRawStart", "IRawContent", "IRawEnd", "Escape", "CharLiteral",
  "LineComment", "BlockComment", "DocComment",
  "Definition", "DefName"
]

const identifier = /^[\w$¡-￿][\w$¡-￿]*$/

// Nodes that open a scope. Names declared directly inside one are visible
// anywhere inside it.
const scopeNodes = new Set([
  "CompilationUnit", "Block", "IndentedBlock", "TemplateBody", "EnumBody",
  "ClassDefinition", "TraitDefinition", "ObjectDefinition", "EnumDefinition",
  "DefDefinition", "GivenDefinition", "ExtensionDefinition", "TypeDefinition",
  "Lambda", "ForExpression", "CaseClause", "RefinementType", "Interpolation"
])

type Def = (node: SyntaxNode, type: string) => void

function child(node: SyntaxNode, name: string) {
  return node.getChild(name)
}

// The names a pattern binds, up to the token that ends it: the `=` of a val,
// the `<-` of a generator. A type ascription binds nothing.
function patternNames(node: SyntaxNode, def: Def, type: string) {
  for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
    if (ch.name == "Eq" || ch.name == "LeftArrow") return
    if (ch.name == "TypeAscription" || ch.name == "Modifier" || ch.name == "Annotation") continue
    if (ch.name == "Definition") def(ch, type)
    else patternNames(ch, def, type)
  }
}

// Each of these records the names a node declares in the scope it stands in.
// The walk doesn't look inside these nodes any further.
const gather: {[name: string]: (node: SyntaxNode, def: Def) => void} = {
  DefDefinition(node, def) {
    const name = child(node, "DefName")
    if (name) def(name, "function")
  },
  ClassDefinition(node, def) {
    const name = child(node, "Definition")
    if (name) def(name, "class")
  },
  TraitDefinition(node, def) { gather.ClassDefinition(node, def) },
  ObjectDefinition(node, def) {
    const name = child(node, "Definition")
    if (name) def(name, "namespace")
  },
  EnumDefinition(node, def) {
    gather.ClassDefinition(node, def)
  },
  EnumCase(node, def) {
    for (const name of node.getChildren("Definition")) def(name, "constant")
  },
  TypeDefinition(node, def) {
    const name = child(node, "Definition")
    if (name) def(name, "type")
  },
  GivenDefinition(node, def) {
    const name = child(node, "Definition")
    if (name) def(name, "variable")
  },
  ValDefinition(node, def) { patternNames(node, def, "variable") },
  VarDefinition(node, def) { patternNames(node, def, "variable") },
  Generator(node, def) { patternNames(node, def, "variable") },
  ForBinding(node, def) { patternNames(node, def, "variable") },
  // Extension methods are called from the scope around the extension.
  ExtensionDefinition(node, def) {
    const body = child(node, "TemplateBody")
    if (body) {
      for (const d of body.getChildren("DefDefinition")) gather.DefDefinition(d, def)
    } else {
      const d = child(node, "DefDefinition")
      if (d) gather.DefDefinition(d, def)
    }
  },
  Import(node, def) { importNames(node, def) },
  Export(node, def) { importNames(node, def) }
}

// `import scala.collection.mutable` makes `mutable` available, and
// `import a.{B, C => D}` makes `B` and `D` available.
function importNames(node: SyntaxNode, def: Def) {
  for (const path of node.getChildren("ImportPath")) {
    const last = path.lastChild
    if (!last) continue
    if (last.name == "ImportSelectors") {
      let pending: SyntaxNode | null = null
      for (let ch = last.firstChild; ch; ch = ch.nextSibling) {
        if (ch.name == "Identifier" || ch.name == "TypeName") pending = ch
        else if (ch.name == "," || ch.name == "}") {
          if (pending) def(pending, pending.name == "TypeName" ? "type" : "variable")
          pending = null
        }
      }
    } else if (last.name == "Identifier") {
      def(last, "namespace")
    } else if (last.name == "TypeName") {
      def(last, "type")
    }
  }
}

function definitionType(node: SyntaxNode) {
  const parent = node.parent?.name
  if (parent == "TypeParameters") return "type"
  if (parent == "ClassParameter") return "property"
  if (parent == "ClassDefinition" || parent == "TraitDefinition" || parent == "EnumDefinition") return "class"
  if (parent == "ObjectDefinition") return "namespace"
  return "variable"
}

const cache = new NodeWeakMap<readonly Completion[]>()

// The names declared directly in a scope: its own parameters, and the
// definitions among its statements. Nested scopes are skipped, apart from the
// name each one gives to the scope around it.
function getScope(doc: Text, scope: SyntaxNode): readonly Completion[] {
  const cached = cache.get(scope)
  if (cached) return cached
  const options: Completion[] = []
  const seen = new Set<string>()
  const def: Def = (node, type) => {
    const label = doc.sliceString(node.from, node.to)
    if (!label || seen.has(label)) return
    seen.add(label)
    options.push({label, type})
  }
  const walk = (node: SyntaxNode) => {
    for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
      const handler = gather[ch.name]
      if (handler) handler(ch, def)
      else if (scopeNodes.has(ch.name)) continue
      else if (ch.name == "Definition") def(ch, definitionType(ch))
      else if (ch.name != "TypeAscription") walk(ch)
    }
  }
  walk(scope)
  cache.set(scope, options)
  return options
}

/// Completes the names declared in the file that are in scope at the cursor.
export const localCompletionSource: CompletionSource = (context: CompletionContext): CompletionResult | null => {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1)
  if (dontComplete.indexOf(inner.name) > -1) return null
  const word = context.matchBefore(/[\w$¡-￿]*/)
  if (!word || (word.from == word.to && !context.explicit)) return null
  if (context.state.sliceDoc(word.from - 1, word.from) == ".") return null
  let options: Completion[] = []
  const seen = new Set<string>()
  for (let pos: SyntaxNode | null = inner; pos; pos = pos.parent) {
    if (!scopeNodes.has(pos.name)) continue
    for (const option of getScope(context.state.doc, pos)) {
      if (seen.has(option.label) || onlyAtCursor(context, option.label)) continue
      seen.add(option.label)
      options.push(option)
    }
  }
  return {options, from: word.from, validFor: identifier}
}

const globalCompletion = completeWords([...snippets, ...keywords, ...types, ...globals])
const methodCompletion = completeFromList(methods)

/// Completes keywords, snippets, and the standard library's common types and
/// functions. After a dot it offers the common collection and string methods
/// instead.
export const scalaCompletion: CompletionSource = ifNotIn(dontComplete, (context: CompletionContext) => {
  const word = context.matchBefore(/[\w$¡-￿]*/)
  if (word && context.state.sliceDoc(word.from - 1, word.from) == ".") return methodCompletion(context)
  return globalCompletion(context)
})
