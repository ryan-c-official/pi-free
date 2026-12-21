// @ts-nocheck
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export type CommandContext = Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1];
export type FieldEditor =
  | { kind: "text"; value: string; placeholder?: string }
  | { kind: "choice"; value: string; choices: Array<{ value: string; label: string }> };
export type DetailField = { label: string; value: string; source?: string; hint?: string; action?: string; editor?: FieldEditor };
export type DetailSection = { title: string; fields?: DetailField[]; lines?: string[] };
export type SelectItem = {
  value: string; label: string; suffix?: string; description?: string;
  searchText?: string; tag?: string; details?: DetailSection[];
};
export type ProbeItem = SelectItem;
