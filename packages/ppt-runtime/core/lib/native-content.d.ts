export declare const NATIVE_CONTENT_REVISION: number;
export declare const NATIVE_RELATIONSHIPS: string[];
export interface NativeContentInput { task:string; facts:{id:string;quote:string;required:boolean;preserve:string[]}[]; page_plan:{page:number;conclusion:string;relationship:string;fact_ids:string[]}[] }
export interface NativeContentContract extends NativeContentInput {revision:number;material:string;materialSha256:string;userRequest?:string}
export interface NativeFactBinding {fact_id:string;element_ids:string[]}
export declare function buildContentContract(material:string,input:NativeContentInput):NativeContentContract;
export declare function validateContentFill(contract:NativeContentContract,pages:{replacements:{element_id:string;text:string}[];fact_bindings?:NativeFactBinding[]}[]):{materialSha256:string;coverage:{fact_id:string;page:number;element_ids:string[]}[];note:string};
export declare function inspectContentFill(contract:NativeContentContract,pages:Parameters<typeof validateContentFill>[1]):{issues:{page:number;code:string;detail:string;fact_id?:string;missing?:string[];element_ids?:string[]}[];coverage:ReturnType<typeof validateContentFill>["coverage"]};

export interface LockedMatrix { id:string; columns:string[]; rows:string[][] }
export interface LockedPage { page:number; title:string; relationship:string; blocks:{id:string;text:string}[]; series:LockedMatrix[] }
export interface LockedBindings { title:string; blocks:{id:string;element_id:string}[]; matrices:{id:string;table_id?:string;element_id?:string}[] }
export declare function buildLockedMother(material:string,task:string):NativeContentContract & {locked:LockedPage[]};
export declare function bindLockedPage(page:LockedPage,source:import('./native-pptx.js').NativeProfile['pages'][number],instance:import('./native-pptx.js').NativeFillPlan['pages'][number] & {locked_bindings:LockedBindings},mode:'strict'|'adaptive'):import('./native-pptx.js').NativeFillPlan['pages'][number];
