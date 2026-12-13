import test from 'node:test';
import assert from 'node:assert/strict';
import {hostedExpiryFromHold} from '../adapters/hosted-window-lab.js';
test('hosted expiry preserves minimum provider window and five minute inventory buffer',()=>{
 const now=Date.UTC(2026,0,1),hold=(seconds:number)=>new Date(now+seconds*1000).toISOString();
 assert.equal(hostedExpiryFromHold(hold(2400),now),now/1000+2100);
 assert.throws(()=>hostedExpiryFromHold(hold(300),now),/WINDOW_INSUFFICIENT/);
 assert.throws(()=>hostedExpiryFromHold(hold(2159),now),/WINDOW_INSUFFICIENT/);
 assert.throws(()=>hostedExpiryFromHold('invalid',now),/WINDOW_INSUFFICIENT/);
 assert.equal(hostedExpiryFromHold(hold(2400),now+10000),now/1000+2100);
});
