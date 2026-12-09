// First-party Telegram Mini App initData authentication. No account linking or role grants.
import {createHmac,timingSafeEqual} from 'node:crypto';
export function verifyInitData(raw,{token,allowed,now=Date.now()}){
 const deny=()=>{throw Error('TELEGRAM_MINIAPP_UNAUTHORIZED');};
 if(typeof raw!=='string'||raw.length<1||raw.length>8192||typeof token!=='string'||!token||!(allowed instanceof Set)||!Number.isFinite(now))return deny();
 const fields=new Map();
 for(const [k,v] of new URLSearchParams(raw)){
  if(!/^[a-z_]{1,32}$/.test(k)||fields.has(k)||/[\r\n\0]/.test(v))return deny();
  fields.set(k,v);
 }
 const hash=fields.get('hash');if(!/^[a-f0-9]{64}$/.test(hash??''))return deny();
 fields.delete('hash');
 const check=[...fields].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const expected=createHmac('sha256',secret).update(check).digest();
 if(!timingSafeEqual(expected,Buffer.from(hash,'hex')))return deny();
 const date=fields.get('auth_date');
 if(!/^\d{1,12}$/.test(date??''))return deny();
 const age=now/1000-Number(date);if(age< -30||age>300)return deny();
 let user;try{user=JSON.parse(fields.get('user')??'null');}catch{return deny();}
 if(!user||!Number.isSafeInteger(user.id)||user.id<1||user.is_bot===true||!allowed.has(String(user.id)))return deny();
 return Object.freeze({id:user.id});
}
export const spaces=Object.freeze(['customer','merchant','driver']);
export function miniAppConfig(env){
 const raw=env.TELEGRAM_MINIAPP_URL;if(!raw)return null;
 let url;try{url=new URL(raw);}catch{throw Error('TELEGRAM_MINIAPP_CONFIG');}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/telegram/'||url.port)throw Error('TELEGRAM_MINIAPP_CONFIG');
 const port=Number(env.TELEGRAM_MINIAPP_PORT??18288);
 if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('TELEGRAM_MINIAPP_CONFIG');
 return {url:url.href,port};
}
export function miniAppButton(config,space){
 if(!config||!spaces.includes(space))return null;
 const url=new URL(config.url);url.searchParams.set('space',space);
 return {inline_keyboard:[[{text:({customer:'Mi carrito y pedidos',merchant:'Mi restaurante',driver:'Mis entregas'})[space],web_app:{url:url.href}}]]};
}
