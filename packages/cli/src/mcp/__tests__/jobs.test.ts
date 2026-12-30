import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { describe, it } from 'vitest';
import { RenderJobs, JobLimitError } from '../jobs.js';
import type { CliRunner, CliExit } from '../cli-runner.js';

function harness(maxConcurrent=2){
  const calls: {signals: NodeJS.Signals[]; exit: (code: number | null, signal?: NodeJS.Signals | null)=>void}[]=[];
  const runner: CliRunner=()=>{
    let resolve!: (exit: CliExit)=>void;
    const exited=new Promise<CliExit>(r=>{resolve=r});
    const signals: NodeJS.Signals[]=[];
    calls.push({signals,exit:(code,signal=null)=>resolve({code,signal})});
    return {exited,kill:signal=>signals.push(signal??'SIGTERM')};
  };
  const jobs=new RenderJobs(runner,'.',{maxConcurrent,killGraceMs:5000});
  const start=(n: number)=>jobs.start([], {abs:'/synthetic/out-'+n+'.mp4',rel:'out-'+n+'.mp4'});
  return {jobs,calls,start};
}

describe('MCP render process ownership',()=>{
  it('cancelled children retain admission slots until exit, with 100 retry attempts',async()=>{
    const {jobs,calls,start}=harness();
    const a=start(1),b=start(2);
    jobs.cancel(a.id); jobs.cancel(b.id);
    assert.equal(jobs.snapshot(a).status,'cancelled');
    try {
      for(let i=0;i<100;i++) assert.throws(()=>start(i+3),JobLimitError);
      assert.equal(calls.length,2);
      assert.deepEqual(calls[0].signals,['SIGTERM']);
      calls[0].exit(null,'SIGTERM');await a.done;
      const c=start(3);assert.equal(calls.length,3);
      assert.throws(()=>start(4),JobLimitError);
      calls[2].exit(1); await c.done;
    } finally {
      calls.forEach(c=>c.exit(1));
      await Promise.all([a.done,b.done]);
    }
  });
  it('same output remains leased until the cancelled process exits',async()=>{
    const {jobs,calls,start}=harness();
    const a=start(1);jobs.cancel(a.id);
    try {
      assert.throws(()=>start(1),/still running/);
      calls[0].exit(null,'SIGTERM');await a.done;
      const next=start(1);
      calls[1].exit(1);await next.done;
    } finally {calls.forEach(c=>c.exit(1)); await a.done;}
  });
  it('cancelAll waits for already-cancelled children and does not signal them twice',async()=>{
    const {jobs,calls,start}=harness();
    const a=start(1),b=start(2);jobs.cancel(a.id);
    let finished=false;
    const closing=jobs.cancelAll().then(()=>{finished=true});
    try {
      calls[1].exit(null,'SIGTERM');await b.done;await new Promise<void>(resolve=>setImmediate(resolve));
      assert.equal(finished,false);
      assert.deepEqual(calls[0].signals,['SIGTERM']);
      assert.deepEqual(calls[1].signals,['SIGTERM']);
      calls[0].exit(null,'SIGTERM');await closing;
      assert.equal(finished,true);
    } finally {calls.forEach(c=>c.exit(1)); await closing;}
  });
  it('finished-history pruning cannot forget an old cancelled child still writing output',async()=>{
    const {jobs,calls,start}=harness();
    const old=start(0);jobs.cancel(old.id);
    try {
      for(let i=1;i<=70;i++){
        const done=start(i);
        calls[i].exit(1);
        await done.done;
      }
      assert.equal(jobs.get(old.id)?.id,old.id);
      assert.throws(()=>start(0),/still running/);
      assert.equal(calls.length,71);
    } finally {calls.forEach(c=>c.exit(1));await old.done;}
  });
  it('a late successful filesystem stat never overwrites a cancelled job',async()=>{
    const {jobs,calls}=harness();
    const a=jobs.start([], {abs:process.execPath,rel:'synthetic-existing-file'});
    calls[0].exit(0);
    await Promise.resolve(); // exit callback begins asynchronous stat
    jobs.cancel(a.id);
    await a.done;
    assert.equal(jobs.snapshot(a).status,'cancelled');
    assert.equal(jobs.snapshot(a).bytes,undefined);
  });
  (process.platform==='win32'?it.skip:it)('real child acknowledging SIGTERM still occupies its slot until it exits',async()=>{
    const children: ChildProcess[]=[];
    let readyResolve!:()=>void, termResolve!:()=>void;
    const ready=new Promise<void>(r=>{readyResolve=r});
    const terminatedSignal=new Promise<void>(r=>{termResolve=r});
    const runner: CliRunner=()=>{
      const child=spawn(process.execPath,['-e',
        "process.on('SIGTERM',()=>process.stdout.write('TERM\\n'));process.stdout.write('READY\\n');setInterval(()=>{},1000)"],
        {stdio:['ignore','pipe','pipe']});
      children.push(child);
      child.stdout!.setEncoding('utf8');
      let stdout='';
      child.stdout!.on('data',text=>{
        stdout+=text;
        if(stdout.includes('READY'))readyResolve();
        if(stdout.includes('TERM'))termResolve();
      });
      const exited=once(child,'close').then(([code,signal])=>({code,signal}));
      return {exited,kill: signal=>{child.kill(signal)}};
    };
    const jobs=new RenderJobs(runner,'.',{maxConcurrent:1,killGraceMs:1000});
    const a=jobs.start([], {abs:'/synthetic/child-a',rel:'child-a'});
    const within=async(p:Promise<void>)=>{
      let timeout:NodeJS.Timeout|undefined;
      try {await Promise.race([p,new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(new Error('controlled child acknowledgement timed out')),2000)})]);}
      finally {if(timeout)clearTimeout(timeout);}
    };
    try {
      await within(ready);
      jobs.cancel(a.id);
      await within(terminatedSignal);
      assert.throws(()=>jobs.start([],{abs:'/synthetic/child-b',rel:'child-b'}),JobLimitError);
      assert.equal(children.length,1);
      assert.equal(jobs.snapshot(a).status,'cancelled');
      children[0].kill('SIGKILL');
      await a.done;
      const b=jobs.start([],{abs:'/synthetic/child-b',rel:'child-b'});
      assert.equal(children.length,2);
      children[1].kill('SIGKILL');await b.done;
    } finally {
      for(const child of children) if(child.exitCode===null && child.signalCode===null) child.kill('SIGKILL');
      await a.done;
    }
  },5000);
});
