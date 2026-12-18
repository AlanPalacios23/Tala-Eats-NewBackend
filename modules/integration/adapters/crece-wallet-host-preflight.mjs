/** Configuration preflight only: no dispatch, session, DB connection or activation. */
export function inspectCreceWalletHost(env){
 const requested=env.TELEGRAM_CRECE_WALLET_APPROVAL!==undefined;
 if(!requested)return Object.freeze({requested:false,configurationValid:false,transportVerified:false,walletAvailable:false});
 const allowed=env.TELEGRAM_CRECE_WALLET_APPROVAL==='I_APPROVE_ISOLATED_CRECE_WALLET_READ_ONLY'
  &&env.NODE_ENV==='test'
  &&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'
  &&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'
  &&env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'
  &&env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false'
  &&env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY';
 if(!allowed)throw Error('TELEGRAM_CRECE_WALLET_CONFIG_DENIED');
 // The existing M3 pool must be supplied by the reviewed host in a later
 // integration. Never infer transport availability from configuration alone.
 return Object.freeze({requested:true,configurationValid:true,transportVerified:false,walletAvailable:false});
}
