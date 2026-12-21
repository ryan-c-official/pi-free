// @ts-nocheck
/**
 * Key identifier types, copied from pi-tui 0.82.1 dist/keys.d.ts.
 * Runtime code is untouched; this only keeps `type KeyId` imports working
 * without depending on the pi-tui package. All aliases are exported because
 * Node's type stripping (used by omp to load .ts extensions) rejects
 * unexported type declarations it has to reference.
 */
export type Letter = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m" | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z";
export type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
export type SymbolKey = "`" | "-" | "=" | "[" | "]" | "\\" | ";" | "'" | "," | "." | "/" | "!" | "@" | "#" | "$" | "%" | "^" | "&" | "*" | "(" | ")" | "_" | "+" | "|" | "~" | "{" | "}" | ":" | "<" | ">" | "?";
export type SpecialKey = "escape" | "esc" | "enter" | "return" | "tab" | "space" | "backspace" | "delete" | "insert" | "clear" | "home" | "end" | "pageUp" | "pageDown" | "up" | "down" | "left" | "right" | "f1" | "f2" | "f3" | "f4" | "f5" | "f6" | "f7" | "f8" | "f9" | "f10" | "f11" | "f12";
export type BaseKey = Letter | Digit | SymbolKey | SpecialKey;
export type ModifierName = "ctrl" | "shift" | "alt" | "super";
export type ModifiedKeyId<Key extends string, RemainingModifiers extends ModifierName = ModifierName> = {
	[M in RemainingModifiers]: `${M}+${Key}` | `${M}+${ModifiedKeyId<Key, Exclude<RemainingModifiers, M>>}`;
}[RemainingModifiers];

/** Union type of all valid key identifiers. */
export type KeyId = BaseKey | ModifiedKeyId<BaseKey>;
