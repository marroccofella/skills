#!/usr/bin/env node
// 1.17 A7 (owner decision D1): evidence outside the project, opt-in. Synthetic fixtures only; no
// provider CLI is started and no review is dispatched. Every folder is a fresh private temp fixture;
// evidence --protect is never run on a real folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { decisionHistory } from './decision-history.mjs';
import { fileURLToPath } from 'node:url';
import { privateTestFixture } from './private-test-fixture.mjs';
import { preparePrivateEvidence, requirePrivateEvidence, inspectEvidencePermissions, protectEvidence } from './evidence-permissions.mjs';
import { captureSourceSnapshot, digest } from './governor.mjs';
import { attemptRecord, persistAttempt } from './attempts.mjs';
import { buildScorecard } from './scorecard.mjs';
delete process.env.MOMM_EVIDENCE_HOME; // test isolation: this suite decides where its fixtures' evidence lives

const scripts = path.dirname(fileURLToPath(import.meta.url));
const win = process.platform === 'win32';
const real = (p) => (win ? fs.realpathSync.native(p) : fs.realpathSync(p));
// Independent oracle for the folder name: the first 32 hex characters of sha256(project real path).
const expectedDir = (home, project) => path.join(home, createHash('sha256').update(real(project)).digest('hex').slice(0, 32));
let loc = null;
try { loc = await import('./evidence-location.mjs'); } catch (error) { loc = { missing: error.message }; }
const need = (name) => { assert.equal(typeof loc[name], 'function', `evidence-location.mjs must export ${name} (${loc.missing ?? 'not exported'})`); return loc[name]; };

