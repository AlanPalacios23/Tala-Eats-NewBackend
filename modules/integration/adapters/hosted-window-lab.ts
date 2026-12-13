/** Stripe Checkout requires >=30 minutes. No remote operation here. */
export function hostedWindowEnabled(){
 return process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL==='I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY'&&process.env.TALA_HOSTED_WINDOW_APPROVAL==='I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY';
}
export const HOSTED_HOLD_SECONDS=2400;
export function hostedExpiryFromHold(expiresAt:string,now=Date.now()){
 const hold=Math.floor(Date.parse(expiresAt)/1000),seconds=Math.floor(now/1000);
 // Preserve a five minute buffer for terminal verification. Never extend a
 // previously issued deadline or create a session too near the provider minimum.
 const expires=hold-300;
 if(!Number.isSafeInteger(hold)||!Number.isSafeInteger(seconds)||expires-seconds<1860||expires-seconds>86400)throw Error('M13_HOSTED_WINDOW_INSUFFICIENT');
 return expires;
}
