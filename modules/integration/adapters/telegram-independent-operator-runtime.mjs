// Private pilot only: host-reviewed, already issued sessions, never browser credentials.
import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createHash,createHmac} from 'node:crypto';
import {verifyInitData} from '../../../src/modules/telegram/miniapp-auth.mjs';
import {creceCatalogChatApproved,creceCatalogStartUrl} from '../../../src/modules/telegram/native-crece-catalog-chat.mjs';
import {inspectCreceWalletHost} from './crece-wallet-host-preflight.mjs';
const deny=()=>{throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');};
const hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export async function readReviewedOperatorManifest(env){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL!=='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY'||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY??'')||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256??''))deny();
 const credentialMode=Boolean(env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL);
 if(credentialMode&&(env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL!=='I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY'||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY??'')))deny();
 const directory=join(homedir(),'.config','tala-telegram'),file=join(directory,credentialMode?'food-operator-roster.json':'food-operator-sessions.json'),uid=process.getuid?.();
 if(!uid)deny();
 const dir=await lstat(directory);if(!dir.isDirectory()||dir.isSymbolicLink()||dir.uid!==uid||(dir.mode&511)!==448||await realpath(directory)!==directory)deny();
 const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let data;
 try{
  const s=await fd.stat();if(!s.isFile()||s.uid!==uid||(s.mode&511)!==384||s.nlink!==1||s.size<1||s.size>32768)deny();
  const bytes=await fd.readFile(),after=await fd.stat();
  if(bytes.length!==s.size||s.mtimeMs!==after.mtimeMs||s.ctimeMs!==after.ctimeMs||createHash('sha256').update(bytes).digest('hex')!==env.TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256)deny();
  data=JSON.parse(bytes.toString('utf8'));
 }finally{await fd.close();}
 if(!Array.isArray(data)||data.length<1||data.length>20)deny();
 return {credentialMode,data};
}
export async function openReviewedFoodOperatorPort(env,config){
 const {credentialMode,data}=await readReviewedOperatorManifest(env);
 if(credentialMode)return createReviewedOperatorLoginPort(env,config,data);
 // Crece requires current credential-mode MFA, not imported operator sessions.
 if(config.creceOwnerGateway!==undefined||env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==undefined)deny();
 const entries=new Map(),tokens=new Set(),now=Date.now();
 for(const e of data){
  if(!e||typeof e!=='object'||!['merchant','driver'].includes(e.role)||typeof e.telegramId!=='string'||!config.allowed.has(e.telegramId)||entries.has(e.telegramId)||!hex.test(e.sessionToken??'')||!/^[A-Za-z0-9_-]{43}$/.test(e.m4SessionToken??'')||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now||e.expiresAt>now+43200000||tokens.has(e.sessionToken)||tokens.has(e.m4SessionToken))deny();
  const fields=['telegramId','role','sessionToken','m4SessionToken','expiresAt',...(e.role==='merchant'?['storeId','branchId']:[])];
  if(Object.keys(e).length!==fields.length||Object.keys(e).some(k=>!fields.includes(k))||e.role==='merchant'&&(!uuid.test(e.storeId??'')||!uuid.test(e.branchId??'')))deny();
  tokens.add(e.sessionToken);tokens.add(e.m4SessionToken);entries.set(e.telegramId,Object.freeze(e));
 }
 const subjectKey=Buffer.from(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY,'hex'),c={...config,subjectKey};
 const {readTelegramIndependentOperatorLab,runTelegramIndependentFoodOperatorLab}=await import('./telegram-operator-lab.ts');
 const {requireLabOperatorMfa}=await import('../../users/src/auth.ts');
 const requireMfa=proof=>requireLabOperatorMfa(c.usersPool,{sessionToken:proof.m4SessionToken,secret:c.usersPasswordPepper,role:proof.role==='merchant'?'merchant':'courier'});
 const resolve=(initData,role)=>{
  const user=verifyInitData(initData,{token:config.botToken,allowed:config.allowed}),e=entries.get(String(user.id));
  if(!e||e.role!==role||e.expiresAt<=Date.now())return deny();
  return {user,proof:{initData,role,sessionToken:e.sessionToken,m4SessionToken:e.m4SessionToken,...(role==='merchant'?{storeId:e.storeId,branchId:e.branchId}:{})}};
 };
 return Object.freeze({photoEnabled:Boolean(config.photoRoot&&env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL==='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY'&&env.TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL==='I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY'&&env.TALA_TELEGRAM_MEDIA_APPROVAL==='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'),async authorize(initData,role){
  try{const {proof}=resolve(initData,role);await requireMfa(proof);await readTelegramIndependentOperatorLab(c,proof);return true;}catch{return false;}
 },async run(initData,payload){
  const {proof,user}=resolve(initData,payload.role);await requireMfa(proof);
  const {initData:ignored,role,deliveryTarget,...input}=payload;
  if(input.action==='delivery-advance')input.target=deliveryTarget;
  const digest=createHmac('sha256',subjectKey).update(JSON.stringify([String(user.id),role,Object.entries(input).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');
  input.operationId=digest.slice(0,8)+'-'+digest.slice(8,12)+'-4'+digest.slice(13,16)+'-8'+digest.slice(17,20)+'-'+digest.slice(20,32);
  return runTelegramIndependentFoodOperatorLab(c,proof,input);
 }});
}

/** Credential mode: the host reviews a non-secret roster, not session tokens.
 * M4 credentials authenticate only the existing identity. No new link or role. */
export async function createReviewedOperatorLoginPort(env,config,data){
 const enrollmentEnabled=env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL==='I_APPROVE_REVIEWED_EXISTING_OPERATOR_LINK_ONLY';
 const guard=()=>{if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL!=='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY'||env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL!=='I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY'||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY??'')||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY??''))deny();};
 guard();

 const entries=validateReviewedOperatorRoster(env,config.allowed,data),sessions=new Map(),attempts=new Map(),busy=new Set();
 await inspectReviewedOperatorRoster(env,config,data);
 const subjectKey=Buffer.from(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY,'hex'),c={...config,subjectKey},totpSecret=Buffer.from(env.TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY,'hex');
 const {loginLabUser,logoutLabSession,requireLabOperatorMfa}=await import('../../users/src/auth.ts');
 const requireMfa=proof=>requireLabOperatorMfa(c.usersPool,{sessionToken:proof.m4SessionToken,secret:c.usersPasswordPepper,role:proof.role==='merchant'?'merchant':'courier'});
 const {newSessionToken,tokenHash}=await import('../../../src/modules/orders/lab-auth.ts');
 const {canonicalEmail}=await import('../../users/src/domain.ts');
 const {readTelegramIndependentOperatorLab,runTelegramIndependentFoodOperatorLab,linkTelegramIndependentOperatorLab}=await import('./telegram-operator-lab.ts');
 const {requireTelegramRoleConsentLab}=await import('./telegram-account-onboarding-lab.ts');
 for(const [pool,name] of [[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.integrationPool,'tala_integration_v2_test']]){
  const d=(await pool.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];if(d?.db!==name||d.local!==true)deny();
 }
 const subject=(initData,role)=>{guard();const user=verifyInitData(initData,{token:c.botToken,allowed:c.allowed}),key=String(user.id),entry=entries.get(key);if(!entry||entry.role!==role)deny();return {key,entry,digest:createHash('sha256').update(initData).digest('hex')};};
 const revoke=async(key)=>{const s=sessions.get(key);sessions.delete(key);if(!s)return;clearTimeout(s.timer);const results=await Promise.allSettled([c.ordersPool.query('DELETE FROM tala_core_v2.sessions WHERE token_hash=$1',[tokenHash(s.sessionToken)]),logoutLabSession(c.usersPool,{sessionToken:s.m4SessionToken,secret:c.usersPasswordPepper})]);if(results.some(r=>r.status==='rejected')){console.error('TELEGRAM_OPERATOR_SESSION_REVOCATION_FAILED');deny();}};
 const proofFor=(initData,role)=>{const {key,entry,digest}=subject(initData,role),s=sessions.get(key);if(!s||s.digest!==digest||s.expires<=Date.now())deny();return {key,proof:{initData,role,sessionToken:s.sessionToken,m4SessionToken:s.m4SessionToken,...(role==='merchant'?{storeId:entry.storeId,branchId:entry.branchId}:{})}};};
 // Host-only optional capability. Never export the M4 token to the browser or bot.
 // Only short-lived credential-mode sessions may execute Crece owner operations.
 const creceApproval='I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY';
 let creceOwner;
 // A host must have attached the already verified TEST M3 pool at startup.
 // Recheck the flags on every action; approval alone cannot attach a pool.
 const creceWalletEnabled=()=>{
  try{guard();return config.creceWalletAttached===true&&Boolean(config.financePool&&config.creceOwnerGateway)&&inspectCreceWalletHost(env).configurationValid;}
  catch{return false;}
 };
 if(config.creceOwnerGateway!==undefined||env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==undefined){
  if(!config.creceOwnerGateway||env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==creceApproval)deny();
  const {createCreceOwnerBridgeLab}=await import('./crece-owner-bridge-lab.ts');
  const bridge=createCreceOwnerBridgeLab(config.creceOwnerGateway,async initData=>{
   if(env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==creceApproval)deny();
   const {key,proof}=proofFor(initData,'merchant');
   const actor=await requireMfa(proof);
   const scope=await readTelegramIndependentOperatorLab(c,proof);
   const current=proofFor(initData,'merchant').proof;
   if(scope.role!=='merchant'||scope.storeId!==proof.storeId||scope.branchId!==proof.branchId||actor.userId!==entries.get(key)?.m4UserId||current.m4SessionToken!==proof.m4SessionToken||current.sessionToken!==proof.sessionToken)deny();
   return {role:'merchant',sessionToken:proof.m4SessionToken,storeId:scope.storeId};
  },env);
  creceOwner=async(initData,action,payload)=>{
   if(env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==creceApproval)deny();
   switch(action){
    case 'status':return bridge.status(initData,payload);
    case 'submit':return bridge.submit(initData,payload);
    case 'request-assistance':return bridge.requestAssistance(initData,payload);
    case 'list-assistance':return bridge.listAssistance(initData,payload);
    case 'marketing-preference':return bridge.updateMarketingPreference(initData,payload);
    case 'assistance-timeline':return bridge.assistanceTimeline(initData,payload);
    case 'respond-assistance':return bridge.respondAssistance(initData,payload);
    case 'respond-remediation':return bridge.respondRemediation(initData,payload);
    case 'branch-overview':{
     const result=await bridge.branchOverview(initData,payload);
     return {...result,walletAvailable:creceWalletEnabled()};
    }
    case 'branch-wallet':{
     if(!creceWalletEnabled())return deny();
     const result=await bridge.branchWallet(initData,payload);
     if(!creceWalletEnabled())return deny();
     return result;
    }
    case 'catalog-details':return bridge.catalogDetails(initData,payload);
    case 'catalog-price':return bridge.catalogPrice(initData,payload);
    case 'catalog-stock':return bridge.catalogStock(initData,payload);
    case 'branch-stock':return bridge.branchStock(initData,payload);
    case 'branch-stock-adjust':return bridge.adjustBranchStock(initData,payload);
    case 'branch-schedule':return bridge.branchSchedule(initData,payload);
    case 'branch-schedule-save':return bridge.saveBranchSchedule(initData,payload);
    case 'branch-active':return bridge.changeBranchActive(initData,payload);
    case 'branch-closures':return bridge.branchClosures(initData,payload);
    case 'branch-closure-create':return bridge.createBranchClosure(initData,payload);
    case 'branch-closure-cancel':return bridge.cancelBranchClosure(initData,payload);
    case 'owner-profile':{
     const result=await bridge.profile(initData,payload);
     const publication=result.isolatedPublication;
     if(!publication?.current||!publication.activePublicationId||!config.creceCatalogBotUsername||!creceCatalogChatApproved(env))return result;
     return {...result,isolatedPublication:{...publication,startUrl:creceCatalogStartUrl(config.creceCatalogBotUsername,publication.activePublicationId)}};
    }
    case 'public-catalog-preview':return bridge.publicCatalogPreview(initData,payload);
    case 'branch-report':return bridge.branchReport(initData,payload);
    case 'owner-profile-save':return bridge.saveProfile(initData,payload);
    case 'catalog-publish':return bridge.publishCatalog(initData,payload);
    case 'catalog-revoke':return bridge.revokeCatalog(initData,payload);
    default:return deny();
   }
  };
 }
 return Object.freeze({...(creceOwner?{runCreceOwner:creceOwner,creceWalletEnabled}:{}),photoEnabled:Boolean(c.photoRoot&&env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL==='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY'&&env.TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL==='I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY'&&env.TALA_TELEGRAM_MEDIA_APPROVAL==='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'),
  async canLogin(initData,role){try{subject(initData,role);await requireTelegramRoleConsentLab(c,initData,role);return true;}catch{return false;}},
  async canEnroll(initData,role){try{const {entry}=subject(initData,role);if(!enrollmentEnabled||entry.enrollmentAllowed!==true)return false;await requireTelegramRoleConsentLab(c,initData,role);return true;}catch{return false;}},
  async login(initData,role,input,enroll=false){
   const {key,entry,digest}=subject(initData,role);await requireTelegramRoleConsentLab(c,initData,role);
   if(enroll!==false&&(enroll!==true||!enrollmentEnabled||entry.enrollmentAllowed!==true))deny();
   if(typeof input.email!=='string'||input.email.length>254||typeof input.password!=='string'||!input.password||Buffer.byteLength(input.password)>256||typeof input.totpCode!=='string'||!(/^[0-9]{6}$/.test(input.totpCode)))deny();
   const now=Date.now(),prior=attempts.get(key);if(busy.has(key))throw Error('TELEGRAM_OPERATOR_BUSY');
   const n=prior&&prior.until>now?prior.count:0;if(n>=5)throw Error('TELEGRAM_OPERATOR_RATE_LIMIT');attempts.set(key,{count:n+1,until:prior&&prior.until>now?prior.until:now+600000});
   busy.add(key);let m4SessionToken,sessionToken;
   try{
    // Never submit credentials for another M4 account to its password verifier.
    // The reviewed roster identity is the only allowed authentication target.
    const expected=await c.usersPool.query('SELECT email_normalized FROM tala_users_v2.accounts WHERE id=$1 AND status=\'active\'',[entry.m4UserId]);
    if(expected.rowCount!==1||canonicalEmail(input.email)!==expected.rows[0].email_normalized)deny();
    await revoke(key);
    const login=await loginLabUser(c.usersPool,{email:expected.rows[0].email_normalized,password:input.password,totpCode:input.totpCode,totpSecret,secret:c.usersPasswordPepper,operatorScope:{accountId:entry.m4UserId,role:role==='merchant'?'merchant':'courier'}});m4SessionToken=login.sessionToken;
    const actor=await requireMfa({m4SessionToken,role});
    if(actor.userId!==entry.m4UserId)deny();
    const sql=role==='merchant'?"SELECT l.m1_merchant_id AS account_id FROM tala_integration_v2.merchant_identity_links l WHERE l.m4_user_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.merchant_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)":"SELECT l.m1_driver_id AS account_id FROM tala_integration_v2.driver_identity_links l WHERE l.m4_user_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.driver_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)";
    const linked=(await c.integrationPool.query(sql,[actor.userId])).rows;if(linked.length!==1||!uuid.test(linked[0].account_id))deny();
    // Only derive a short-lived M1 session for the existing, non-revoked domain link.
    // Atomic short-lived grant: no temporary 24-hour token if the process dies.
    sessionToken=newSessionToken();
    await c.ordersPool.query("INSERT INTO tala_core_v2.sessions(token_hash,account_id,expires_at) VALUES($1,$2::uuid,clock_timestamp()+interval '5 minutes')",[tokenHash(sessionToken),linked[0].account_id]);
    const proof={initData,role,sessionToken,m4SessionToken,...(role==='merchant'?{storeId:entry.storeId,branchId:entry.branchId}:{})};
    // Only explicit, host-reviewed enrollment can create the Telegram association.
    // The existing adapter checks both domain sessions, consent, scope and revocation.
    if(enroll)await linkTelegramIndependentOperatorLab(c,proof);
    else await readTelegramIndependentOperatorLab(c,proof);
    const timer=setTimeout(()=>void revoke(key).catch(()=>{}),300000);timer.unref?.();
    sessions.set(key,{sessionToken,m4SessionToken,digest,expires:Date.now()+300000,timer});attempts.delete(key);
    return {authenticated:true,testOnly:true,commercialReady:false};
   }catch{if(sessionToken)await c.ordersPool.query('DELETE FROM tala_core_v2.sessions WHERE token_hash=$1',[tokenHash(sessionToken)]).catch(()=>{});if(m4SessionToken)await logoutLabSession(c.usersPool,{sessionToken:m4SessionToken,secret:c.usersPasswordPepper}).catch(()=>{});deny();}finally{busy.delete(key);}
  },
  async logout(initData,role){const {key}=subject(initData,role);await revoke(key);return {authenticated:false,testOnly:true,commercialReady:false};},
  async authorize(initData,role){try{const {proof}=proofFor(initData,role);await requireMfa(proof);await readTelegramIndependentOperatorLab(c,proof);return true;}catch{return false;}},
  async run(initData,payload){const {key,proof}=proofFor(initData,payload.role);await requireMfa(proof);const {initData:ignored,role,deliveryTarget,...input}=payload;if(input.action==='delivery-advance')input.target=deliveryTarget;const digest=createHmac('sha256',subjectKey).update(JSON.stringify([key,role,Object.entries(input).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');input.operationId=digest.slice(0,8)+'-'+digest.slice(8,12)+'-4'+digest.slice(13,16)+'-8'+digest.slice(17,20)+'-'+digest.slice(20,32);return runTelegramIndependentFoodOperatorLab(c,proof,input);},
  async close(){await Promise.allSettled([...sessions.keys()].map(revoke));}
 });
}

/** Validate roster shape and identity scope without issuing sessions or mutating DBs. */
export function validateReviewedOperatorRoster(env,allowed,data){
 const enrollmentEnabled=env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL==='I_APPROVE_REVIEWED_EXISTING_OPERATOR_LINK_ONLY';
 if(env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL&&!enrollmentEnabled)deny();
 if(!(allowed instanceof Set)||allowed.size<1||allowed.size>20)deny();
 if(!Array.isArray(data)||data.length<1||data.length>20)deny();
 const entries=new Map(),actors=new Set();
 for(const e of data){
  if(!e||typeof e!=='object'||!['merchant','driver'].includes(e.role)||typeof e.telegramId!=='string'||!allowed.has(e.telegramId)||entries.has(e.telegramId)||!uuid.test(e.m4UserId??'')||actors.has(e.m4UserId))deny();
  const fields=['telegramId','role','m4UserId',...(e.role==='merchant'?['storeId','branchId']:[]),...(Object.hasOwn(e,'enrollmentAllowed')?['enrollmentAllowed']:[])];
  if(Object.hasOwn(e,'enrollmentAllowed')&&(e.enrollmentAllowed!==true||!enrollmentEnabled))deny();
  if(Object.keys(e).length!==fields.length||Object.keys(e).some(k=>!fields.includes(k))||e.role==='merchant'&&(!uuid.test(e.storeId??'')||!uuid.test(e.branchId??'')))deny();
  entries.set(e.telegramId,Object.freeze({...e}));actors.add(e.m4UserId);
 }

 return entries;
}
export async function inspectReviewedOperatorRoster(env,config,data){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL!=='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY'||env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL!=='I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY'||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY??'')||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY??'')||!(/^[1-9][0-9]{4,15}:[A-Za-z0-9_-]{20,100}$/.test(config.botToken??'')))deny();
 const entries=validateReviewedOperatorRoster(env,config.allowed,data),botId=config.botToken.split(':')[0],key=Buffer.from(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY,'hex');
 for(const [pool,name] of [[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.integrationPool,'tala_integration_v2_test']]){
  const d=(await pool.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];if(d?.db!==name||d.local!==true)deny();
 }
 const summary={operators:entries.size,merchants:0,drivers:0,linked:0,pendingEnrollment:0};
 for(const e of entries.values()){
  const role=e.role==='merchant'?'merchant':'courier';
  const a=await config.usersPool.query("SELECT 1 FROM tala_users_v2.accounts a JOIN tala_users_v2.account_roles r ON r.account_id=a.id WHERE a.id=$1 AND a.status='active' AND r.role=$2",[e.m4UserId,role]);
  if(a.rowCount!==1)deny();
  const sql=e.role==='merchant'?"SELECT l.m1_merchant_id AS account_id FROM tala_integration_v2.merchant_identity_links l WHERE l.m4_user_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.merchant_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)":"SELECT l.m1_driver_id AS account_id FROM tala_integration_v2.driver_identity_links l WHERE l.m4_user_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.driver_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)";
  const links=(await config.integrationPool.query(sql,[e.m4UserId])).rows;if(links.length!==1||!uuid.test(links[0].account_id))deny();const m1=links[0].account_id;
  if(e.role==='merchant'){
   summary.merchants++;
   const store=await config.restaurantsPool.query("SELECT 1 FROM tala_restaurants_v2.stores s JOIN tala_restaurants_v2.branches b ON b.store_id=s.id JOIN tala_restaurants_v2.store_staff f ON f.store_id=s.id AND f.actor_id=$1 AND f.role IN ('owner','manager','editor') WHERE s.id=$2 AND b.id=$3 AND s.owner_id=$1",[e.m4UserId,e.storeId,e.branchId]);if(store.rowCount!==1)deny();
   const map=(await config.integrationPool.query("SELECT m1_restaurant_id FROM tala_integration_v2.branch_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2",[e.storeId,e.branchId])).rows;if(map.length!==1)deny();
   const member=await config.ordersPool.query("SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.restaurant_memberships m ON m.member_id=a.id JOIN tala_core_v2.restaurants r ON r.id=m.restaurant_id WHERE a.id=$1 AND a.role='merchant' AND a.is_active AND m.is_active AND r.id=$2",[m1,map[0].m1_restaurant_id]);if(member.rowCount!==1)deny();
  }else{
   summary.drivers++;
   const driver=await config.ordersPool.query("SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.driver_profiles p ON p.account_id=a.id WHERE a.id=$1 AND a.role='driver' AND a.is_active AND p.approved",[m1]);if(driver.rowCount!==1)deny();
  }
  const hash=createHmac('sha256',key).update('telegram-operator:v1:'+botId+':'+e.telegramId).digest('hex');
  const records=(await config.integrationPool.query("SELECT l.m1_account_id,l.role,EXISTS(SELECT 1 FROM tala_integration_v2.telegram_operator_revocations r WHERE r.bot_id=$1::bigint AND r.subject_hash=$2) AS revoked FROM tala_integration_v2.telegram_operator_links l WHERE l.bot_id=$1::bigint AND l.subject_hash=$2",[botId,hash])).rows;
  const revoked=await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.telegram_operator_revocations WHERE bot_id=$1::bigint AND subject_hash=$2",[botId,hash]);
  if(revoked.rowCount!==0||records.length>1)deny();
  if(records.length===1){if(records[0].revoked||records[0].m1_account_id!==m1||records[0].role!==e.role)deny();summary.linked++;}
  else{if(e.enrollmentAllowed!==true)deny();summary.pendingEnrollment++;}
 }
 return Object.freeze({...summary,status:'REVIEWED_ROSTER_SCOPE_MATCH',testOnly:true,commercialReady:false,sessionVerified:false});
}
