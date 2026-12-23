import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const browser=await chromium.launch({headless:true,args:['--disable-gpu'],
  ...(process.env.HELIOS_TEST_CHROMIUM ? {executablePath:process.env.HELIOS_TEST_CHROMIUM}:{}),
});
const hash=v=>createHash('sha256').update(v).digest('hex');
const times=[0,1,2,3,4,5,6,7];
try {
  const page=await browser.newPage({viewport:{width:960,height:540}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(new URL('./composition.html',import.meta.url).href);
  const evidence=await page.evaluate(times=>{
    const {renderStudy,palette,map,vertexCount,triangleCount,pose}=window.celStudy;
    const normalMap=map();let maxLengthError=0;
    for(let i=0;i<normalMap.length;i+=3)maxLengthError=Math.max(maxLengthError,Math.abs(1-Math.hypot(...normalMap.slice(i,i+3))));
    const frames=times.map(t=>{
      const a=renderStudy(t,false),b=renderStudy(t,true);
      let maskChanges=0,depthChanges=0,materialChanges=0,shadeChanges=0,outsideSkinChanges=0,invalidTonePixels=0,visible=0;
      for(let i=0;i<a.owner.length;i++){
        if(a.owner[i]!==b.owner[i]){materialChanges++;if((a.owner[i]<0)!==(b.owner[i]<0))maskChanges++;}
        if(a.depth[i]!==b.depth[i])depthChanges++;
        if(a.owner[i]<0)continue;
        visible++;
        if(a.tone[i]!==b.tone[i]){shadeChanges++;if(a.owner[i]!==0)outsideSkinChanges++;}
        for(const r of [a,b]){
          const expected=palette[r.owner[i]][r.tone[i]];
          if(!expected||r.rgba[i*4+3]!==255||expected.some((v,k)=>v!==r.rgba[i*4+k]))invalidTonePixels++;
        }
      }
      return {t,visible,maskChanges,depthChanges,materialChanges,shadeChanges,outsideSkinChanges,invalidTonePixels};
    });
    const frozen=pose(0);
    const original=renderStudy(0,true), relit=renderStudy(0,true,{light:pose(4).light}), rotated=renderStudy(0,true,{yaw:pose(2).yaw,light:frozen.light});
    const changed=(a,b)=>a.reduce((sum,v,i)=>sum+(v!==b[i]),0);
    const isolated={relightGeometryChanges:changed(original.owner,relit.owner),relightDepthChanges:changed(original.depth,relit.depth),relightToneChanges:changed(original.tone,relit.tone),rotateGeometryChanges:changed(original.owner,rotated.owner)};
    return {frames,isolated,vertexCount,triangleCount,mapLength:normalMap.length,maxLengthError,mapRange:Math.max(...normalMap.filter((_,i)=>i%3===0))-Math.min(...normalMap.filter((_,i)=>i%3===0)),poses:times.map(pose)};
  },times);
  assert.ok(evidence.vertexCount>1000&&evidence.triangleCount<20000);
  assert.equal(evidence.mapLength,128*64*3);
  assert.ok(evidence.mapRange>.18&&evidence.maxLengthError<1e-6);
  for(const f of evidence.frames){
    assert.ok(f.visible>16000);
    for(const k of ['maskChanges','depthChanges','materialChanges','outsideSkinChanges','invalidTonePixels'])assert.equal(f[k],0,`${k} at ${f.t}`);
  }
  // The flat-normal negative control must differ meaningfully in actual lit
  // pixels in multiple views, without changing geometry or two-tone palette.
  assert.ok(evidence.frames.filter(f=>f.shadeChanges>100).length>=4);
  assert.equal(evidence.isolated.relightGeometryChanges,0);
  assert.equal(evidence.isolated.relightDepthChanges,0);
  assert.ok(evidence.isolated.relightToneChanges>1000&&evidence.isolated.rotateGeometryChanges>1000);
  assert.notEqual(evidence.poses[0].yaw,evidence.poses[2].yaw);
  assert.notDeepEqual(evidence.poses[0].light,evidence.poses[2].light);
  const frame=async t=>hash(await page.evaluate(t=>{window.renderAt(t);return document.querySelector('canvas').toDataURL();},t));
  const baseline=new Map();for(const t of times)baseline.set(t,await frame(t));
  assert.equal(new Set(baseline.values()).size,times.length);
  for(const t of [6,0,5,3,2,7,4,1,0])assert.equal(await frame(t),baseline.get(t));
  const mapHash=hash(JSON.stringify(await page.evaluate(()=>window.celStudy.map())));
  await page.reload();
  assert.equal(hash(JSON.stringify(await page.evaluate(()=>window.celStudy.map()))),mapHash);
  assert.equal(await frame(3),baseline.get(3));
  const timings=await page.evaluate(()=>{
    const c=document.querySelector('canvas').getContext('2d'), values=[];
    for(let i=0;i<24;i++){const start=performance.now();window.renderAt(i/3);c.getImageData(480,270,1,1);values.push(performance.now()-start);}
    return values.sort((a,b)=>a-b);
  });
  const p95=timings[Math.ceil(timings.length*.95)-1];
  assert.ok(p95<300,`CPU example budget exceeded: ${p95}ms`);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({...evidence,repeatSeeks:9,freshSceneMatch:true,mapHash,measuredCPUFrameP95Ms:p95,cpuBudgetMs:300},null,2));
}finally{await browser.close();}
