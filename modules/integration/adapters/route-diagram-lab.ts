/** Relative, quantized route illustration. Not a street basemap.
 * Origin comes from the coarse consented fix; never return raw geometry,
 * address, bearing at individual GPS accuracy, or a third-party map URL.
 */
export type RouteDiagram={points:ReadonlyArray<readonly [number,number]>;kind:'relative_route';notToScale:true};
export function projectRouteDiagram(geometry:ReadonlyArray<readonly [number,number]>):RouteDiagram|null{
 if(!Array.isArray(geometry)||geometry.length<2||geometry.length>2000)return null;
 if(geometry.some(p=>!Array.isArray(p)||p.length!==2||!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>90))return null;
 const sampled=geometry.filter((_,i)=>i===geometry.length-1||i%Math.max(1,Math.ceil(geometry.length/64))===0);
 const origin=sampled[0]!,factor=Math.cos(origin[1]*Math.PI/180);
 const relative=sampled.map(([x,y])=>[(x-origin[0])*factor,y-origin[1]] as const);
 const xs=relative.map(x=>x[0]),ys=relative.map(x=>x[1]);
 const loX=Math.min(...xs),hiX=Math.max(...xs),loY=Math.min(...ys),hiY=Math.max(...ys),span=Math.max(hiX-loX,hiY-loY);
 if(!Number.isFinite(span)||span<=0||span>2)return null;
 const points=relative.map(([x,y])=>Object.freeze([Math.round(10+80*(x-loX+(span-hiX+loX)/2)/span),Math.round(90-80*(y-loY+(span-hiY+loY)/2)/span)] as const));
 return Object.freeze({points:Object.freeze(points),kind:'relative_route',notToScale:true});
}
