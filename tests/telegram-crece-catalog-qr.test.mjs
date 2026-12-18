import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {encodeCreceCatalogQr} from '../src/modules/telegram/crece-catalog-qr.mjs';
const fixtures=[
 ['https://t.me/TalaEatsTestBot?start=c1_ERERERERQRGBEREREREREQ','927a1668faf6a6ac8c30a446f5f68412c79c88190aff65436ff2578ede46b761'],
 ['https://t.me/A'+'x'.repeat(31)+'?start=c1_IiIiIiIiQiKCIiIiIiIiIg','2a236c56b3cc952300de2644574031caceb51ae98f0cffb08b93153215af647d']
];
test('Crece catalog QR has stable 37-module matrices and bounded known TEST destinations',()=>{
 for(const [url,expected] of fixtures){
  const matrix=encodeCreceCatalogQr(url);
  assert.equal(matrix.length,37);assert.ok(matrix.every(row=>row.length===37&&row.every(v=>typeof v==='boolean')));
  const hash=createHash('sha256').update(matrix.map(row=>row.map(v=>v?'1':'0').join('')).join('\n')).digest('hex');
  assert.equal(hash,expected);
  for(const [x,y] of [[0,0],[30,0],[0,30]])for(let dy=0;dy<7;dy++)for(let dx=0;dx<7;dx++)assert.equal(matrix[y+dy][x+dx],dx===0||dx===6||dy===0||dy===6||(dx>=2&&dx<=4&&dy>=2&&dy<=4));
 }
 for(const bad of ['https://example.com','https://t.me/TalaEatsTestBot?start=t1_ERERERERQRGBEREREREREQ',fixtures[0][0]+'&token=x',fixtures[0][0]+'/extra',fixtures[0][0]+'\n','https://t.me/A?start=c1_ERERERERQRGBEREREREREQ'])assert.throws(()=>encodeCreceCatalogQr(bad),/CRECE_QR_INPUT_INVALID/);
});
