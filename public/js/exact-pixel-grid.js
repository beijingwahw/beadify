const EXACT_PIXEL_LIMIT=1048576;
function gcd(a,b){while(b){const t=a%b;a=b;b=t}return a}
function compatibleUnit(data,w,h){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>EXACT_PIXEL_LIMIT||data?.length!==w*h*4)return null;
  let unit=gcd(w,h);
  if(unit<2)return null;
  const xs=new Uint8Array(w),ys=new Uint8Array(h);
  const prev=new Int32Array(w),palette=new Set();
  let nx=0,ny=0,opaque=0;
  // No additional decoded raster. A natural photo normally reduces the
  // GCD to one before inspecting more than a few adjacent pixels.
  for(let y=0;y<h;y++){
    let left=0;
    for(let x=0;x<w;x++){
      const i=(y*w+x)*4,a=data[i+3];
      if(a!==0&&a!==255)return null;
      const value=a===0?0:(data[i]<<24)|(data[i+1]<<16)|(data[i+2]<<8)|255;
      if(a){opaque++;if(palette.size<4)palette.add(value)}
      if(x&&left!==value){
        unit=gcd(unit,x);if(unit===1)return null;
        if(!xs[x]){xs[x]=1;nx++}
      }
      if(y&&prev[x]!==value){
        unit=gcd(unit,y);if(unit===1)return null;
        if(!ys[y]){ys[y]=1;ny++}
      }
      left=value;prev[x]=value;
    }
  }
  const columns=w/unit,rows=h/unit;
  if(columns<12||columns>128||rows<3||rows>256||nx<2||ny<2||palette.size<4)return null;
  return {unit,columns,rows,opaqueCells:opaque/(unit*unit)};
}
function pixelGrid(data,w,h,unit){
  if(w%unit||h%unit)throw new RangeError('grid size does not exactly divide the source');
  const small=new Uint8ClampedArray(w*h*4/(unit*unit));
  let out=0;
  for(let y=0;y<h;y+=unit)for(let x=0;x<w;x+=unit){
    const i=(y*w+x)*4;
    if(data[i+3])small.set(data.subarray(i,i+4),out);
    out+=4;
  }
  return small;
}
export {compatibleUnit,pixelGrid,EXACT_PIXEL_LIMIT};
