/* Beadify · color science facade (delegates to shared ColorMath)
   Keeps the historical window.ColorScience API used by app.js while all
   math + the allocation-free two-stage matcher live in colormath.js. */
'use strict';
(function(){
  const CM=window.ColorMath;

  // Precompute palette LAB + RGB arrays (LAB is flat: Float64Array(n*3) —
  // the matcher's hot path reads it cache-friendly, see colormath.js)
  let PAL_RGB=window.BEAD_PALETTE.map(p=>CM.hexToRgb(p.hex));
  let PAL_LAB=CM.flatLab(PAL_RGB.map(([r,g,b])=>CM.rgbToLab(r,g,b)));
  let PAL_C=PAL_LAB.length?new Float64Array(PAL_LAB.length/3):new Float64Array(0);
  for(let i=0;i<PAL_C.length;i++){const o=i*3;PAL_C[i]=Math.sqrt(PAL_LAB[o+1]*PAL_LAB[o+1]+PAL_LAB[o+2]*PAL_LAB[o+2])} // chromas (ΔE94 coarse pass)
  let PAL_LIN=PAL_RGB.map(([r,g,b])=>[CM.srgbToLinear(r),CM.srgbToLinear(g),CM.srgbToLinear(b)]); // linear-light (dither)

  // Rebuild cached arrays when the active palette changes (e.g. brand/tier switch)
  function rebuild(){
    const P=window.BEAD_PALETTE;
    PAL_RGB=P.map(p=>CM.hexToRgb(p.hex));
    PAL_LAB=CM.flatLab(PAL_RGB.map(([r,g,b])=>CM.rgbToLab(r,g,b)));
    PAL_C=new Float64Array(PAL_LAB.length/3);
    for(let i=0;i<PAL_C.length;i++){const o=i*3;PAL_C[i]=Math.sqrt(PAL_LAB[o+1]*PAL_LAB[o+1]+PAL_LAB[o+2]*PAL_LAB[o+2])}
    PAL_LIN=PAL_RGB.map(([r,g,b])=>[CM.srgbToLinear(r),CM.srgbToLinear(g),CM.srgbToLinear(b)]);
    // keep the exported references in sync (sync-fallback reads ColorScience.PAL_*)
    if(window.ColorScience){
      window.ColorScience.PAL_RGB=PAL_RGB;window.ColorScience.PAL_LAB=PAL_LAB;
      window.ColorScience.PAL_C=PAL_C;window.ColorScience.PAL_LIN=PAL_LIN;
    }
  }

  window.ColorScience={hexToRgb:CM.hexToRgb,rgbToLab:CM.rgbToLab,srgbToLinear:CM.srgbToLinear,linearToSrgb255:CM.linearToSrgb255,
    deltaE2000:CM.deltaE2000,rebuild,
    PAL_RGB,PAL_LAB,PAL_C,PAL_LIN};
})();
