import type { th } from "./th";

/** The Thai dictionary's shape with every text widened to string: English must fill exactly this. */
export type Widen<T> = {
  -readonly [K in keyof T]: T[K] extends string ? string : T[K] extends readonly string[] ? readonly string[] : Widen<T[K]>;
};

export type Dict = Widen<typeof th>;

/** "a.b.c" for every plain-text leaf (lists such as help steps are read from the dict directly). */
type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : T[K] extends readonly string[] ? never : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type TKey = Leaves<Dict>;

export type Vars = Record<string, string | number>;

/** t("report.done.title", { province: "ระยอง" }) → the text with {province} filled in. */
export type T = (key: TKey, vars?: Vars) => string;
