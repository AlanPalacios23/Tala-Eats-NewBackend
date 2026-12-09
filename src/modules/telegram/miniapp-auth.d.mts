export function verifyInitData(raw:unknown,config:{token:string;allowed:Set<string>;now?:number}):Readonly<{id:number}>;
export const spaces:readonly string[];
export function miniAppConfig(env:Record<string,string|undefined>):{url:string;port:number}|null;
export function miniAppButton(config:{url:string;port:number}|null,space:string):{inline_keyboard:{text:string;web_app:{url:string}}[][]}|null;
