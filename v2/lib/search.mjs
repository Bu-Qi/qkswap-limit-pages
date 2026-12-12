const min=(a,b)=>a<b?a:b;
// Simulation is authoritative. Real taxed tokens and integer rounding need not
// be strictly monotonic. Never broadcast an untested interpolation.
export async function findPart(remaining,minimum,available,simulate,rounds=11) {
  let upper = min(remaining,available);
  if (upper < minimum) return null;
  const attempt = async size=>{
    const received=await simulate(size);
    return received>0n ? {size,received} : null;
  };
  if (upper===remaining) {
    const all=await attempt(remaining);
    if (all) return all;
  }
  upper=min(upper,remaining-minimum);
  if (upper<minimum) return null;
  const max=await attempt(upper);
  if(max || upper===minimum) return max;
  let lo=minimum,hi=upper;
  let best=await attempt(lo);
  if(!best) {
    // A minimum lot can round to zero on a low-decimal output.
    for (const shift of [1n,2n,3n]) {
      const probe=minimum+((upper-minimum)>>shift);
      if(probe===minimum) break;
      best=await attempt(probe);
      if(best){lo=probe;break}
    }
    if(!best)return null;
  }
  for(let i=0;i<rounds && hi-lo>1n;i++) {
    const size=(hi+lo)/2n;
    const result=await attempt(size);
    if(result){best=result;lo=size}else hi=size;
  }
  return best;
}

