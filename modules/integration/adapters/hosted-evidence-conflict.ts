/** Contradictory provider evidence must never authorize expiry or settlement.
 * This classifier does not authenticate an event or authorize any mutation.
 */
export function hasHostedEvidenceConflict(kinds:Iterable<string>):boolean{
 const seen=new Set(kinds);
 return seen.has('checkout.session.expired')&&
  (seen.has('checkout.session.completed')||seen.has('payment_intent.succeeded'));
}
