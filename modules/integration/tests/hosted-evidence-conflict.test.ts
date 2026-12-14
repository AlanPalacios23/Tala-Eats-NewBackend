import test from 'node:test';
import assert from 'node:assert/strict';
import {hasHostedEvidenceConflict} from '../adapters/hosted-evidence-conflict.js';
test('expiry conflicts with either successful payment event, independently of order and duplicates',()=>{
 const expiry='checkout.session.expired',completed='checkout.session.completed',paid='payment_intent.succeeded';
 for(const success of [completed,paid]){
  for(const kinds of [[expiry,success],[success,expiry],[expiry,expiry,success],[success,expiry,success]])assert.equal(hasHostedEvidenceConflict(kinds),true);
 }
 assert.equal(hasHostedEvidenceConflict([completed,paid,expiry]),true);
 for(const kinds of [[],[expiry],[expiry,expiry],[completed],[paid],[completed,paid],[paid,completed,paid]])assert.equal(hasHostedEvidenceConflict(kinds),false);
});
