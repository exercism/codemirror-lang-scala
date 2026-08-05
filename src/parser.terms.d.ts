// lezer-generator writes parser.terms.js next to the parser it generates. Only
// the terms the external tokenizers and the context tracker need are declared
// here; the rest of the file is the parser's own business.
export declare const spaces: number
export declare const newline: number
export declare const LineComment: number
export declare const BlockComment: number
export declare const DocComment: number
export declare const indent: number
export declare const dedent: number
export declare const insertSemi: number
export declare const noSemi: number
export declare const Operator: number
export declare const identifier: number
export declare const capitalIdentifier: number
export declare const BacktickName: number
export declare const InterpolatorName: number
export declare const CharLiteral: number
export declare const SymbolLiteral: number
export declare const Quote: number
export declare const Splice: number
export declare const StringStart: number
export declare const StringContent: number
export declare const StringEnd: number
export declare const RawStart: number
export declare const RawContent: number
export declare const RawEnd: number
export declare const IStringStart: number
export declare const IStringContent: number
export declare const IStringEnd: number
export declare const IRawStart: number
export declare const IRawContent: number
export declare const IRawEnd: number
export declare const Escape: number
export declare const InterpolationVar: number
export declare const InterpolationOpen: number
