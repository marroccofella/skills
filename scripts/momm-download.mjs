// Package only committed MOMM sources. Run from the verified release checkout.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import os from 'node:os';
import {resolveGit} from '../momm/scripts/governor.mjs';

const GIT = resolveGit(process.cwd());
assert(GIT, 'No trusted Git executable found outside the checkout');
const rawGit = (...args) => execFileSync(GIT, args);
const git = (...args) => rawGit(...args).toString('utf8').trim();
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function validateEntry(entry) {
  assert.match(entry,/^100(644|755) blob /,'Unexpected link or submodule');
  assert.doesNotMatch(entry.slice(entry.indexOf('\t')+1),/(^|\/)(\.ensemble_reviews|\.env(?:\..*)?|node_modules|reviewers\.json|bumblers\.json|[^/]+\.(pem|key))($|\/)/i,'Unexpected private path');
}

function build(out, version, revision) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(git('rev-parse','HEAD'), revision, 'Revision mismatch');
  assert.equal(JSON.parse(git('show', revision + ':versions.json')).momm, version, 'Version mismatch');
  const name = 'momm-' + version;
  const files = ['momm','multi-llm-review','LICENSE','versions.json'];
  const tree = rawGit('ls-tree','-rz',revision,'--',...files).toString('utf8').split('\0').filter(Boolean);
  tree.forEach(validateEntry);
  fs.mkdirSync(out,{recursive:true});
  const zip = path.resolve(out,name+'.zip');
  assert(!fs.existsSync(zip) && !fs.existsSync(zip+'.sha256'),'Choose a new output directory');
  git('-c','core.autocrlf=false','archive','--format=zip','--prefix='+name+'/', '--output='+zip, revision,'--',...files);
  fs.writeFileSync(zip+'.sha256', sha(zip)+'  '+path.basename(zip)+'\n',{flag:'wx'});
  return zip;
}

if (process.argv[2]==='--test') {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'momm-dist-'));
  try {
    const rev=git('rev-parse','HEAD'), v=JSON.parse(git('show','HEAD:versions.json')).momm;
    assert.throws(()=>build(tmp,'0.0.0',rev),/Version mismatch/);
    assert.throws(()=>build(tmp,v,'0'.repeat(40)),/Revision mismatch/);
    for(const entry of ['120000 blob x\tlink','160000 commit x\tmodule','100644 blob x\tmomm/.env','100644 blob x\tmomm/example.pem','100644 blob x\tmomm/Å/bumblers.json']) {
      assert.throws(()=>validateEntry(entry),/Unexpected/);
    }
    const zip=build(tmp,v,rev);
    assert.equal(sha(zip),sha(build(path.join(tmp,'repeat'),v,rev)));
    assert.throws(()=>build(tmp,v,rev),/Choose a new/);
    assert.equal(fs.readFileSync(zip+'.sha256','utf8'),sha(zip)+'  '+path.basename(zip)+'\n');
    if(process.platform==='win32') execFileSync('tar',['-xf',zip,'-C',tmp]);
    else execFileSync('unzip',['-q',zip,'-d',tmp]);
    const root=path.join(tmp,'momm-'+v);
    assert.deepEqual(fs.readdirSync(root).sort(),['LICENSE','momm','multi-llm-review','versions.json'].sort());
    for(const f of ['momm/SKILL.md','momm/scripts/install.mjs','momm/scripts/multi-review.mjs','versions.json']) {
      assert.equal(sha(path.join(root,f)),createHash('sha256').update(rawGit('show',rev+':'+f)).digest('hex'));
    }
    execFileSync(process.execPath,['momm/scripts/multi-review.mjs','--help'],{cwd:root,timeout:30000});
    console.log('Archive checks passed for '+v+' at '+rev);
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
} else {
  const [out,v,rev]=process.argv.slice(2);
  assert(out && v && rev,'Expected output directory, stable version and commit');
  console.log(build(out,v,rev));
}
