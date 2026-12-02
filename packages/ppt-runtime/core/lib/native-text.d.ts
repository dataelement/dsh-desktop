import type { NativeSlot } from './native-pptx.js';
export declare function nativeTextLines(slot:NativeSlot,text:string): string[][]|undefined;
export declare function nativeTextExtent(slot:NativeSlot,text:string): {height:number;width:number;lines:number};
export declare function applyNativeTextFlow(body:Element,slot:NativeSlot,text:string): {paragraph:number;lines:number;rule:'word-wrap-v1'}[];
export declare function fitNativeText(slot:NativeSlot,text:string): NativeSlot|undefined;
export declare function applyNativeTypography(body:Element,slot:NativeSlot): void;