function inspectionErrors(){
  const text=fs.readFileSync(new URL('./evidence-location.mjs',import.meta.url),'utf8'),method=text.match(/function realLocation\([\s\S]*?(?=\r?\nconst within)/);assert(method);
  const target='/synthetic-private/not-present-yet';
  for(const code of ['ENOENT','EACCES','EPERM','EIO']){
    const locate=vm.runInNewContext('('+method[0]+')',{path:path.posix,realOf(p){if(p===target)throw Object.assign(Error('Synthetic resolution failure'),{code});return p;},fs:{lstatSync(){throw Object.assign(Error('Synthetic inspection failure'),{code});}}});
    assert.equal(locate(target,false),code==='ENOENT'?target:null,code+' must not be treated as verified absence');
  }
}
function portableReferences(){
  const project=process.cwd(),outside=path.resolve(project,'..','synthetic-evidence-not-read');
  for(const dir of [path.join(project,'.ensemble_reviews'),outside]){
    const options={root:project,dir};
    for(const name of ['../outside.txt','sub/../../outside.txt',['..','outside.txt'].join(path.win32.sep),['sub','..','..','outside.txt'].join(path.win32.sep),path.win32.join('C:','fixture','outside.txt'),'/outside.txt','file:stream','a//b','a/./b','.. /outside.txt','folder./report.json','folder /report.json','.ensemble_reviews./report.json','.ensemble_reviews/NUL','.ensemble_reviews/aux.txt','.ensemble_reviews/src/CON','.ensemble_reviews/com1.log','.ensemble_reviews/LPT9','.ensemble_reviews/COM\u00b9.log','.ensemble_reviews/lpt\u00b2.txt','bad?name','bad*name','.ENSEMBLE_REVIEWS/reports/x.json','.ensemble_reviews/CONIN$','.ensemble_reviews/CONOUT$','.ensemble_reviews/con .txt','.ensemble_reviews/COM0','.ensemble_reviews/LPT0'])assert.throws(()=>need('evidenceReference')(name,options),e=>e.code==='MOMM_UNSAFE_EVIDENCE_REFERENCE',name);
    assert.equal(need('evidenceFile')('src/safe.js',options),path.join(project,'src','safe.js'));
    assert.equal(need('evidenceFile')('src/.hidden/report v2.json',options),path.join(project,'src','.hidden','report v2.json'));
    assert.equal(need('evidenceFile')('.ensemble_reviews/reports/safe.json',options),path.join(dir,'reports','safe.json'));
    if(win&&dir===path.join(project,'.ensemble_reviews')){const routed=need('evidenceReference')('.ensemble_reviews/reports/safe.json',{root:project,dir:path.join(project.toUpperCase(),'.ensemble_reviews')});assert.equal(routed.base,path.resolve(project));assert.deepEqual(routed.parts,['.ensemble_reviews','reports','safe.json']);}
  }
}
if(process.argv[2]==='--inspection-errors'){inspectionErrors();console.log(JSON.stringify({passed:true,scope:'Actual source function with synthetic filesystem failures; no permission change'}));process.exit(0);}
if(process.argv[2]==='--reference-grammar'){portableReferences();console.log(JSON.stringify({passed:true,scope:'Pure portable reference grammar, including relocated evidence; no filesystem access'}));process.exit(0);}

function posixIdentityControls(updater=false){
 const complete=fs.readFileSync(new URL(updater?'./update.mjs':'./evidence-location.mjs',import.meta.url),'utf8');
 const start=updater?complete.indexOf('export function reviewLogFor('):0,end=updater?complete.indexOf('export function lastSuccessfulReviews(',start):complete.length;assert(start>=0&&end>start);
 const source=complete.slice(start,end);
 const cases=[{"name":"case-insensitive inside alias","inside":true},{"name":"case-sensitive sibling","sensitive":true},{"name":"different-device same inode","home":"/other/private"},{"name":"unreadable project identity","statError":"EACCES","reason":"unresolvable"},{"name":"unreadable ancestor identity","ancestorError":"EIO","home":"/other/private","reason":"unresolvable"},{"name":"unusable inode","zero":true,"reason":"unresolvable"},{"name":"lexically inside path","home":"/work/Project/private","statError":"EACCES","reason":"inside_project"},{"name":"unusable ancestor inode","ancestorZero":true,"home":"/other/private","reason":"unresolvable"},{"name":"non-directory ancestor","ancestorNotDirectory":true,"home":"/other/private","reason":"unresolvable"}];
function execute(source,scenario){
 assert.equal([...source.matchAll(/^import /gm)].length,updater?0:3);
 const identities=scenario.sensitive?new Map([['/',[1n,1n]],['/work',[1n,2n]],['/work/Project',[1n,7n]],['/work/project',[1n,8n]],['/other',[2n,7n]]]):new Map([['/',[1n,1n]],['/work',[1n,2n]],['/work/project',[1n,7n]],['/other',[2n,7n]]]),key=p=>scenario.sensitive?p:p.toLowerCase(),error=code=>Object.assign(Error('Synthetic identity failure'),{code}),exists=p=>identities.has(key(p)),realpath=p=>{if(exists(p))return p;throw error('ENOENT');};
 const mock={realpathSync:realpath,lstatSync(p){if(!exists(p))throw error('ENOENT');return{isDirectory:()=>true,isSymbolicLink:()=>false};},statSync(p){if(scenario.statError&&p==='/work/Project')throw error(scenario.statError);if(scenario.ancestorError&&p==='/other')throw error(scenario.ancestorError);const id=identities.get(key(p));if(!id)throw error('ENOENT');return{dev:id[0],ino:(scenario.zero||(scenario.ancestorZero&&p==='/other'))?0n:id[1],isDirectory:()=>!(scenario.ancestorNotDirectory&&p==='/other')};}};mock.realpathSync.native=realpath;
 const context={fs:mock,path:path.posix,createHash,process:{platform:'darwin',cwd:()=>'/work/Project',env:{}}};vm.createContext(context);const adapter=updater?"options=>{const result=reviewLogFor(options.cwd,{MOMM_EVIDENCE_HOME:options.home});if(result===null)throw Object.assign(Error('refused'),{reason:'refused'});return result;}":'evidenceLocation';new vm.Script(source.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'')+'\n;globalThis.locate='+adapter+';').runInContext(context);
 let result=null,reason=null;try{result=context.locate({cwd:'/work/Project',home:scenario.home??'/work/project/private'});}catch(e){reason=e.reason??e.code??'unexpected';}
 const originalExpected=scenario.reason??(scenario.inside?'inside_project':null),expected=updater&&originalExpected?'refused':originalExpected;return{name:scenario.name,expected,reason,passed:reason===expected,accepted:result!==null};
}
 for(const scenario of cases){const row=execute(source,scenario);assert(row.passed,JSON.stringify(row));}
}
if(process.argv[2]==='--posix-identity'){posixIdentityControls();console.log(JSON.stringify({passed:true,checks:9,scope:'Actual source with synthetic POSIX identities; native filesystem probe is separate'}));process.exit(0);}
if(process.argv[2]==='--updater-identity'){posixIdentityControls(true);console.log(JSON.stringify({passed:true,checks:9,scope:'Actual standalone updater resolver with synthetic POSIX identities; no update or native filesystem mutation'}));process.exit(0);}
function sourceNamespaceControls(){
 const source=fs.readFileSync(new URL('./evidence-location.mjs',import.meta.url),'utf8'),start=source.indexOf('export function evidenceReference('),end=source.indexOf('export function evidenceFile(',start);assert(start>=0&&end>start);
 const reference=vm.runInNewContext('('+source.slice(start,end).replace(/^export /,'')+')',{path:path.win32,process:{platform:'win32'},EVIDENCE_FOLDER:'.ensemble_reviews'}),root='Z:\\fixture\\project',dir='Z:\\fixture\\owner-evidence',options={root,dir};
 for(const name of ['src/aux.h','src/CON','src/NUL','src/CONIN$','src/COM\u00b9.log','src/con .txt','src/LPT0.c']){
  const result=reference(name,options);assert.equal(result.base,path.win32.toNamespacedPath(root),'source aliases require the literal Windows namespace');assert.equal(result.parts.join('/'),name);
  assert.throws(()=>reference('.ensemble_reviews/'+name,options),e=>e.code==='MOMM_UNSAFE_EVIDENCE_REFERENCE');
 }
}
async function sourceAliasRecords(){
 sourceNamespaceControls();
 const fixture=privateTestFixture('momm-source-alias-'),prior=process.env.MOMM_EVIDENCE_HOME,rows=[];
 try{
  const home=path.join(fixture,'home');fs.mkdirSync(home,{mode:0o700});process.env.MOMM_EVIDENCE_HOME=home;
  const {recordCheck}=await import('./checks.mjs'),native=file=>win?path.toNamespacedPath(file):file;
  const names=['src/main.c','src/aux.h','lib/con.py','drivers/nul.js','tools/com1.txt','docs/prn.md','src/com0.h','src/lpt0.c','pkg/aux/helpers.go'];
  for(const [index,name]of names.entries()){
   const project=path.join(fixture,'project-'+index),file=path.join(project,...name.split('/')),content='int synthetic(void){return 0;}\n';fs.mkdirSync(native(path.dirname(file)),{recursive:true,mode:0o700});
   let fd;try{fd=fs.openSync(native(file),'wx',0o600);assert(fs.fstatSync(fd).isFile(),'source fixture must be a real regular file');fs.writeSync(fd,content);}finally{if(fd!==undefined)fs.closeSync(fd);}
   fs.writeFileSync(path.join(project,'check.mjs'),"console.log('synthetic source-path check');\n",{mode:0o600});const root=fs.realpathSync(project),dir=need('evidenceDir')({cwd:root,env:process.env});preparePrivateEvidence(dir);fs.mkdirSync(path.join(dir,'reports'),{mode:0o700});
   const runId='rev_sourcealias_'+index;fs.writeFileSync(path.join(dir,'reports',runId+'.json'),JSON.stringify({run_id:runId,input_sha256:digest('synthetic source-path fixture'),synthetic_test:true,source_snapshot:{complete:true,kind:'file',files:[{path:name,sha256:digest(content)}]}}),{mode:0o600});
   const result=await recordCheck(root,{runId,phase:'final',test:'check.mjs'});assert.equal(result.exit_code,0);const recorded=JSON.parse(fs.readFileSync(need('evidenceFile')(result.path,{root,dir}),'utf8'));assert.equal(recorded.artifacts[0].path,name);assert.equal(recorded.artifacts[0].sha256,digest(content));rows.push(name);
  }
  return rows;
 }finally{if(prior===undefined)delete process.env.MOMM_EVIDENCE_HOME;else process.env.MOMM_EVIDENCE_HOME=prior;assert(path.basename(fixture).startsWith('momm-source-alias-'));fs.rmSync(fixture,{recursive:true,force:true});}
}
if(process.argv[2]==='--source-alias-records'){const rows=await sourceAliasRecords();console.log(JSON.stringify({passed:true,recorded:rows,scope:'Actual recordCheck/Node executions with synthetic reports and real source files; no peer/model or qualification claim'}));process.exit(0);}
let nativeCaseProbe='not_run';
async function nativeProbeMetadataControl(){
 const source=fs.readFileSync(new URL('./evidence-location.test.mjs',import.meta.url),'utf8'),rootAt=source.indexOf('\nconst root = privateTestFixture('),start=source.indexOf("  await check('native filesystem case aliases",rootAt),end=source.indexOf("  await check('an evidence home that reaches",start);
 assert(rootAt>=0&&start>rootAt&&end>start);let failed=false;
 const context={fs:{statSync:()=>({dev:1n,ino:7n}),existsSync:()=>true},path:path.posix,projectA:'/synthetic/app',nativeCaseProbe:'not_run',need:()=>()=>({}),assert,check:async(name,fn)=>{try{fn();}catch{failed=true;}}};
 vm.createContext(context);await new vm.Script('(async()=>{'+source.slice(start,end)+'})()').runInContext(context);
 assert(failed,'The accepting resolver must fail the actual native-probe assertion');
 assert.equal(context.nativeCaseProbe,'not_run','A failed probe cannot advertise a successful native observation');
}
if(process.argv[2]==='--native-probe-metadata'){await nativeProbeMetadataControl();console.log(JSON.stringify({passed:true,scope:'Actual native-probe callback with synthetic acceptance; no real filesystem mutation'}));process.exit(0);}
const checks = [];
async function check(name, fn) {
  try { await fn(); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, error: String(error?.message ?? error).split('\n')[0].slice(0, 400) }); }
}
const baseEnv = () => { const env = { ...process.env, NO_UPDATE_CHECK: '1', MOMM_NO_UPDATE_CHECK: '1', DO_NOT_TRACK: '1', MULTI_LLM_REVIEW_DEPTH: '0' }; delete env.MOMM_EVIDENCE_HOME; return env; };
const node = (args, cwd, extraEnv = {}) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 120000, windowsHide: true, env: { ...baseEnv(), ...extraEnv } });
const withEnv = async (value, fn) => {
  const before = process.env.MOMM_EVIDENCE_HOME;
  if (value === undefined) delete process.env.MOMM_EVIDENCE_HOME; else process.env.MOMM_EVIDENCE_HOME = value;
  try { return await fn(); } finally { if (before === undefined) delete process.env.MOMM_EVIDENCE_HOME; else process.env.MOMM_EVIDENCE_HOME = before; }
};

