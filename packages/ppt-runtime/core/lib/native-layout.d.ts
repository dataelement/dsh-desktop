import type { NativeProfile, NativeSlot, NativeReplacement } from './native-pptx.js';
export interface TemplateCard { version: 1; source_sha256: string; pages: { source_slide: number; design_logic: string; rule: 'text-rows-v1' | 'strict-only'; rows: string[][]; area?: number[]; candidate_id?: string; layout_roles?: string[]; fixed_sample_data?: boolean }[] }
export interface NativeLayoutPatch { elementId: string; before: number[]; bounds: number[]; rule: string; freezeAutoHeight: boolean }
export declare function textExtent(slot: NativeSlot, text: string): { height: number; width: number; lines: number };
export declare function validateTemplateCard(profile: NativeProfile, input: unknown): TemplateCard;
export declare function planAdaptiveLayout(page: NativeProfile['pages'][number], replacements: NativeReplacement[], card?: TemplateCard['pages'][number]): NativeLayoutPatch[];
export declare function discoverTemplateRegions(profile: NativeProfile): {id:string;rows:string[][];area:number[]}[][];
