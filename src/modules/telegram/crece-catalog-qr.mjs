/** Bounded QR Model 2 version 5-L encoder for the existing private Crece URL.
 * No network, third-party assets, general-purpose QR inputs, or extra packages.
 * Version 5-L: 37 modules, 108 data codewords, one block of 26 ECC codewords.
 */
export function encodeCreceCatalogQr(url){
 if(typeof url!=='string'||url.trim()!==url||!/^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}\?start=c1_[A-Za-z0-9_-]{22}$/.test(url)||url.length>106)throw Error('CRECE_QR_INPUT_INVALID');
 const size=37,dataWords=108,eccWords=26,bits=[];
 const append=(v,n)=>{for(let i=n-1;i>=0;i--)bits.push((v>>>i)&1);};
 append(4,4);append(url.length,8);
 for(const c of url)append(c.charCodeAt(0),8);
 append(0,Math.min(4,dataWords*8-bits.length));
 while(bits.length%8)bits.push(0);
 const data=[];
 for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((n,x)=>n*2+x,0));
 while(data.length<dataWords)data.push((data.length-(bits.length/8))%2===0?236:17);
 // Reed-Solomon over GF(256), reduction polynomial x^8+x^4+x^3+x^2+1.
 const mult=(x,y)=>{let z=0;while(y){if(y&1)z^=x;y>>>=1;x=(x<<1)^((x>>>7)*285);}return z;};
 const gen=Array(eccWords).fill(0);gen[eccWords-1]=1;
 let root=1;
 for(let i=0;i<eccWords;i++){
  for(let j=0;j<eccWords;j++){gen[j]=mult(gen[j],root);if(j+1<eccWords)gen[j]^=gen[j+1];}
  root=mult(root,2);
 }
 const ecc=Array(eccWords).fill(0);
 for(const v of data){const f=v^ecc.shift();ecc.push(0);for(let i=0;i<eccWords;i++)ecc[i]^=mult(gen[i],f);}
 const words=[...data,...ecc],matrix=Array.from({length:size},()=>Array(size).fill(false)),reserved=Array.from({length:size},()=>Array(size).fill(false));
 const set=(x,y,v)=>{if(x>=0&&y>=0&&x<size&&y<size){matrix[y][x]=Boolean(v);reserved[y][x]=true;}};
 for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
 for(const [cx,cy] of [[3,3],[size-4,3],[3,size-4]])for(let y=-4;y<=4;y++)for(let x=-4;x<=4;x++){const d=Math.max(Math.abs(x),Math.abs(y));set(cx+x,cy+y,d!==2&&d!==4);}
 for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++)set(30+x,30+y,Math.max(Math.abs(x),Math.abs(y))!==1);
 function format(mask){
  const value=8|mask;let rem=value;
  for(let i=0;i<10;i++)rem=(rem<<1)^((rem>>>9)*0x537);
  const valueBits=((value<<10)|rem)^0x5412,b=i=>((valueBits>>>i)&1)!==0;
  for(let i=0;i<6;i++)set(8,i,b(i));set(8,7,b(6));set(8,8,b(7));set(7,8,b(8));
  for(let i=9;i<15;i++)set(14-i,8,b(i));
  for(let i=0;i<8;i++)set(size-1-i,8,b(i));
  for(let i=8;i<15;i++)set(8,size-15+i,b(i));set(8,size-8,true);
 }
 format(0);
 let index=0;
 for(let right=size-1;right>=1;right-=2){
  if(right===6)right=5;
  for(let i=0;i<size;i++){
   const y=((right+1)&2)===0?size-1-i:i;
   for(let dx=0;dx<2;dx++){const x=right-dx;if(reserved[y][x])continue;matrix[y][x]=index<words.length*8?((words[index>>>3]>>>(7-(index&7)))&1)!==0:false;index++;}
  }
 }
 if(index!==words.length*8+7)throw Error('CRECE_QR_LAYOUT_INVALID');
 const masks=[(x,y)=>(x+y)%2===0,(x,y)=>y%2===0,(x,y)=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(y/2)+Math.floor(x/3))%2===0,(x,y)=>(x*y)%2+(x*y)%3===0,(x,y)=>((x*y)%2+(x*y)%3)%2===0,(x,y)=>((x+y)%2+(x*y)%3)%2===0];
 function score(){
  let n=0,dark=0;
  for(let i=0;i<size;i++){
   for(const line of [matrix[i],matrix.map(row=>row[i])]){
    let run=1;
    for(let j=1;j<size;j++){if(line[j]===line[j-1])run++;else{if(run>=5)n+=run-2;run=1;}}
    if(run>=5)n+=run-2;
    const binary='0000'+line.map(v=>v?'1':'0').join('')+'0000';
    for(let j=0;j<=binary.length-11;j++){const word=binary.slice(j,j+11);if(word==='00001011101'||word==='10111010000')n+=40;}
   }
   for(let j=0;j<size;j++){if(matrix[i][j])dark++;if(i+1<size&&j+1<size&&matrix[i][j]===matrix[i+1][j]&&matrix[i][j]===matrix[i][j+1]&&matrix[i][j]===matrix[i+1][j+1])n+=3;}
  }
  return n+Math.floor(Math.abs(dark*20-size*size*10)/(size*size))*10;
 }
 let best=null,bestScore=Infinity;
 for(let mask=0;mask<8;mask++){
  const apply=()=>{for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(!reserved[y][x]&&masks[mask](x,y))matrix[y][x]=!matrix[y][x];};
  apply();format(mask);const penalty=score();
  if(penalty<bestScore){bestScore=penalty;best=matrix.map(row=>row.slice());}
  apply();
 }
 return best;
}
