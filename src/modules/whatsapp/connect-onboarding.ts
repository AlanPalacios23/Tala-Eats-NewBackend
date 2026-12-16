/** Stripe Connect test request shapes, no network or real accounts. */
const acct=/^acct_[A-Za-z0-9]{4,128}$/;
export function connectAccountLinkLab(accountId:string,origin:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_STRIPE_LAB_ONLY');
 const u=new URL(origin);
 if(!acct.test(accountId)||u.origin!==origin||u.protocol!=='https:'||u.username||u.password)throw Error('M13_CONNECT_LINK_INVALID');
 return {url:'https://api.stripe.com/v1/account_links',method:'POST' as const,body:new URLSearchParams({account:accountId,type:'account_onboarding',refresh_url:origin+'/connect/refresh',return_url:origin+'/connect/return'}).toString(),executable:false as const};
}
export function readConnectAccountLab(raw:unknown,expected:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_STRIPE_LAB_ONLY');
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M13_CONNECT_ACCOUNT_INVALID');
 const r=raw as Record<string,unknown>,cap=r.capabilities as Record<string,unknown>|undefined;
 if(!acct.test(expected)||r.id!==expected||r.object!=='account'||r.country!=='MX'||typeof r.payouts_enabled!=='boolean')throw Error('M13_CONNECT_ACCOUNT_INVALID');
 return {id:expected,country:'MX',transfersActive:cap?.transfers==='active',payoutsEnabled:r.payouts_enabled};
}
