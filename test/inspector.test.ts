import { afterEach, beforeEach, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitBinary } from '../src/bench.ts';
import { inspect } from '../src/inspector.ts';

let repo:string, culprit:string, analyzed:string;
const path='source file.js';
function git(...args:string[]) {
  return execFileSync(gitBinary,['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{
    cwd:repo,encoding:'utf8',env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'},
  }).trim();
}
function commit(source:string) {
  writeFileSync(join(repo,path),source);
  git('add','--',path);
  git('commit','-qm','change');
  return git('rev-parse','HEAD');
}
beforeEach(()=>{
  repo=mkdtempSync(join(tmpdir(),'inspector-'));
  git('init','--template=','-q');
  commit('function run() {\n  return 1;\n}\n');
  culprit=commit('function run() {\n  slow();\n  return 2;\n}\n');
  analyzed=commit('// new header\nfunction run() {\n  slow();\n  return 3;\n}\n');
});
afterEach(()=>rmSync(repo,{recursive:true,force:true}));

test('intersects diff additions with surviving blame, not raw line numbers or replacement lines',async()=>{
  const result=await inspect(repo,culprit,'HEAD',async revision=>{
    expect(revision).toBe(analyzed);
    return [
      {key:'direct',path,line:3},
      {key:'scope',path,line:2,enclosingFunction:{start:2,end:5}},
      {key:'shifted',path,line:2},
      {key:'later',path,line:4},
      {key:'outside',path,line:1},
    ];
  });
  expect(result.status).toBe('checked');
  expect(result.matches).toEqual([
    {key:'direct',path,line:3,changedLine:3,match:'line'},
    {key:'scope',path,line:2,changedLine:3,match:'function'},
  ]);
});

test('unavailable analysis and failed fetch are distinct from checked with no issues',async()=>{
  expect(await inspect(repo,analyzed,culprit,async()=>[])).toEqual({status:'not checked',matches:[]});
  expect(await inspect(repo,culprit,analyzed,async()=>{throw new Error('private detail');}))
    .toEqual({status:'not checked',matches:[]});
  expect(await inspect(repo,culprit,analyzed,async()=>[])).toMatchObject({status:'checked',matches:[]});
});
