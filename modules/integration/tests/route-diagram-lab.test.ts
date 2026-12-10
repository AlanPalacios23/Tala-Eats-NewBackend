import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRouteDiagram} from '../adapters/route-diagram-lab.js';
test('route diagram is relative, bounded and rejects invalid or degenerate geometry',()=>{
 const diagram=projectRouteDiagram([[-103.7,20.65],[-103.69,20.66],[-103.68,20.65]]);
 assert.ok(diagram);assert.equal(diagram.kind,'relative_route');assert.equal(diagram.notToScale,true);
 assert.ok(diagram.points.every(p=>p.every(n=>Number.isInteger(n)&&n>=10&&n<=90)));
 assert.doesNotMatch(JSON.stringify(diagram),/103\.7|20\.65/);
 assert.equal(projectRouteDiagram([[0,0],[0,0]]),null);
 assert.equal(projectRouteDiagram([[181,0],[0,0]]),null);
 assert.equal(projectRouteDiagram([[0,0],[0,90]]),null);
 const long=projectRouteDiagram(Array.from({length:2000},(_,i)=>[0,i/100000] as const));assert.ok(long);assert.ok(long.points.length<=65);
});
