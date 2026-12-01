// The design file (design.json) as types: what sdk/engine_core.c reads. Unknown keys are allowed (the
// engine ignores them), so nothing a newer Studio or a hand edit adds is lost on the way through.
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type JsonObject = { [k: string]: Json };
export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** a "when" rule: while `if` holds, these values replace the widget's own */
export type Rule = {
  if?: string;
  x?: number; y?: number; w?: number; h?: number; border_w?: number;
  bg?: string; color?: string; border_color?: string; text?: string; hidden?: number; blink_ms?: number;
  [k: string]: unknown;
};

export type Widget = {
  type?: string; id?: string;
  x?: number; y?: number; w?: number; h?: number; align?: string;
  text?: string; font?: string; size?: number; text_align?: string; color?: string;
  bg?: string; bg_opa?: number; radius?: number; border_w?: number; border_color?: string; border_opa?: number; pressed_bg?: string;
  src?: string; on_click?: string; ext_click?: number;
  hidden?: number; blink_ms?: number; typing_ms?: number; typing_repeat_ms?: number;
  chars?: string; speed?: number; density?: number; trail?: number;
  when?: Rule[]; children?: Widget[];
  [k: string]: unknown;
};

export type Page = { id: string; title?: string; bg?: string; font?: string; show_on?: string; timeout_ms?: number; widgets: Widget[]; [k: string]: unknown };
export type Bands = { colors?: string[]; names_th?: string[]; names_en?: string[]; limits?: number[]; [k: string]: unknown };
export type Design = {
  abi?: number; name?: string; version?: string; author?: string; title?: string;
  screen?: { w: number; h: number }; palette?: Record<string, string>; bands?: Bands;
  pages: Page[];
  [k: string]: unknown;
};