const root = privateTestFixture('momm-evidence-location-test-');
try {
  const mk = (...parts) => { const p = path.join(root, ...parts); fs.mkdirSync(p, { recursive: true }); return p; };
  const projectA = mk('one', 'app'), projectB = mk('two', 'app');
  const home = path.join(root, 'evidence-home');

  await check('default location is unchanged: <cwd>/.ensemble_reviews, byte for byte', () => {
    const evidenceDir = need('evidenceDir');
    assert.equal(evidenceDir({ cwd: projectA, env: {} }), path.join(projectA, '.ensemble_reviews'));
    assert.equal(evidenceDir({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: '' } }), path.join(projectA, '.ensemble_reviews'), 'an empty variable is unset');
    assert.equal(evidenceDir({ cwd: path.relative(process.cwd(), projectA) || '.', env: {} }), path.resolve(projectA, '.ensemble_reviews'));
    assert.equal(need('evidenceLocation')({ cwd: projectA, env: {} }).home, null);
  });
  await check('MOMM_EVIDENCE_HOME gives a hashed per-project folder under the chosen home', () => {
    const got = need('evidenceDir')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: home } });
    assert.equal(got, expectedDir(home, projectA));
    assert.match(path.basename(got), /^[0-9a-f]{32}$/);
    const location = need('evidenceLocation')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: home } });
    assert.equal(location.project, real(projectA));
    assert.equal(location.home, path.resolve(home));
    assert.equal(need('evidenceDir')({ cwd: projectA, env: {}, home }), got, 'an explicit home is the same setting');
  });
  await check('two projects with the same folder name never share an evidence folder', () => {
    const a = need('evidenceDir')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: home } });
    const b = need('evidenceDir')({ cwd: projectB, env: { MOMM_EVIDENCE_HOME: home } });
    assert.equal(path.basename(projectA), path.basename(projectB));
    assert.notEqual(a, b);
    assert.equal(b, expectedDir(home, projectB));
  });
  await check('an evidence home inside the project is refused, naming both paths', () => {
    const inside = path.join(projectA, 'private-evidence');
    assert.throws(() => need('evidenceDir')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: inside } }), (error) => {
      assert.equal(error.code, 'MOMM_EVIDENCE_LOCATION');
      assert(error.message.includes(projectA) || error.message.includes(real(projectA)), 'names the project');
      assert(error.message.includes(inside), 'names the evidence location');
      return true;
    });
    assert.throws(() => need('evidenceDir')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: projectA } }), { code: 'MOMM_EVIDENCE_LOCATION' });
  });
  await check('native filesystem case aliases cannot move evidence inside the project',()=>{
    const alias=path.join(path.dirname(projectA),path.basename(projectA).toUpperCase()),original=fs.statSync(projectA,{bigint:true});
    const alternate=fs.existsSync(alias)?fs.statSync(alias,{bigint:true}):null;
    if(alternate&&alternate.dev===original.dev&&alternate.ino===original.ino){
      assert.throws(()=>need('evidenceLocation')({cwd:projectA,home:path.join(alias,'private-evidence')}),e=>e.reason==='inside_project');
      nativeCaseProbe='case_insensitive_alias_refused';
    }else{
      const sibling=mk('one','APP'),location=need('evidenceLocation')({cwd:projectA,home:path.join(sibling,'private-evidence')});
      assert.equal(location.home,path.join(sibling,'private-evidence'));
      nativeCaseProbe='case_sensitive_sibling_allowed';
    }
  });
  await check('an evidence home that reaches the project through a link or junction is refused (real spelling)', () => {
    const link = path.join(root, 'alias-of-one');
    fs.symlinkSync(path.join(root, 'one'), link, win ? 'junction' : 'dir');
    const aliasHome = path.join(link, 'app', 'evidence');
    assert.equal(path.relative(projectA, aliasHome).startsWith('..'), true, 'literally outside the project');
    assert.throws(() => need('evidenceDir')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: aliasHome } }), { code: 'MOMM_EVIDENCE_LOCATION' });
    // The project reached through the alias is still the same project, with the same folder.
    assert.equal(need('evidenceDir')({ cwd: path.join(link, 'app'), env: { MOMM_EVIDENCE_HOME: home } }), expectedDir(home, projectA));
  });
  await check('a relative evidence home is refused', () => {
    assert.throws(() => need('evidenceDir')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: 'relative-evidence' } }), { code: 'MOMM_EVIDENCE_LOCATION' });
  });
  await check('--evidence-home is taken from the command line and sets the variable for the process', () => {
    const take = need('takeEvidenceHomeOption');
    const argv = ['node', 'multi-review.mjs', 'evidence', '--evidence-home', home, '--status'], env = {};
    take(argv, env);
    assert.deepEqual(argv, ['node', 'multi-review.mjs', 'evidence', '--status']);
    assert.equal(env.MOMM_EVIDENCE_HOME, path.resolve(home));
    const eq = ['node', 'x', `--evidence-home=${home}`], env2 = {};
    take(eq, env2); assert.deepEqual(eq, ['node', 'x']); assert.equal(env2.MOMM_EVIDENCE_HOME, path.resolve(home));
    assert.throws(() => take(['node', 'x', '--evidence-home'], {}), { code: 'MOMM_EVIDENCE_LOCATION' });
    assert.throws(() => take(['node', 'x', '--evidence-home', home, '--evidence-home', home], {}), { code: 'MOMM_EVIDENCE_LOCATION' });
    const untouched = ['node', 'x', '--input', 'a.txt'], env3 = {};
    take(untouched, env3); assert.deepEqual(untouched, ['node', 'x', '--input', 'a.txt']); assert.equal(env3.MOMM_EVIDENCE_HOME, undefined);
  });
  // Gate-3 review of 1.17.0: "--evidence-home -v" took the next flag as the directory.
  await check('--evidence-home refuses an option-shaped value instead of taking it as the directory', () => {
    const take = need('takeEvidenceHomeOption');
    for (const next of ['-v', '-h', '--json']) {
      const argv = ['node', 'multi-review.mjs', '--evidence-home', next], env = {};
      assert.throws(() => take(argv, env), (e) => e.code === 'MOMM_EVIDENCE_LOCATION' && /needs a directory/.test(e.message), next);
      assert.equal(env.MOMM_EVIDENCE_HOME, undefined); assert.equal(argv.length, 4);
    }
  });
  await check('SKILL.md says --evidence-home also selects the folder for evidence --status and --protect, and wins over the variable', () => {
    const skill = fs.readFileSync(path.join(scripts, '..', 'SKILL.md'), 'utf8');
    assert.match(skill, /`--evidence-home <dir>` works with every `multi-review\.mjs` command, `evidence --status` and `evidence --protect` included, and for that run it takes precedence over `MOMM_EVIDENCE_HOME`/);
  });
  // Gate-3 review of 1.17.0: if the configured home failed to resolve while the outstanding actions were
  // built, they named the in-project ledger, which the completion check does not read in that mode.
  await check('the outstanding actions follow the evidence-home setting even when resolving it fails there', () => {
    const source = fs.readFileSync(path.join(scripts, 'multi-review.mjs'), 'utf8');
    const a = source.indexOf('function buildOutstanding('), b = source.indexOf('function buildInsights(', a);
    assert(a > 0 && b > a, 'buildOutstanding extraction boundaries moved');
    const actions = (env, evidenceLocation) => vm.runInNewContext(source.slice(a, b) + ';buildOutstanding', { evidenceLocation, decisionHistory, fs, path, process: { env, platform: process.platform }, Math, JSON, String, Array })(
      [{ severity: 'CRITICAL' }], [], 'rev_fixture', projectA).required_next_actions.join('\n');
    const refused = () => { throw Object.assign(new Error('unresolvable'), { code: 'MOMM_EVIDENCE_LOCATION' }); };
    const failing = actions({ MOMM_EVIDENCE_HOME: home }, refused);
    assert.match(failing, /evidence folder under MOMM_EVIDENCE_HOME/); assert(!failing.includes('.ensemble_reviews/dispositions.jsonl'), failing);
    assert.match(actions({ MOMM_EVIDENCE_HOME: home }, need('evidenceLocation')), /evidence folder under MOMM_EVIDENCE_HOME/);
    assert.match(actions({}, need('evidenceLocation')), /\.ensemble_reviews\/dispositions\.jsonl/);
  });
  await check('logical .ensemble_reviews references map into the resolved folder; project files stay in the project', () => {
    const evidenceFile = need('evidenceFile');
    const dir = expectedDir(home, projectA);
    assert.equal(evidenceFile('.ensemble_reviews/reports/rev_x.json', { root: projectA, dir }), path.join(dir, 'reports', 'rev_x.json'));
    assert.equal(evidenceFile('src/a.js', { root: projectA, dir }), path.join(projectA, 'src', 'a.js'));
    const local = path.join(projectA, '.ensemble_reviews');
    assert.equal(evidenceFile('.ensemble_reviews/reports/rev_x.json', { root: projectA, dir: local }), path.join(projectA, '.ensemble_reviews', 'reports', 'rev_x.json'));
  });

  // A private per-user folder passes; a broadened one is refused exactly as today.
  const homeP = path.join(root, 'home-private');
  await check('a private per-project folder is created under the home, marked with its project, and passes', () => {
    const location = need('evidenceLocation')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: homeP } });
    const verdict = preparePrivateEvidence(location.dir);
    assert.equal(verdict.verified, true);
    const marker = need('recordEvidenceProject')(location);
    assert.equal(marker.created, true);
    const body = JSON.parse(fs.readFileSync(path.join(location.dir, 'project.json'), 'utf8'));
    assert.equal(body.project, real(projectA));
    assert.equal(requirePrivateEvidence(location.dir).verified, true, 'the marker keeps the folder private');
    if (!win) assert.equal(fs.statSync(path.join(location.dir, 'project.json')).mode & 0o077, 0);
    assert.equal(need('recordEvidenceProject')(location).created, false, 'idempotent');
    assert.equal(need('readEvidenceProject')(location.dir), real(projectA));
  });
  await check('a marker naming another project is refused', () => {
    const location = need('evidenceLocation')({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: homeP } });
    const file = path.join(location.dir, 'project.json'), original = fs.readFileSync(file);
    try {
      fs.writeFileSync(file, JSON.stringify({ schema: 'momm-evidence-home/1', project: real(projectB) }));
      assert.throws(() => need('recordEvidenceProject')(location), { code: 'MOMM_EVIDENCE_LOCATION' });
    } finally { fs.writeFileSync(file, original); }
  });
  await check('a broadened evidence home is refused exactly as a broadened project folder is', () => {
    const location = need('evidenceLocation')({ cwd: projectB, env: { MOMM_EVIDENCE_HOME: homeP } });
    preparePrivateEvidence(location.dir);
    if (win) {
      const grant = spawnSync(path.join(process.env.SystemRoot, 'System32', 'icacls.exe'), [location.dir, '/grant', '*S-1-5-32-545:(OI)(CI)RX'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.equal(grant.status, 0, 'disposable broad fixture preparation failed');
    } else fs.chmodSync(location.dir, 0o755);
    assert.throws(() => requirePrivateEvidence(location.dir), (error) => error.code === 'MOMM_EVIDENCE_PERMISSIONS' && /MOMM cannot verify private evidence-folder permissions/.test(error.message));
    assert.throws(() => preparePrivateEvidence(location.dir), { code: 'MOMM_EVIDENCE_PERMISSIONS' });
    // The real dispatcher refuses before reading any input, as it does for a broad project folder.
    const run = node([path.join(scripts, 'multi-review.mjs'), '--governor', 'codex', '--reviewers', 'codex', '--input', 'missing-synthetic-input.txt', '--no-ui'], projectB, { MOMM_EVIDENCE_HOME: homeP });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /MOMM cannot verify private evidence-folder permissions/);
    assert.doesNotMatch(run.stderr, /missing-synthetic-input/);
    assert.equal(fs.existsSync(path.join(projectB, '.ensemble_reviews')), false, 'nothing is created in the project');
  });
  await check('the dispatcher refuses an evidence home inside the project before reading input', () => {
    const inside = path.join(projectA, 'ev');
    const run = node([path.join(scripts, 'multi-review.mjs'), '--governor', 'codex', '--reviewers', 'codex', '--input', 'missing-synthetic-input.txt', '--no-ui'], projectA, { MOMM_EVIDENCE_HOME: inside });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /outside the project/);
    assert.doesNotMatch(run.stderr, /missing-synthetic-input/);
    assert.equal(fs.existsSync(inside), false);
    assert.equal(fs.existsSync(path.join(projectA, '.ensemble_reviews')), false);
  });
  // 1.17.1 R7: a refused evidence home is one plain line on stderr that says why and what to do
  // instead. No JSON wrapper (it doubles every backslash and escapes the quotes of a printed command),
  // no stack frames, exit 1, nothing on stdout. The checks that refuse are the same checks.
  const dispatcherFile = path.join(scripts, 'multi-review.mjs');
  const review = ['--governor', 'codex', '--reviewers', 'codex', '--input', 'missing-synthetic-input.txt', '--no-ui'];
  const plainRefusal = (run) => {
    assert.equal(run.status, 1, String(run.stderr).slice(0, 300));
    assert.equal(run.stdout.trim(), '', 'nothing on stdout');
    const lines = run.stderr.split(/\r?\n/).filter((line) => line.trim());
    assert.equal(lines.length, 1, `one message, got ${lines.length}: ${run.stderr.slice(0, 300)}`);
    assert.doesNotMatch(lines[0], /^\s*[{[]/, `a plain sentence, not a JSON wrapper: ${lines[0].slice(0, 160)}`);
    assert.doesNotMatch(run.stderr, /^\s+at |node:internal|Node\.js v\d/m, 'no stack trace');
    assert.doesNotMatch(lines[0], /missing-synthetic-input/, 'refused before the input is read');
    return lines[0];
  };
  const safeRemedy = /Choose a private folder outside the project, for example one under your user profile \(--evidence-home <dir> or MOMM_EVIDENCE_HOME=<dir>\), or leave the setting out/;
  const broaden = (dir) => {
    if (!win) { fs.chmodSync(dir, 0o755); return; }
    const grant = spawnSync(path.join(process.env.SystemRoot, 'System32', 'icacls.exe'), [dir, '/grant', '*S-1-5-32-545:(OI)(CI)RX'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(grant.status, 0, 'disposable broad fixture preparation failed');
  };
  await check('R7: an evidence home inside the project (literal path) is one plain line with the reason and a safe remedy, on every command', () => {
    const inside = path.join(projectA, 'ev-inside');
    const runs = [['evidence', '--status'], ['evidence', '--protect'], review].map((args) => node([dispatcherFile, ...args, '--evidence-home', inside], projectA));
    runs.push(node([dispatcherFile, ...review], projectA, { MOMM_EVIDENCE_HOME: inside }));
    for (const run of runs) {
      const line = plainRefusal(run);
      assert(line.includes(`${inside}${path.sep}`), `names the folder as it was typed: ${line}`);
      assert.match(line, /must lie outside the project/); assert.match(line, safeRemedy); assert.match(line, /Nothing was read or sent\.$/);
    }
    assert.equal(fs.existsSync(inside), false, 'nothing is created');
    assert.equal(fs.existsSync(path.join(projectA, '.ensemble_reviews')), false);
  });
  await check('R7: an evidence home inside the project by its real path says so in the same plain form', () => {
    const link = path.join(root, 'alias-r7');
    fs.symlinkSync(path.join(root, 'one'), link, win ? 'junction' : 'dir');
    const aliasHome = path.join(link, 'app', 'ev-alias');
    for (const args of [['evidence', '--status'], review]) {
      const line = plainRefusal(node([dispatcherFile, ...args, '--evidence-home', aliasHome], projectA));
      assert(line.includes(`${aliasHome}${path.sep}`), `names the folder as it was typed: ${line}`);
      assert.match(line, /\(real path /); assert.match(line, /must lie outside the project/); assert.match(line, safeRemedy);
    }
    assert.equal(fs.existsSync(path.join(projectA, 'ev-alias')), false, 'nothing is created');
  });
  await check('R7: a non-private evidence home is one plain line with the reason and the exact, unescaped command', () => {
    const homeN = path.join(root, 'home-broad');
    const location = need('evidenceLocation')({ cwd: projectB, env: { MOMM_EVIDENCE_HOME: homeN } });
    preparePrivateEvidence(location.dir); need('recordEvidenceProject')(location);
    broaden(location.dir);
    const line = plainRefusal(node([dispatcherFile, ...review, '--evidence-home', homeN], projectB));
    assert.match(line, /MOMM cannot verify private evidence-folder permissions \((additional_principal|permissions_not_private)\)/);
    assert.match(line, /No permission changes were made/);
    const quoted = `'${homeN.replaceAll("'", win ? "''" : "'\\''")}'`;
    assert(line.includes(`node "<installed-momm>/scripts/multi-review.mjs" evidence --evidence-home ${quoted} --protect`), line);
    // evidence --status answers with its status document: the same reason and command, exit 1, no trace.
    const status = node([dispatcherFile, 'evidence', '--status', '--evidence-home', homeN], projectB);
    assert.equal(status.status, 1); assert.equal(status.stderr.trim(), '');
    const body = JSON.parse(status.stdout);
    assert.equal(body.verified, false);
    assert(body.remediation.includes(`evidence --evidence-home ${quoted} --protect`), body.remediation);
    assert.equal(inspectEvidencePermissions(location.dir).verified, false, 'the refusal changes no permissions');
  });
  await check('R7: an evidence home reached through a link is one plain line that says so, and nothing is written through the link', () => {
    const elsewhere = mk('elsewhere');
    // The project's folder under the home is itself a link or junction.
    const homeL = mk('home-linked');
    fs.symlinkSync(elsewhere, expectedDir(homeL, projectB), win ? 'junction' : 'dir');
    const folder = plainRefusal(node([dispatcherFile, ...review, '--evidence-home', homeL], projectB));
    assert.match(folder, /not a plain directory/); assert.match(folder, /Remove or rename/);
    assert.doesNotMatch(folder, /Run node/, 'evidence --protect refuses a link, so it is not offered as the remedy');
    // A link or junction inside an otherwise private folder.
    const homeC = path.join(root, 'home-holds-link');
    const location = need('evidenceLocation')({ cwd: projectB, env: { MOMM_EVIDENCE_HOME: homeC } });
    preparePrivateEvidence(location.dir); need('recordEvidenceProject')(location);
    fs.symlinkSync(elsewhere, path.join(location.dir, 'zz-link'), win ? 'junction' : 'dir');
    const holds = plainRefusal(node([dispatcherFile, ...review, '--evidence-home', homeC], projectB));
    assert.match(holds, /\((linked_entry|linked_or_special_entry)\)/); assert.match(holds, /Remove the link/);
    assert.doesNotMatch(holds, /Run node/);
    const status = node([dispatcherFile, 'evidence', '--status', '--evidence-home', homeC], projectB);
    assert.equal(status.status, 1);
    assert.match(JSON.parse(status.stdout).remediation, /^Remove the link/);
    // The home is a link that leads nowhere.
    const gone = mk('gone'), dangling = path.join(root, 'home-dangling');
    fs.symlinkSync(gone, dangling, win ? 'junction' : 'dir'); fs.rmdirSync(gone);
    for (const args of [['evidence', '--status'], review]) {
      const line = plainRefusal(node([dispatcherFile, ...args, '--evidence-home', dangling], projectB));
      assert.match(line, /could not be resolved/); assert.match(line, safeRemedy);
    }
    assert.deepEqual(fs.readdirSync(elsewhere), [], 'the link target is untouched');
  });
  await check('R7: --stream keeps stderr as JSON lines for a refused evidence home', () => {
    const run = node([dispatcherFile, ...review, '--stream', '--evidence-home', path.join(projectA, 'ev-inside')], projectA);
    assert.equal(run.status, 1); assert.equal(run.stdout.trim(), '');
    const events = run.stderr.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    assert(events.some((event) => typeof event.error === 'string' && /must lie outside the project/.test(event.error)));
  });
  // What a command that saves evidence does (scripts/run-ci-suites.mjs --save-report resolves the
  // location, prepares it and records the project): each refusal reaches the caller as one printable
  // line through evidenceRefusal(), so it can print that and exit 1 instead of a stack trace.
  await check('R7: every refusal reaches a caller as one printable line through evidenceRefusal(), with its reason', () => {
    const refusal = need('evidenceRefusal'), locate = need('evidenceLocation');
    const caught = (fn) => { try { fn(); } catch (error) { return error; } return assert.fail('expected a refusal'); };
    const nowhere = path.join(root, 'home-dangling-library'), gone = mk('gone-library');
    fs.symlinkSync(gone, nowhere, win ? 'junction' : 'dir'); fs.rmdirSync(gone);
    for (const [reason, value] of [['inside_project', path.join(projectA, 'ev-inside')], ['inside_project', projectA], ['not_absolute', 'relative-evidence'], ['unresolvable', nowhere]]) {
      const error = caught(() => locate({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: value } }));
      assert.equal(error.code, 'MOMM_EVIDENCE_LOCATION'); assert.equal(error.reason, reason, value);
      const line = refusal(error);
      assert.equal(line, error.message); assert.doesNotMatch(line, /[\r\n]/);
      assert.match(line, safeRemedy); assert.match(line, /Nothing was read or sent\.$/);
    }
    const homeB = path.join(root, 'home-broad-library');
    const location = locate({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: homeB } });
    preparePrivateEvidence(location.dir); need('recordEvidenceProject')(location); broaden(location.dir);
    const broad = caught(() => preparePrivateEvidence(location.dir));
    assert.equal(broad.code, 'MOMM_EVIDENCE_PERMISSIONS');
    assert.equal(refusal(broad), broad.message); assert.doesNotMatch(refusal(broad), /[\r\n]/);
    const homeK = mk('home-linked-library');
    fs.symlinkSync(mk('elsewhere-library'), expectedDir(homeK, projectA), win ? 'junction' : 'dir');
    const linked = caught(() => preparePrivateEvidence(locate({ cwd: projectA, env: { MOMM_EVIDENCE_HOME: homeK } }).dir));
    assert.equal(linked.code, 'MOMM_EVIDENCE_PERMISSIONS'); assert.equal(linked.reason, 'invalid_root');
    assert.match(refusal(linked), /not a plain directory/); assert.match(refusal(linked), /Remove or rename/);
    // Anything else is not a refusal: the caller rethrows it.
    for (const other of [new Error('synthetic'), Object.assign(new Error('synthetic'), { code: 'ENOENT' }), { code: 'MOMM_EVIDENCE_LOCATION' }, null, undefined, 'text']) assert.equal(refusal(other), null);
  });
  await check('evidence --protect accepts a marked evidence-home folder and still refuses any other folder', () => {
    const privateStat = { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false, uid: 1, mode: 0o40700, nlink: 1 };
    const markerStat = { ...privateStat, isDirectory: () => false, isFile: () => true, mode: 0o100600 };
    const key = 'a'.repeat(32), target = path.resolve(root, 'synthetic-home', key);
    const fsx = (withMarker) => ({ lstatSync: (p) => { if (path.basename(p) === 'project.json') { if (withMarker) return markerStat; const e = new Error('absent'); e.code = 'ENOENT'; throw e; } return privateStat; }, readdirSync: () => [] });
    assert.equal(protectEvidence(target, { platform: 'linux', uid: 1, fsx: fsx(true) }).changed, false);
    assert.throws(() => protectEvidence(target, { platform: 'linux', uid: 1, fsx: fsx(false) }), { code: 'MOMM_EVIDENCE_PERMISSIONS' });
    assert.throws(() => protectEvidence(path.resolve(root, 'synthetic-home', 'not-a-key'), { platform: 'linux', uid: 1, fsx: fsx(true) }), { code: 'MOMM_EVIDENCE_PERMISSIONS' });
  });

  // End to end: attempts, checks, governor, ledger, scorecard, stats and status all follow the setting.
  const homeE = path.join(root, 'home-e2e'), project = mk('three', 'app');
  const env = { MOMM_EVIDENCE_HOME: homeE };
  const dir = expectedDir(homeE, project);
  const good = 'module.exports = a => a.reduce((s, x) => s + x, 0) / a.length;\n';
  fs.writeFileSync(path.join(project, 'mean.cjs'), good);
  fs.writeFileSync(path.join(project, 'mean.test.cjs'), "const assert = require('assert'); assert.strictEqual(require('./mean.cjs')([2, 4]), 3); console.log('mean ok');\n");
  const runId = 'rev_evidence_home_e2e';
  const writePrivate = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, text, { mode: 0o600 }); };
  await check('end to end: attempt records, reports and logs live under the evidence home', async () => {
    if (typeof loc.evidenceLocation === 'function') {
      const location = loc.evidenceLocation({ cwd: project, env });
      preparePrivateEvidence(location.dir); loc.recordEvidenceProject(location);
    } else preparePrivateEvidence(dir);
    const inputHash = digest(good), startedAt = new Date().toISOString();
    const record = attemptRecord({ agent: 'claude', status: 'success' }, { runId, piece: 'whole', inputHash, pieceHash: inputHash, ordinal: 1, durationMs: 1, startedAt });
    const reference = await withEnv(homeE, () => persistAttempt(project, record));
    assert.equal(reference.path, `.ensemble_reviews/attempts/${runId}-${record.attempt_id}.json`, 'the reference keeps its logical spelling');
    assert(fs.existsSync(path.join(dir, 'attempts', `${runId}-${record.attempt_id}.json`)), 'attempt written under the home');
    const report = { run_id: runId, input_sha256: inputHash, governor: 'codex', test_fixture: 'synthetic evidence-home fixture; no provider was asked',
      reviewers: [{ agent: 'claude', status: 'success', verdict: 'ACCEPT', review_contract: 'momm-peer-review/2', reviewed_scope: [{ quote: 'a.length', assessment: 'The divisor is the element count.' }], suggested_improvements: [] }],
      findings: [], source_snapshot: captureSourceSnapshot(project, good, 'mean.cjs'), quorum: { required: 1, achieved: 1, met: true },
      gate_policy: { strict: false, quorum_required: 1, requested_routes: ['claude'] }, attempt_evidence: [{ ...record, evidence: reference }] };
    const reportText = JSON.stringify(report, null, 2) + '\n';
    writePrivate(path.join(dir, 'reports', `${runId}.json`), reportText);
    writePrivate(path.join(dir, 'review-log.jsonl'), JSON.stringify({ run_id: runId, governor: 'codex', report_path: `.ensemble_reviews/reports/${runId}.json`, report_sha256: digest(reportText), input_sha256: inputHash, reviewer_status: { claude: 'success' } }) + '\n');
  });
  await check('end to end: checks.mjs records the final check under the evidence home', () => {
    const run = node([path.join(scripts, 'checks.mjs'), '--run', runId, '--phase', 'final', '--test', 'mean.test.cjs'], project, env);
    assert.equal(run.status, 0, (run.stderr || run.stdout).slice(0, 300));
    assert(fs.existsSync(path.join(dir, 'verification', `${runId}.json`)));
    assert.match(JSON.parse(run.stdout).path, /^\.ensemble_reviews\/checks\//);
  });
  await check('end to end: governor.mjs --record validates and records completion under the evidence home and rebuilds its ledger', () => {
    const run = node([path.join(scripts, 'governor.mjs'), '--run', runId, '--record'], project, env);
    assert.equal(run.status, 0, (run.stderr || run.stdout).slice(0, 400));
    const result = JSON.parse(run.stdout);
    assert.equal(result.complete, true, JSON.stringify(result.errors));
    assert.equal(result.receipt_path, `.ensemble_reviews/completions/${runId}.json`);
    assert(fs.existsSync(path.join(dir, 'completions', `${runId}.json`)));
    assert.equal(result.ledger_rebuilt, true);
    assert.equal(fileURLToPath(result.ledger_url), path.join(dir, 'ledger.html'));
  });
  await check('end to end: a checks.mjs mutation record (B4) keeps its reverted-bytes snapshot under the evidence home', () => {
    const run = node([path.join(scripts, 'checks.mjs'), '--run', runId, '--phase', 'mutation', '--item', 'c'.repeat(64), '--test', 'mean.test.cjs', '--artifact', 'mean.cjs'], project, env);
    assert.equal(run.status, 0, (run.stderr || run.stdout).slice(0, 300));
    const recorded = JSON.parse(run.stdout).path;
    assert.match(recorded, /^\.ensemble_reviews\/checks\/[^/]+\/check\.json$/);
    const folder = path.join(dir, ...recorded.split('/').slice(1, -1));
    assert(fs.existsSync(path.join(folder, 'source-0.txt')), 'the reverted bytes are kept under the home');
    const body = JSON.parse(fs.readFileSync(path.join(folder, 'check.json'), 'utf8'));
    assert.equal(body.phase, 'mutation');
    assert.match(body.artifacts[0].snapshot.path, /^\.ensemble_reviews\/checks\//);
    assert.equal(fs.existsSync(path.join(project, '.ensemble_reviews')), false);
  });
  await check('end to end: attempt-audit.mjs reads and writes the evidence home', () => {
    const run = node([path.join(scripts, 'attempt-audit.mjs'), runId], project, env);
    assert.equal(run.status, 0, (run.stderr || run.stdout).slice(0, 300));
    const name = JSON.parse(run.stdout).path;
    assert.match(name, /^\.ensemble_reviews\/attempt-audit-/);
    assert(fs.existsSync(path.join(dir, name.slice('.ensemble_reviews/'.length))));
  });
  await check('end to end: ledger.mjs builds from the evidence home and names the project', () => {
    const run = node([path.join(scripts, 'ledger.mjs')], project, env);
    assert.equal(run.status, 0, (run.stderr || run.stdout).slice(0, 300));
    const html = fs.readFileSync(path.join(dir, 'ledger.html'), 'utf8');
    assert(html.includes(runId));
    assert(html.includes(real(project).replaceAll('\\', '/')), 'the page names the project the folder belongs to');
  });
  await check('end to end: scorecard, --stats and evidence --status follow the setting', async () => {
    const card = await withEnv(homeE, () => buildScorecard(project));
    assert.equal(card.ensemble.runs, 1);
    fs.appendFileSync(path.join(dir, 'dispositions.jsonl'), JSON.stringify({ run_id: runId, reviewer: 'claude', suggestion: 'synthetic', disposition: 'applied', reason: 'synthetic' }) + '\n', { mode: 0o600 });
    const stats = node([path.join(scripts, 'multi-review.mjs'), '--stats'], project, env);
    assert.equal(stats.status, 0);
    assert.match(stats.stdout, /claude/);
    const status = node([path.join(scripts, 'multi-review.mjs'), 'evidence', '--status'], project, env);
    const body = JSON.parse(status.stdout);
    assert.equal(body.evidence, dir);
    assert.equal(body.exists, true);
    assert.equal(body.verified, true, JSON.stringify(body));
    const flag = node([path.join(scripts, 'multi-review.mjs'), 'evidence', '--status', '--evidence-home', homeE], project);
    assert.equal(JSON.parse(flag.stdout).evidence, dir, '--evidence-home sets the same location');
  });
  await check('end to end: nothing was written inside the project', () => {
    assert.equal(fs.existsSync(path.join(project, '.ensemble_reviews')), false);
  });
  await check('default evidence --status still reports <cwd>/.ensemble_reviews', () => {
    const status = node([path.join(scripts, 'multi-review.mjs'), 'evidence', '--status'], project);
    const body = JSON.parse(status.stdout);
    // The child reports its own working directory, which the OS gives in its physical spelling (macOS:
    // /private/var for the /var temp folder, CI run 36667179658); compare the folder, not one spelling of it.
    assert.equal(path.basename(body.evidence), '.ensemble_reviews');
    assert.equal(real(path.dirname(body.evidence)), real(project));
    assert.equal(body.exists, false);
    assert.equal(Object.hasOwn(body, 'evidence_home'), false, 'default output is unchanged');
  });
  await check('inspection still sees the evidence home as private after the whole flow', () => {
    assert.equal(inspectEvidencePermissions(dir).verified, true);
  });

  // Follow-up: the probe ledger and the updater's review-log search follow the same setting.
  const { recordProbe, latestProbes, latestModalityProbes } = await import('./probes.mjs');
  const probeProject = mk('four', 'app'), probeHome = path.join(root, 'home-probes');
  const probeDir = expectedDir(probeHome, probeProject);
  await check('probes.mjs records to and reads from the evidence home, creating it private', async () => {
    const at = new Date().toISOString();
    const written = await withEnv(probeHome, () => recordProbe(probeProject, { cli: 'codex', schema: 'momm-probe/1', at, verdict: 'pass' }));
    assert.equal(written, path.join(probeDir, 'probes.jsonl'));
    assert.equal(fs.existsSync(path.join(probeProject, '.ensemble_reviews')), false, 'nothing is written inside the project');
    assert.equal(inspectEvidencePermissions(probeDir).verified, true, 'a folder the probe creates is private');
    assert.equal(JSON.parse(fs.readFileSync(path.join(probeDir, 'project.json'), 'utf8')).project, real(probeProject));
    assert.equal((await withEnv(probeHome, () => latestProbes(probeProject))).codex.at, at);
    assert.deepEqual(await withEnv(probeHome, () => latestModalityProbes(probeProject)), {});
    assert.deepEqual(await withEnv(undefined, () => latestProbes(probeProject)), {}, 'the default location is still the project folder');
  });
  await check('probes.mjs refuses an evidence home inside the project and writes nothing', async () => {
    const inside = path.join(probeProject, 'ev');
    await withEnv(inside, () => assert.throws(() => recordProbe(probeProject, { cli: 'codex', schema: 'momm-probe/1', at: new Date().toISOString(), verdict: 'pass' }), { code: 'MOMM_EVIDENCE_LOCATION' }));
    assert.equal(fs.existsSync(inside), false);
    assert.equal(fs.existsSync(path.join(probeProject, '.ensemble_reviews')), false);
  });
  const update = await import('./update.mjs');
  await check('update.mjs keeps its own copy of the location rule, and it agrees with evidence-location.mjs', () => {
    assert.equal(typeof update.reviewLogFor, 'function', 'update.mjs must export reviewLogFor (self-contained copy of the rule)');
    const aliasApp = path.join(root, 'alias-of-one', 'app');
    const cases = [
      [projectA, {}], [projectA, { MOMM_EVIDENCE_HOME: '' }], [projectA, { MOMM_EVIDENCE_HOME: home }], [projectB, { MOMM_EVIDENCE_HOME: home }],
      [aliasApp, { MOMM_EVIDENCE_HOME: home }], [projectA, { MOMM_EVIDENCE_HOME: 'relative-evidence' }], [projectA, { MOMM_EVIDENCE_HOME: path.join(projectA, 'inside') }],
      [projectA, { MOMM_EVIDENCE_HOME: projectA }], [projectA, { MOMM_EVIDENCE_HOME: path.join(aliasApp, 'evidence') }], [path.join(root, 'no-such-project'), { MOMM_EVIDENCE_HOME: home }],
      [projectA, { MOMM_EVIDENCE_HOME: path.join(root,'home-dangling-library') }], [projectA, { MOMM_EVIDENCE_HOME: path.join(path.dirname(projectA),'APP','private-evidence') }],
    ];
    for (const [cwd, env] of cases) {
      let expected;
      try { expected = path.join(need('evidenceDir')({ cwd, env }), 'review-log.jsonl'); } catch { expected = null; }
      assert.equal(update.reviewLogFor(cwd, env), expected, `${path.relative(root, cwd)} with ${JSON.stringify(env.MOMM_EVIDENCE_HOME ?? null)}`);
    }
  });
  await check('update.mjs --check-all reads the review log from the evidence home', () => {
    fs.appendFileSync(path.join(dir, 'review-log.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), run_id: 'rev_evidence_home_later', reviewer_status: { claude: 'success' } }) + '\n');
    const result = update.lastSuccessfulReviews([project], { MOMM_EVIDENCE_HOME: homeE });
    assert.equal(result.present, true);
    assert.equal(result.file, path.join(dir, 'review-log.jsonl'));
    assert.equal(result.routes.claude?.run_id, 'rev_evidence_home_later');
    const refused = update.lastSuccessfulReviews([project], { MOMM_EVIDENCE_HOME: path.join(project, 'inside') });
    assert.equal(refused.present, false, 'a refused setting reads nothing, not the in-project folder');
    assert.deepEqual(refused.searched, []);
  });
} finally {
  const resolved = path.resolve(root), temporary = path.resolve(os.tmpdir());
  assert(resolved.startsWith(temporary + path.sep) && path.basename(resolved).startsWith('momm-evidence-location-test-'));
  fs.rmSync(resolved, { recursive: true, force: true });
}
await check('POSIX physical ancestor identities refuse aliases and unavailable metadata',posixIdentityControls);
await check('a failed native probe never advertises a successful observation',nativeProbeMetadataControl);
await check('standalone updater and evidence resolver enforce the same modeled physical identities',()=>posixIdentityControls(true));
await check('real source files with device-like basenames can receive source-bound check records',sourceAliasRecords);
await check('inspection errors never become verified absence',inspectionErrors);
await check('portable references refuse traversal, Windows aliases and devices before access',portableReferences);
const failed = checks.filter((c) => !c.passed);
console.log(JSON.stringify({ node: process.version, passed: checks.length - failed.length, total: checks.length, native_case_probe:nativeCaseProbe, checks }, null, 2));
process.exitCode = failed.length ? 1 : 0;
