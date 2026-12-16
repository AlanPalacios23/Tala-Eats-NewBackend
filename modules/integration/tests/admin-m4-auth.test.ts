import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import pg from 'pg';
import {createM4AdminAuthenticator,createM4AdminBrowserLogin} from '../src/admin-view-lab.js';
import {registerCredentialedPendingUser,loginLabUser,beginLabTotpEnrollment,confirmLabTotpEnrollment} from '../../users/src/auth.js';
import {issueLabEmailChallenge,verifyLabEmailChallenge} from '../../users/src/store.js';
import {totpCode} from '../../users/src/totp.js';
const url=process.env.USERS_CI_URL??'';
test('5I.3 admin uses existing M4 MFA staff session, denies customer and revoked token',{skip:!url.includes('/tala_users_v2_test'),timeout:120000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4}),secret=randomBytes(32),emailSecret=randomBytes(32),totpSecret=randomBytes(32);
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB',TALA_ADMIN_M4_APPROVAL:'I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 const email='admin-ux-'+randomUUID()+'@example.test',password='ClaveDemo!2026-Tala-Admin',key=()=>randomUUID();
 const req=(token:string)=>({headers:{authorization:'Basic '+Buffer.from('admin:'+token).toString('base64')}} as IncomingMessage);
 try{
  const created=await registerCredentialedPendingUser(pool,{email,displayName:'Admin UX LAB',password,secret,idempotencyKey:key()});
  const userId=created.user.id,challenge=await issueLabEmailChallenge(pool,{userId,secret:emailSecret});
  await verifyLabEmailChallenge(pool,{userId,actorId:userId,token:challenge.token,secret:emailSecret,expectedVersion:1,idempotencyKey:key()});
  const authenticate=createM4AdminAuthenticator(pool,secret),customer=await loginLabUser(pool,{email,password,secret});
  assert.equal(await authenticate(req(customer.sessionToken)),null);
  const enrollment=await beginLabTotpEnrollment(pool,{sessionToken:customer.sessionToken,secret,totpSecret,currentPassword:password});
  const frame=Math.floor(Date.now()/30000);
  await confirmLabTotpEnrollment(pool,{sessionToken:customer.sessionToken,secret,totpSecret,code:totpCode(enrollment.secretBase32,frame)});
  await pool.query("UPDATE tala_users_v2.account_roles SET role='staff' WHERE account_id=$1",[userId]);
  await assert.rejects(loginLabUser(pool,{email,password,secret}));
  const access=createM4AdminBrowserLogin(pool,secret,totpSecret);const sessionToken=await access.browserLogin.login({email,password,totpCode:totpCode(enrollment.secretBase32,frame+1)});const staff={sessionToken};const cookieReq={headers:{cookie:'tala_admin_lab='+sessionToken}} as IncomingMessage;assert.deepEqual(await access.authenticateHost(cookieReq),{canReadAdmin:true});assert.equal(await access.authenticateHost(req(sessionToken)),null);
  assert.deepEqual(await authenticate(req(staff.sessionToken)),{canReadAdmin:true});
  assert.equal(await authenticate(req(customer.sessionToken)),null);
  delete process.env.TALA_ADMIN_M4_APPROVAL;assert.equal(await authenticate(req(staff.sessionToken)),null);process.env.TALA_ADMIN_M4_APPROVAL=flags.TALA_ADMIN_M4_APPROVAL;
  await access.browserLogin.logout(staff.sessionToken);assert.equal(await authenticate(req(staff.sessionToken)),null);assert.equal(await access.authenticateHost(cookieReq),null);
 }finally{await pool.end();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
