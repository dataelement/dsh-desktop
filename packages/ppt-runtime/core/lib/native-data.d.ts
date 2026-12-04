import type { NativeProfile, NativeReplacement } from './native-pptx.js';
export interface NativeDataSeries { id:string;rule:'bar-series-v1';capacity:number;maxWidth:number;sourceScale:number;rows:{graphic:string;valueSlot:string;labelSlot:string;bounds:number[];original:{value:number;unit:string}}[] }
export interface NativeDataGraphics {series:NativeDataSeries[];sequenceGroups?:{rule:'sequence-labels-v1';labelSlots:string[];note:string}[];blocked?:string}
export interface NativeDataPatch {elementId:string;valueSlot:string;labelSlot:string;value:number;unit:string;before:number[];bounds:number[];rule:'bar-series-v1';outputPage?:number;scaleGroup:string;plotWidth:number}
export declare function nativeNumber(text:string): {value:number;unit:string}|undefined;
export declare function inspectDataGraphics(page:NativeProfile['pages'][number],canvas:NativeProfile['canvas']): NativeDataGraphics;
export declare function planDataGraphics(page:NativeProfile['pages'][number],replacements:NativeReplacement[],mode:'strict'|'adaptive',bindings?:NativeDataBinding[]): NativeDataPatch[];

export interface NativeDataBinding {series_id:string;unit:string;unit_element_id:string}
export declare function validateDataBindings(page:NativeProfile['pages'][number],replacements:NativeReplacement[],bindings:NativeDataBinding[]):void;
