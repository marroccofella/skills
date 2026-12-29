import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {pathEntryOutside, windowsReviewerInstallDirs} from './process-scope.mjs';
delete process.env.MOMM_EVIDENCE_HOME; // test isolation: this suite decides where its fixtures' evidence lives
const source = fs.readFileSync(new URL('./setup-ui.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function parseVersion('), end = source.indexOf('// Returns true only if a terminal');
assert(start >= 0 && end > start);
const passed = [], failures = [];
function sessionCore(js){const begin=js.indexOf('let reviewerSessionValidated='),end=js.indexOf('let capabilities =',begin);assert(begin>=0&&end>begin,'shared session source is included');return js.slice(begin,end);}
async function test(name, fn) {
  let deadline;
  try { await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('Test did not settle within 30 seconds')),30_000);})]); passed.push(name); }
  catch (e) { failures.push({name,error:e.message,stack:String(e.stack||'').split('\n').slice(1,4).map(l=>l.trim())}); }
  finally { clearTimeout(deadline); }
}
// vm-context values carry foreign prototypes, so structural checks compare JSON.
const same=(actual,expected,message)=>assert.equal(JSON.stringify(actual),JSON.stringify(expected),message);
async function report(grok = {code:0,stdout:'{}'}, grokPath = 'grok') {
  const calls = [];
  const context = vm.createContext({
    Date, process, maintenanceCache:null, localVersionsFile:'versions.json', publishedVersionsUrl:'manifest', skillsRoot:'.',
    fs:{readFileSync:()=>'{"momm":"1.15.0"}',existsSync:()=>true}, path:{join:(...p)=>p.join('/')},
    os:{platform:()=>process.platform,release:()=>'',arch:()=>''},
    providers:Object.fromEntries(['codex','claude','gemini','antigravity','copilot','grok'].map(a=>[a,{}])),
    safeDetail:s=>String(s || ''),
    readiness:async governor => { calls.push(governor); return {routes:['codex','claude','gemini','antigravity','copilot','grok'].map(agent=>agent===governor?{agent,role:'governor'}:{agent,version:'1.0.0',installed:true,ready:false})}; },
    resolveCommand:()=>grokPath, runCommand:async(cmd,args)=>cmd===grokPath?grok:{code:0,stdout:args.includes('status')?'':'1.0.0'},
    detectInstallation:()=>({kind:'native',path:null}),
    actionCommand:()=>null,
  });
  vm.runInContext(source.slice(start,end)+'\nfetchJson=async()=>({version:"1.0.0"}); this.core={maintenanceReport,compareVersions};',context);
  return {value:await context.core.maintenanceReport('codex'),calls,compare:context.core.compareVersions};
}
await test('native updater clears previous activity only after a decision', async()=>{
  const app=fs.readFileSync(new URL('../assets/setup-ui/app.js',import.meta.url),'utf8');
  let listener,receipt;
  const nodes={};
  const querySelector=id=>nodes[id]??={innerHTML:'old',textContent:'old'};
  const code=app.slice(app.indexOf("standardNativeButton?.addEventListener('click'")).split('\n});')[0]+'\n});';
  vm.runInNewContext(code,{standardNativeButton:{addEventListener:(type,fn)=>listener=fn},document:{querySelector},launchAction:async()=>receipt,standardBatchProgress:{},ACTION_LABELS:{},ACTION_REASONS:{}});
  for(receipt of [null,{status:'launch_requested'},{status:'blocked'}]){
  const a=querySelector('#standard-update-activity'),e=querySelector('#standard-update-elapsed');
  a.innerHTML=e.textContent='old';await listener();assert.equal(a.innerHTML,receipt?'':'old');assert.equal(e.textContent,receipt?'':'old');
  }
});
await test('inventory includes the controller version without self review',async()=>{const r=await report();assert.equal(r.value.cli_updates.length,6);assert.equal(r.value.cli_updates.find(x=>x.agent==='codex').current,'1.0.0');assert(r.calls.includes('other'));});
await test('Grok maintenance works with a resolved executable outside PATH',async()=>{
  const r=await report({code:0,stdout:'{"latestVersion":"1.0.0","updateAvailable":false}'},'C:/fixture/.grok/bin/grok.exe');
  assert.equal(r.value.cli_updates.find(x=>x.agent==='grok').status,'current');
});
for (const [name,result] of Object.entries({empty:{code:0,stdout:'{}'},exit_failure:{code:1,stdout:'{"latestVersion":"1.0.0","updateAvailable":false}'},malformed:{code:0,stdout:'not json'},missing_boolean:{code:0,stdout:'{"latestVersion":"1.0.0"}'},timeout:{code:null,timedOut:true,stdout:'{}'}})) {
  await test(`Grok ${name} never reports current`,async()=>{const r=await report(result);assert.equal(r.value.cli_updates.find(x=>x.agent==='grok').status,'unknown');});
}
// Gate rev_20260919023950_h6hn installed-null-on-missing-route: a route the readiness report did not
// mention is UNKNOWN (failed discovery is not proof of absence), never "missing" beside installed:null;
// only a route reported as not installed is missing, and that one says installed:false.
await test('an unreported route is unknown, a reported absence is missing, and the two fields never contradict',async()=>{
  const context=vm.createContext({Date,process,maintenanceCache:null,localVersionsFile:'versions.json',publishedVersionsUrl:'manifest',skillsRoot:'.',
    fs:{readFileSync:()=>'{"momm":"1.15.0"}',existsSync:()=>true},path:{join:(...p)=>p.join('/')},os:{platform:()=>process.platform,release:()=>'',arch:()=>''},
    providers:Object.fromEntries(['codex','claude','gemini','antigravity','copilot','grok'].map(a=>[a,{}])),safeDetail:s=>String(s||''),
    readiness:async()=>({routes:[{agent:'codex',version:'1.0.0',installed:true,ready:true},{agent:'claude',installed:false,ready:false},{agent:'gemini',installed:null,version:null,version_status:'timeout',ready:false}]}),
    resolveCommand:()=> 'grok',runCommand:async(cmd,args)=>({code:0,stdout:args.includes('status')?'':'1.0.0'}),detectInstallation:()=>({kind:'native',path:null}),actionCommand:()=>null});
  vm.runInContext(source.slice(start,end)+'\nfetchJson=async()=>({version:"1.0.0"}); this.run=maintenanceReport;',context);
  const rows=Object.fromEntries((await context.run('other')).cli_updates.map(row=>[row.agent,row]));
  assert.equal(rows.claude.installed,false);assert.equal(rows.claude.status,'missing');
  assert.equal(rows.gemini.installed,null);assert.equal(rows.gemini.status,'unknown');
  for(const agent of ['antigravity','copilot','grok']){assert.equal(rows[agent].installed,null,agent);assert.equal(rows[agent].status,'unknown',`${agent}: an unreported route must not read as missing`);}
  for(const row of Object.values(rows))assert.equal(row.status==='missing',row.installed===false,`${row.agent}: status and installed disagree`);
});
await test('Antigravity latest is unknown, not assumed managed',async()=>{const r=await report();assert.equal(r.value.cli_updates.find(x=>x.agent==='antigravity').status,'unknown');});
await test('prerelease sorts before stable',async()=>{const r=await report();assert.equal(r.compare('1.0.0-beta.1','1.0.0'),-1);assert.equal(r.compare('1.0.0-beta.2','1.0.0-beta.10'),-1);});
await test('valid native latest result is current',async()=>{const r=await report({code:0,stdout:'{"latestVersion":"1.0.0","updateAvailable":false}'});assert.equal(r.value.cli_updates.find(x=>x.agent==='grok').status,'current');});
await test('explicit native update availability survives equal semantic versions',async()=>{const r=await report({code:0,stdout:'{"latestVersion":"1.0.0","updateAvailable":true}'});assert.equal(r.value.cli_updates.find(x=>x.agent==='grok').status,'update_available');});
await test('installation discovery preserves npm and refuses unknown shims',()=>{
  const begin=source.indexOf('const npmPackages ='), finish=source.indexOf('function actionNote(');
  assert(begin>=0 && finish>begin);
  const context=vm.createContext({fs,path,process,Buffer,pathEntryOutside,windowsReviewerInstallDirs,platformKey:()=> 'win32',providers:{codex:{update:{win32:'unused'}},gemini:{update:{win32:'unused'}}}});
  vm.runInContext(source.slice(begin,finish)+'\nthis.detect=detectInstallation;this.action=actionCommand;',context);
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'momm-update-origin-'));
  try {
    fs.writeFileSync(path.join(temp,'codex.cmd'),'@echo NOT_EXECUTED');
    assert.equal(context.detect('codex',{Path:temp},'win32').kind,'unknown');
    const pkg=path.join(temp,'node_modules/@openai/codex');fs.mkdirSync(pkg,{recursive:true});
    fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({name:'@openai/codex'}));
    assert.equal(context.detect('codex',{Path:temp},'win32').kind,'npm');
    context.process={platform:'win32',env:{Path:temp}};
    assert.equal(context.action('codex','update'),`npm install -g --prefix '${temp}' @openai/codex@latest`);
    fs.writeFileSync(path.join(temp,'gemini.exe'),'not executable; discovery fixture');
    assert.equal(context.action('gemini','update'),null,'unknown native Gemini must not create shadow npm installation');
    assert.equal(context.action('codex;bad','update'),null);
    const local=path.join(temp,'node_modules/.bin');fs.mkdirSync(local,{recursive:true});fs.writeFileSync(path.join(local,'codex.cmd'),'@echo fixture');
    context.process={platform:'win32',env:{Path:local}};
    assert.equal(context.action('codex','update'),null,'project local wrapper must not select global npm');
    fs.writeFileSync(path.join(temp,'grok.exe'),Buffer.from('MZfixture'));
    context.process={platform:'win32',env:{Path:temp}};
    context.providers.grok={};
    assert.equal(context.action('grok','update'),`& '${path.join(temp,'grok.exe')}' update --stable`);
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});
const client=fs.readFileSync(new URL('../assets/setup-ui/app.js',import.meta.url),'utf8');
await test('POSIX discovery excludes Homebrew casks and skips non-executable PATH entries',()=>{
  const begin=source.indexOf('const npmPackages ='),finish=source.indexOf('function actionCommand(');
  const seen=[];
  const fakeFs={...fs,statSync:()=>({isFile:()=>true}),accessSync:file=>{seen.push(file);if(file.startsWith('/blocked/'))throw Error('not executable');},
    realpathSync:()=>'/opt/homebrew/Caskroom/grok/1.0.30/grok'};
  const c=vm.createContext({fs:fakeFs,path:path.posix,process,Buffer});
  vm.runInContext(source.slice(begin,finish)+'\nthis.detect=detectInstallation;',c);
  const result=c.detect('grok',{PATH:'/blocked:/opt/homebrew/bin'},'darwin');
  assert.equal(result.kind,'homebrew');assert.equal(result.path,'/opt/homebrew/bin/grok');assert.equal(seen.length,2);
});
await test('known package-manager native shims are not self-updating installations',()=>{
  const begin=source.indexOf('const npmPackages ='),finish=source.indexOf('function actionCommand(');
  for(const resolved of ['/fixture/.volta/bin/volta-shim','/fixture/scoop/shims/codex.exe','/fixture/chocolatey/bin/codex.exe']){
    const fakeFs={...fs,statSync:()=>({isFile:()=>true}),accessSync(){},realpathSync:()=>resolved,readFileSync(){throw Error('no npm metadata');},openSync:()=>7,readSync:(_fd,b)=>{Buffer.from('MZxx').copy(b);return 4;},closeSync(){}};
    const c=vm.createContext({fs:fakeFs,path:path.posix,process,Buffer});vm.runInContext(source.slice(begin,finish)+';this.detect=detectInstallation;',c);
    assert.notEqual(c.detect('codex',{PATH:'/fixture/bin'},'linux').kind,'native',resolved);
  }
});
// 1.17.1 R10: the production version watch, sliced from setup-ui.mjs and bound to a fixture dispatcher
// (`<staleRoot>/<name>/scripts/multi-review.mjs`). `lines` collects what the server would print.
const staleRoot=fs.mkdtempSync(path.join(os.tmpdir(),'momm-stale-notice-'));
process.on('exit',()=>fs.rmSync(staleRoot,{recursive:true,force:true}));
function staleDispatcher(name,version,prefix=''){
  const file=path.join(staleRoot,name,'scripts','multi-review.mjs');
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${prefix}const MOMM_VERSION = "${version}";\n`);
  return file;
}
function staleSlice(){
  const a=source.indexOf('// --- Stale Setup Center notice'),b=source.indexOf('\nfunction createServer(',a);
  assert(a>=0&&b>a,'the stale-notice section must sit directly before createServer in setup-ui.mjs');
  return source.slice(a,b);
}
function versionWatch(file,closedConsole=null){
  const lines=[];
  const c=vm.createContext({fs,Buffer,Math,String,dispatcherScript:file,process:{stderr:{write:text=>{lines.push(String(text));if(closedConsole)throw new Error(closedConsole);}}}});
  vm.runInContext(staleSlice()+';this.check=setupCenterVersion;this.read=installedDispatcherVersion;',c);
  return {check:c.check,read:c.read,lines};
}
let defaultWatch=null;
function handler(body,token=true,extra={},bootstrap={status:'prerequisites_missing',installation:{route:'legacy_bootstrap'}}) {
  const a=source.indexOf('function createServer('),b=source.indexOf('// The dispatcher',a);assert(a>=0&&b>a);
  let launched=0;
  const context=vm.createContext({...{URL,process,os,jobs:new Map(),recentReviewerResults:()=>({}),governors:new Set(['codex']),http:{createServer:fn=>fn},isLoopback:()=>true,isAllowedHost:()=>true,authorized:()=>token,
    sendJson:(_,status,value)=>({status,value}),readBody:async()=>body,actionCommand:()=> 'codex update',launchTerminal:()=>{launched++;return true;},
    dispatcherScript:'dispatcher',runNode:async()=>({code:0,stdout:JSON.stringify({routes:[{agent:'codex',installed:false,readiness_status:'launcher_not_found'}]})}),
    actionNote:()=>'',readiness:async()=>({routes:[]}),safeDetail:s=>s,
    // 1.16: module-level singletons the server reads; absent under test so the routes must degrade, not throw.
    ledgerWatcher:{status:()=>({watching:true,last_regenerated_at:'2026-09-13T00:00:00.000Z'})},updateClock:null,setupPointer:null,
    // 1.16 cross-links: the static allowlist and the ledger route are stubbed so the dispatch itself is what is under test.
    STATIC_ASSETS:{'/':['index.html','text/html; charset=utf-8'],'/momm-theme.css':['momm-theme.css','text/css; charset=utf-8'],'/styles.css':['styles.css','text/css; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8']},
    loadSetupAssets:()=>(_,file,contentType)=>({status:200,asset:file,contentType}),serveLedger:async()=>({status:200,ledger:true}),ledgerFileUrl:()=>'file:///C:/proj/.ensemble_reviews/ledger.html',Object,
    guidanceSnapshot:()=>({project:null}),usageReport:()=>({rows:[]}),clockSnapshot:()=>({}),saveGuidance:()=>({status:200,value:{}}),handleUpdateClock:async()=>({status:503,value:{error:'no clock'}}),GUIDANCE_BODY_LIMIT:65536,
    // 1.16 E7: the Modalities routes hand the handler's status through untouched.
    capabilitiesSnapshot:async()=>({status:200,value:{routes:{codex:{}},blockers:[]}}),handleCapabilities:async(body)=>({status:body?.op==='probe'&&body.generate&&body.consent!==true?409:200,value:{op:body?.op}}),
    // bootstrap hardening: the skills update route asks the separately trusted helper before launching anything.
    bootstrapStatus:async()=>bootstrap,fs:{existsSync:()=>true},path:{join:(...a)=>a.join('/')},skillsRoot:'.',runCommand:async()=>({code:0,stdout:''}),
    maintenanceReport:async()=>({cli_updates:[]}),triggerClock:()=>Promise.resolve(null),maintenanceCache:null,
    // 1.17.1 R10: the status and maintenance routes call the production version watch, on a fixture dispatcher.
    setupCenterVersion:(defaultWatch??=versionWatch(staleDispatcher('default','1.17.1'))).check},...extra});
  const serve=vm.runInContext(source.slice(a,b)+';createServer()',context);
  return {serve,launches:()=>launched};
}
await test('private session, job and ledger routes refuse unauthenticated local clients',async()=>{
  const launchCapability=crypto.randomBytes(24).toString('hex');
  const h=handler({},false,{sessionToken:launchCapability,platformKey:()=> 'test',providers:{},jobs:new Map()});
  for(const url of ['/api/session','/api/job/synthetic','/ledger']) {
    const r=await h.serve({method:'GET',url,socket:{}},{});
    assert.equal(r.status,403,url);assert(!JSON.stringify(r).includes(launchCapability));
  }
});
await test('malformed request target returns a bounded error rather than rejecting the server callback',async()=>{
  const h=handler({},false);
  for(const url of ['http://[','http://%'])assert.equal((await h.serve({method:'GET',url,socket:{}},{})).status,400);
});
await test('ledger navigation ticket is authenticated, expiring and single use',async()=>{
  let now=1000,serial=0;
  const h=handler({},false,{authorized:req=>req.headers?.['x-momm-token']==='fixture-session',Date:{now:()=>now},crypto:{randomBytes:()=>({toString:()=>String(++serial).padStart(48,'0')})}});
  const request=(method,url,auth=false)=>h.serve({method,url,socket:{},headers:auth?{'x-momm-token':'fixture-session'}:{}},{});
  assert.equal((await request('POST','/api/ledger-ticket')).status,403);
  const first=await request('POST','/api/ledger-ticket',true);assert.equal(first.status,200);
  assert.equal((await request('GET',first.value.url)).status,200);
  assert.equal((await request('GET',first.value.url)).status,403);
  const second=await request('POST','/api/ledger-ticket',true);now+=60001;
  assert.equal((await request('GET',second.value.url)).status,403);
});
await test('browser bootstrap takes authority only from private fragment or tab storage',()=>{
  const js=fs.readFileSync(new URL('../assets/setup-ui/app.js',import.meta.url),'utf8');
  const a=js.indexOf('function launchToken() {'),b=js.indexOf('\n(async () =>',a);assert(a>=0&&b>a);
  const token='a'.repeat(48),stored=new Map(),history=[];
  const location={hash:`#momm-token=${token}`,pathname:'/',search:''};
  const c=vm.createContext({URLSearchParams,location,sessionStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)},history:{replaceState:(_a,_b,url)=>history.push(url)}});
  vm.runInContext(js.slice(a,b)+';this.read=launchToken;',c);
  assert.equal(c.read(),token);assert.deepEqual(history,['/']);
  location.hash='';assert.equal(c.read(),token,'same-tab return from ledger retains authorization');
  stored.clear();assert.throws(()=>c.read(),/private Setup Center launch link/);
  location.hash='#momm-token=invalid';assert.throws(()=>c.read(),/private Setup Center launch link/);
  const established=js.indexOf('session = { token: launchToken() }'),sessionRead=js.indexOf('await api("/api/session")');
  assert(established>=0&&sessionRead>established,'The launch capability must be established before the session read');
  assert(js.includes('api("/api/ledger-ticket"'));assert(!js.includes('document.cookie'));
});
// Gate rev_20260918172020_ehti session-token-clobber: mutations read session.token, so
// the in-memory launch capability must survive bootstrap even when the session
// reply does not repeat the secret.
await test('bootstrap keeps the launch capability when the session reply omits or changes the token',async()=>{
  const js=fs.readFileSync(new URL('../assets/setup-ui/app.js',import.meta.url),'utf8');
  const apiStart=js.indexOf('async function api('),apiEnd=js.indexOf('\nfunction reviewerRoutes(',apiStart);
  const bootStart=js.indexOf('function launchToken() {'),bootEnd=js.indexOf('\n// A private launch link',bootStart);
  assert(apiStart>=0&&apiEnd>apiStart&&bootStart>=0&&bootEnd>bootStart);
  const token='c'.repeat(48);
  for(const reply of [{platform:'test',providers:{codex:{}}},{token:'d'.repeat(48),platform:'test',providers:{codex:{}}}]) {
    const requests=[];let finish;const started=new Promise(resolve=>{finish=resolve;});
    const c=vm.createContext({URLSearchParams,location:{hash:`#momm-token=${token}`,pathname:'/',search:''},
      sessionStorage:{getItem:()=>null,setItem(){}},history:{replaceState(){}},
      fetch:async(url,options)=>{requests.push({url,headers:options.headers});return {ok:true,json:async()=>url==='/api/session'?reply:{url:'/ledger?ticket='+'0'.repeat(48)}};},
      refresh:async()=>{},syncStandardInstall(){},loadMaintenance(){},loadGuidance(){},loadUsage(){},loadUpdateClock(){},loadCapabilities(){finish(null);},
      window:{},summary:{},showToast:message=>finish(message)});
    vm.runInContext('var session=null;'+sessionCore(js)+js.slice(apiStart,apiEnd)+js.slice(bootStart,bootEnd)+';this.call=api;this.current=()=>session;',c);
    assert.equal(await started,null,'bootstrap must complete');
    assert.equal(requests[0].headers['X-MOMM-Token'],token,'the session read itself carries the launch capability');
    await c.call('/api/ledger-ticket',{method:'POST',body:'{}'});
    assert.equal(requests.at(-1).headers['X-MOMM-Token'],token,'a later mutation must still carry the launch capability');
    assert.equal(c.current().token,token);assert.equal(c.current().platform,'test');
  }
});
// Gate rev_20260918185005_hwu4 stale-launch-token: a capability the server has rejected can
// never become valid again (each launch mints a new one), so it must not stay in tab
// storage to be re-sent on every reload. A failure that is not a rejection keeps it.
await test('a rejected stored launch token is forgotten; a transient failure keeps it; a new link recovers',async()=>{
  const js=fs.readFileSync(new URL('../assets/setup-ui/app.js',import.meta.url),'utf8');
  const apiStart=js.indexOf('async function api('),apiEnd=js.indexOf('\nfunction reviewerRoutes(',apiStart);
  const bootStart=js.indexOf('function launchToken() {'),bootEnd=js.indexOf('\n// A private launch link',bootStart);
  assert(apiStart>=0&&apiEnd>apiStart&&bootStart>=0&&bootEnd>bootStart);
  const stale='a'.repeat(48),fresh='b'.repeat(48),stored=new Map([['momm-local-session',stale]]);
  const load=async(hash,respond)=>{
    const requests=[], nodes=new Map();let finish;const done=new Promise(resolve=>{finish=resolve;});
    const c=vm.createContext({URLSearchParams,location:{hash,pathname:'/',search:''},
      sessionStorage:{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},history:{replaceState(){}},
      fetch:async(url,options)=>{requests.push(options.headers['X-MOMM-Token']);return respond(options.headers['X-MOMM-Token']);},
      refresh:async()=>{},syncStandardInstall(){},loadMaintenance(){},loadGuidance(){},loadUsage(){},loadUpdateClock(){},loadCapabilities(){finish(null);},
      window:{},document:{querySelector:key=>{if(!nodes.has(key))nodes.set(key,{});return nodes.get(key);}},summary:{},showToast:message=>finish(message)});
    vm.runInContext('var session=null;'+sessionCore(js)+js.slice(apiStart,apiEnd)+js.slice(bootStart,bootEnd),c);
    return {message:await done,requests,nodes};
  };
  const server=token=>token===fresh?{ok:true,status:200,json:async()=>({platform:'test',providers:{}})}
    :{ok:false,status:403,json:async()=>({error:'Use the private Setup Center launch link from your terminal.'})};
  const outage=await load('',async()=>{throw new TypeError('Failed to fetch');});
  assert.match(outage.message,/Failed to fetch/);assert.equal(stored.get('momm-local-session'),stale,'an unreachable server is not a rejection');
  const unavailable=await load('',async()=>({ok:false,status:503,json:async()=>({error:'busy'})}));
  assert.equal(unavailable.message,'busy');assert.equal(stored.get('momm-local-session'),stale,'only an explicit rejection forgets the token');
  const rejected=await load('',server);
  assert.deepEqual(rejected.requests,[stale]);assert.match(rejected.message,/private Setup Center launch link/);
  assert.equal(stored.has('momm-local-session'),false,'a rejected token must not stay in tab storage');
  const reloaded=await load('',server);
  assert.deepEqual(reloaded.requests,[],'the rejected token must not be sent again on reload');
  assert.match(reloaded.message,/private Setup Center launch link/);
  assert.equal(reloaded.nodes.get('#install-standard').disabled,true);
  assert.equal(reloaded.nodes.get('#standard-install-result').hidden,false);
  assert.match(reloaded.nodes.get('#standard-install-summary').textContent,/launcher.*private tab/);
  const recovered=await load(`#momm-token=${fresh}`,server);
  assert.equal(recovered.message,null);assert.deepEqual(recovered.requests,[fresh]);assert.equal(stored.get('momm-local-session'),fresh);
  // A newer token stored by a fresh link is never removed by an older page's rejection.
  stored.set('momm-local-session',stale);
  const raced=await load('',async token=>{stored.set('momm-local-session',fresh);return server(token);});
  assert.match(raced.message,/launch link/);assert.equal(stored.get('momm-local-session'),fresh);
});
await test('real loopback HTTP refuses private reads and admits exactly one ticket navigation',async()=>{
  const capability=crypto.randomBytes(24).toString('hex');let ledgerReads=0;
  const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  const h=handler({},false,{http,crypto,authorized:req=>req.headers['x-momm-token']===capability,sessionToken:capability,
    platformKey:()=> 'synthetic',providers:{},jobs:new Map(),sendJson:json,
    serveLedger:res=>{ledgerReads++;json(res,200,{synthetic_ledger:true});}});
  const server=h.serve;
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const request=(method,url,token)=>new Promise((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:url,method,headers:token?{'X-MOMM-Token':token}:{}},res=>{
        let body='';res.setEncoding('utf8');res.on('data',b=>{body+=b;});res.on('error',reject);res.on('end',()=>{try{resolve({status:res.statusCode,value:JSON.parse(body)});}catch(e){reject(e);}});
      });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(new Error('Synthetic HTTP deadline')));req.end();
    });
    for(const url of ['/api/session','/api/job/known','/ledger'])assert.equal((await request('GET',url)).status,403);
    assert.equal((await request('GET','/api/session','wrong')).status,403);
    assert.equal((await request('GET','/api/session',capability)).status,200);
    const ticket=await request('POST','/api/ledger-ticket',capability);assert.equal(ticket.status,200);
    assert.equal((await request('GET',ticket.value.url)).status,200);
    assert.equal((await request('GET',ticket.value.url)).status,403);assert.equal(ledgerReads,1);
  } finally {if(server.listening)await new Promise(resolve=>server.close(resolve));}
});
await test('update endpoint requires the exact confirmed command',async()=>{
  const h=handler({provider:'codex',action:'update'});
  const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});assert.equal(r.status,409);assert.equal(h.launches(),0);
});
await test('matching action confirmation launches and supplied mismatches never launch',async()=>{
  for(const action of ['update','install','login']){const h=handler({provider:'codex',action,expected_command:'codex update'});const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});assert.equal(r.status,202);assert.equal(h.launches(),1);}
  for(const provider of ['codex','skills']){const h=handler({provider,action:provider==='skills'?'update':'login',expected_command:'different command'});const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});assert.equal(r.status,409);assert.equal(h.launches(),0);}
});
await test('install rechecks discovery and refuses present, inconclusive and malformed results',async()=>{
  for(const stdout of ['{"routes":[{"agent":"codex","installed":true}]}','{"routes":[{"agent":"codex","installed":null}]}','{}']) {
    const h=handler({provider:'codex',action:'install',expected_command:'codex update'},true,{runNode:async()=>({code:0,stdout})});
    const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});
    assert.equal(r.status,409);assert.equal(h.launches(),0);assert.equal(r.value.receipt.reason,'discovery_changed');
  }
});
await test('update observation reads only the named local CLI and requires the private session',async()=>{
  let launches=0;
  const extra={providers:{codex:{}},parseVersion:s=>s,runNode:async(script,args)=>{
    launches++;same(Array.from(args),['--preflight','--governor','other','--reviewers','codex']);
    return {code:0,stdout:JSON.stringify({routes:[{agent:'codex',installed:true,version:'2.3.4'}]})};
  }};
  const request=provider=>({method:'GET',url:'/api/cli-version?provider='+provider,socket:{}});
  assert.equal((await handler({},false,extra).serve(request('codex'),{})).status,403);
  assert.equal((await handler({},true,extra).serve(request('other'),{})).status,400);
  assert.equal(launches,0);
  const result=await handler({},true,extra).serve(request('codex'),{});
  assert.equal(result.value.version,'2.3.4');assert.equal(launches,1);
});
await test('readiness endpoint requires local session before spawning probes',async()=>{
  const h=handler({},false);const r=await h.serve({method:'GET',url:'/api/status?governor=codex',socket:{}},{});assert.equal(r.status,403);
});
await test('status carries the ledger regeneration time and ledger_url; new GET routes need the session token too',async()=>{
  const h=handler({});const r=await h.serve({method:'GET',url:'/api/status?governor=codex',socket:{}},{});
  assert.equal(r.status,200);assert.equal(r.value.ledger.last_regenerated_at,'2026-09-13T00:00:00.000Z');assert.deepEqual(r.value.routes,[]);
  assert.equal(r.value.ledger_url,'file:///C:/proj/.ensemble_reviews/ledger.html','ledger_url is the file URL the server computed, or null');
  const none=await handler({},true,{ledgerFileUrl:()=>null}).serve({method:'GET',url:'/api/status?governor=codex',socket:{}},{});assert.equal(none.value.ledger_url,null);
  for(const route of ['/api/guidance','/api/usage','/api/update-clock']){const denied=await handler({},false).serve({method:'GET',url:route,socket:{}},{});assert.equal(denied.status,403,route);}
  const noClock=await h.serve({method:'GET',url:'/api/update-clock',socket:{}},{});assert.equal(noClock.status,503,'no clock under --self-test degrades to 503, never a crash');
  const post=await handler({op:'set',patch:{}}).serve({method:'POST',url:'/api/update-clock',socket:{}},{});assert.equal(post.status,503);
});
await test('public shell and theme remain accessible but private ledger requires authorization',async()=>{
  const h=handler({},false);
  const theme=await h.serve({method:'GET',url:'/momm-theme.css',socket:{}},{});assert.equal(theme.asset,'momm-theme.css');assert.equal(theme.contentType,'text/css; charset=utf-8');
  const styles=await h.serve({method:'GET',url:'/styles.css',socket:{}},{});assert.equal(styles.contentType,'text/css; charset=utf-8');
  const page=await h.serve({method:'GET',url:'/',socket:{}},{});assert.equal(page.asset,'index.html');
  const ledger=await h.serve({method:'GET',url:'/ledger',socket:{}},{});assert.equal(ledger.status,403);
  for(const url of ['/constructor','/__proto__','/hasOwnProperty','/ledger.html','/momm-theme.css.map']){const r=await h.serve({method:'GET',url,socket:{}},{});assert.equal(r.status,404,url);}
  const html=fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8').replace(/<!--[\s\S]*?-->/g, '');
  assert(html.indexOf('href="/momm-theme.css"')>=0&&html.indexOf('href="/momm-theme.css"')<html.indexOf('href="/styles.css"'),'theme linked before the page styles');
  const nav = html.match(/<nav\s[^>]*?\bclass="momm-nav"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(nav, 'topbar navigation present');
  assert.equal(html.match(/\sid="ledger-link"/g)?.length, 1, 'unique ledger link ID');
  // Both attributes must belong to the same anchor, in either order.
  assert.match(nav[1], /<a(?=\s)(?=[^>]*\sid="ledger-link")(?=[^>]*\shref="\/ledger")[^>]*>/, 'topbar nav pill to the private ledger');
});
// post-update-clock-null: the POST route must answer 503 itself when no clock runs,
// exactly as GET does, instead of trusting the handler to notice a null clock.
await test('POST /api/update-clock without a clock is a 503 at the route, never a handler call',async()=>{
  let handlerCalls=0;
  const h=handler({op:'set',patch:{}},true,{updateClock:null,handleUpdateClock:async(_body,clock)=>{handlerCalls++;if(!clock)throw new Error('handler reached with a null clock');return {status:200,value:{}};}});
  const r=await h.serve({method:'POST',url:'/api/update-clock',socket:{}},{});
  assert.equal(r.status,503,JSON.stringify(r));assert.match(r.value.error,/update clock is not running/);assert.equal(handlerCalls,0,'route must short-circuit before the handler');
});
// maintenance-cli-updates-uniterable: a report without an iterable cli_updates
// still answers 200; the clock side-effect is skipped, not crashed into a 500.
await test('maintenance report with non-array cli_updates still returns 200 when the clock runs',async()=>{
  for(const cli_updates of [undefined,null,'',{agent:'codex'},42]){
    const installed=[];
    const h=handler({governor:'codex'},true,{updateClock:{setInstalled:(a,v)=>installed.push([a,v])},maintenanceReport:async()=>({cli_updates,models:[]})});
    const r=await h.serve({method:'POST',url:'/api/maintenance',socket:{}},{});
    assert.equal(r.status,200,`cli_updates=${JSON.stringify(cli_updates)} -> ${JSON.stringify(r)}`);assert.deepEqual(installed,[]);
  }
  const installed=[];
  const h=handler({governor:'codex'},true,{updateClock:{setInstalled:(a,v)=>installed.push([a,v])},maintenanceReport:async()=>({cli_updates:[{agent:'codex',current:'1.0.0'},null,{agent:'grok',current:null}]})});
  assert.equal((await h.serve({method:'POST',url:'/api/maintenance',socket:{}},{})).status,200);assert.deepEqual(installed,[['codex','1.0.0']],'positive control: array rows still feed the clock, null rows are skipped');
});
// clock-unhandled-rejection: triggerClock must never let a trigger failure escape,
// whether the clock throws synchronously or returns a rejected promise.
await test('triggerClock records every trigger failure as last_error and never throws or rejects',async()=>{
  const a=source.indexOf('let clockInflight = null;'),b=source.indexOf('function clockTimer(',a);assert(a>=0&&b>a,'the re-entry guard must sit between clockActivity and clockTimer');
  const activity={};
  const c=vm.createContext({clockActivity:activity,safeDetail:s=>String(s),Promise,Date});
  vm.runInContext(source.slice(a,b)+';this.trigger=triggerClock;',c);
  let result;
  assert.doesNotThrow(()=>{result=c.trigger({trigger(){throw new Error('sync boom');}},'setup.open');},'a synchronous throw inside clock.trigger must not escape into the listen callback');
  assert.equal(await result,null);assert.equal(activity.last_error,'sync boom');assert.equal(activity.running,false);
  assert.equal(await c.trigger({trigger:()=>Promise.reject(new Error('async boom'))},'setup.open'),null);assert.equal(activity.last_error,'async boom');
  const ok=await c.trigger({trigger:async()=>({ran:true}),settings:()=>({auto_update:{enabled:false}})},'setup.check');
  assert.equal(ok.ran,true);assert.equal(ok.apply.skipped_reason,'auto_update_disabled','a disabled clock reports the check without applying');assert.equal(activity.last_error,null,'positive control clears the error');
});
// clock-activity-reentrant: trigger, apply and timer run under one guard. A second
// trigger while one is in flight is a 409 (never a restart), apply and timer are
// 409 too, and activity.running stays true until the live run finishes.
await test('update-clock operations share one re-entry guard and never overlap',async()=>{
  const a=source.indexOf('const clockActivity ='),b=source.indexOf('// --- Ledger auto-regeneration',a);assert(a>=0&&b>a);
  let timerExecs=0;
  const c=vm.createContext({process,Promise,Date,safeDetail:s=>String(s),writeSettings(){},applyUpdates:async()=>{throw new Error('apply must not run while disabled or busy');},installTimer:async()=>({done:true}),removeTimer:async({exec})=>{await exec();return {done:true};},timerCommand:()=>({platform:'test',install:'install-cmd',remove:'remove-cmd'}),platformKey:()=>'test',updateClockScript:'clock.mjs',maintenanceCache:null,processScope:{},supervise(){},runNode(){},updaterScript:'',runCommand(){},detectInstallation:()=>({kind:'npm'}),createUpdateClock(){},localSkillVersion:()=>'1.16.0'});
  vm.runInContext(source.slice(a,b)+';this.handle=handleUpdateClock;this.trigger=triggerClock;this.activity=clockActivity;',c);
  // Every trigger's resolver is kept, and every busy call is raced against a
  // tick: a handler that joins or restarts the in-flight run would otherwise
  // hang this test instead of failing it.
  let calls=0;const releases=[];const releaseAll=(value)=>{for(const r of releases.splice(0)) r(value);};
  const clock={trigger(){calls++;return new Promise(r=>{releases.push(r);});},status:()=>({}),settings:()=>({auto_update:{enabled:false}})};
  const tick=()=>new Promise(r=>setImmediate(r));
  const settled=(p)=>Promise.race([p,tick().then(()=>'unsettled')]);
  const inFlight=c.handle({op:'trigger',event:'manual'},clock,{});await tick();
  assert.equal(c.activity.running,true);assert.equal(calls,1);
  for(const body of [{op:'trigger',event:'manual'},{op:'apply'},{op:'timer',action:'remove',confirm:true,expected_command:'remove-cmd'}]){
    const r=await settled(c.handle(body,clock,{exec:async()=>{timerExecs++;}}));
    assert.notEqual(r,'unsettled',`${JSON.stringify(body)} must be refused at once, not joined to the in-flight run`);
    assert.equal(r.status,409,JSON.stringify(body));assert.match(r.value.error,/busy/);
  }
  assert.equal(await settled(c.trigger(clock,'setup.open')),null,'fire-and-forget joins nothing and restarts nothing');
  assert.equal(calls,1,'the in-flight check was never restarted');assert.equal(timerExecs,0);assert.equal(c.activity.running,true);
  releaseAll({checked:true});const done=await inFlight;
  assert.equal(done.status,200);assert.equal(done.value.result.checked,true);assert.equal(c.activity.running,false);
  let runningDuringTimer=null;
  const timer=await c.handle({op:'timer',action:'remove',confirm:true,expected_command:'remove-cmd'},clock,{exec:async()=>{runningDuringTimer=c.activity.running;timerExecs++;}});
  assert.equal(timer.status,200);assert.equal(runningDuringTimer,true,'timer actions run under the same guard');assert.equal(c.activity.last_event,'timer.remove');assert.equal(c.activity.running,false);
  const again=c.handle({op:'trigger',event:'manual'},clock,{});await tick();releaseAll({second:true});
  assert.equal((await again).status,200);assert.equal(calls,2,'control: an idle clock triggers again');
});
// Shared fixture for the clock slice: the production handler, triggerClock and
// clockActivity with every child-process seam stubbed. `applyUpdates` is the
// module fake; it records the dependency object the handler hands it.
function clockSlice(overrides={}) {
  const a=source.indexOf('const clockActivity ='),b=source.indexOf('// --- Ledger auto-regeneration',a);assert(a>=0&&b>a);
  const seen={applyDeps:[],probes:[],recorded:[],runningDuringApply:[]};
  const c=vm.createContext({process,Promise,Date,JSON,String,Object,Array,Set,Boolean,safeDetail:s=>String(s),writeSettings(){},
    applyUpdates:async(_clock,deps)=>{seen.applyDeps.push(deps);seen.runningDuringApply.push(c.activity.running);return overrides.applyResult?overrides.applyResult():{applied:[],skipped:[],failed:[],notices:[],skipped_reason:null};},
    runProbes:async(cli,opts)=>{seen.probes.push({cli,opts});return {schema:'momm-probe/1',cli,cli_version:'1.1.0',verdict:overrides.verdict||'fail',containment:{status:'unavailable'},one_line_review:{status:'ok'}};},
    recordProbe:(root,result)=>{seen.recorded.push({root,result});return 'probes.jsonl';},
    windowsLauncher:(command,args)=>({command,args}),
    os:{tmpdir:()=>os.tmpdir()},installTimer:async()=>({done:true}),removeTimer:async()=>({done:true}),timerCommand:()=>({platform:'test',install:'install-cmd',remove:'remove-cmd'}),platformKey:()=>'test',updateClockScript:'clock.mjs',maintenanceCache:null,processScope:{},supervise(){},runNode(){},updaterScript:'',runCommand(){},detectInstallation:()=>({kind:'npm'}),createUpdateClock(){},localSkillVersion:()=>'1.16.0'});
  vm.runInContext(source.slice(a,b)+';this.handle=handleUpdateClock;this.trigger=triggerClock;this.activity=clockActivity;',c);
  return {c,seen};
}
const fakeClock=(enabled,trigger=async()=>({ran:true,skipped_reason:null,results:[]}))=>({trigger,status:()=>({}),settings:()=>({auto_update:{enabled}})});
// dashboard-apply-skips-probe (audit finding 5): the real handler must hand the
// module a post-update probe built from probes.mjs — runProbes with a processScope
// exec and the OS tmpdir, recorded into this project's probes ledger — and report
// each applied CLI's re-read version and verdict; a failed probe is never "ready".
await test('the dashboard apply path wires the production containment probe and reports its verdict per CLI',async()=>{
  const {c,seen}=clockSlice({applyResult:()=>({applied:[{name:'cli:codex',command:'npm install -g @openai/codex@latest',from:'1.0.0',to:'1.1.0',probe:{status:'fail',containment:'unavailable',one_line_review:'ok',cli_version:'1.1.0'}},{name:'skill',from:'1.15.1',to:'1.16.0'}],skipped:[],failed:[],notices:['codex updated']})});
  const r=await c.handle({op:'apply'},fakeClock(true),{runUpdater:async()=>({code:0,output:''}),exec:async()=>({code:0}),versionOf:async()=>'1.1.0',isManaged:()=>false});
  assert.equal(r.status,200);assert.equal(seen.applyDeps.length,1,'applyUpdates runs once');
  const deps=seen.applyDeps[0];
  assert.equal(typeof deps.postUpdateProbe,'function','the handler must supply postUpdateProbe; the module defaults it to null and records the update as applied without any probe');
  const probe=await deps.postUpdateProbe('codex');
  assert.equal(seen.probes.length,1);assert.equal(seen.probes[0].cli,'codex');
  assert.equal(typeof seen.probes[0].opts.exec,'function','runProbes must get the server-owned exec, never its synchronous default');
  assert.equal(seen.probes[0].opts.tmpdir,os.tmpdir());
  assert.equal(seen.recorded.length,1);assert.equal(seen.recorded[0].root,process.cwd(),'the probe is recorded into this project');
  assert.equal(seen.recorded[0].result.verdict,'fail');assert.equal(probe.status,'fail','the module reads probe.status');assert.equal(probe.cli_version,'1.1.0');
  const codex=r.value.applied.find(x=>x.name==='cli:codex');
  assert.equal(codex.version,'1.1.0','the re-read version is surfaced');assert.equal(codex.probe_verdict,'fail');assert.equal(codex.ready,false);
  assert.equal(codex.verification,'updated, containment not verified');
  const skill=r.value.applied.find(x=>x.name==='skill');assert.equal(skill.ready,null,'the skill row has no probe and no readiness claim');
  assert.equal(r.value.activity.last_apply.event,'apply');assert.equal(r.value.activity.last_apply.applied,2);
  assert.equal(r.value.activity.last_apply.rows.find(x=>x.name==='cli:codex').verification,'updated, containment not verified');
  // A thrown probe reaches the row as status "error": still not verified, still not ready.
  const {c:c2}=clockSlice({applyResult:()=>({applied:[{name:'cli:grok',from:'1.0.0',to:null,probe:{status:'error',error:'boom'}}],skipped:[],failed:[],notices:[]})});
  const r2=await c2.handle({op:'apply'},fakeClock(true),{runUpdater:async()=>({code:0,output:''}),exec:async()=>({code:0})});
  assert.equal(r2.value.applied[0].probe_verdict,'unavailable');assert.equal(r2.value.applied[0].ready,false);assert.equal(r2.value.applied[0].verification,'updated, containment not verified');
  // Positive control: a passing probe is verified and ready.
  const {c:c3}=clockSlice({applyResult:()=>({applied:[{name:'cli:claude',from:'1.0.0',to:'2.0.0',probe:{status:'pass'}}],skipped:[],failed:[],notices:[]})});
  const r3=await c3.handle({op:'apply'},fakeClock(true),{runUpdater:async()=>({code:0,output:''}),exec:async()=>({code:0})});
  assert.equal(r3.value.applied[0].probe_verdict,'pass');assert.equal(r3.value.applied[0].ready,true);assert.match(r3.value.applied[0].verification,/verified/);
});
// events-never-apply (audit finding 7): with auto_update.enabled, setup.open and
// setup.check run the apply path after the check, under the same guard, and record
// the outcome in clockActivity; while disabled nothing is applied and the card says so.
await test('setup.open and setup.check apply updates after the check when enabled, under the shared guard, and record nothing applied when disabled',async()=>{
  const {c,seen}=clockSlice({applyResult:()=>({applied:[{name:'cli:codex',from:'1.0.0',to:'1.1.0',probe:{status:'pass'}}],skipped:[{name:'skill',reason:'needs_protocol_acceptance'}],failed:[],notices:[]})});
  let checks=0;const enabled=fakeClock(true,async()=>{checks++;return {ran:true,skipped_reason:null,results:[{name:'cli:codex',outcome:'changed'}]};});
  const opened=await c.trigger(enabled,'setup.open');
  assert.equal(checks,1);assert.equal(seen.applyDeps.length,1,'setup.open must apply after its check');assert.equal(seen.runningDuringApply[0],true,'apply runs inside the guarded activity');
  assert.equal(opened.ran,true);assert.equal(opened.apply.applied.length,1);assert.equal(typeof seen.applyDeps[0].postUpdateProbe,'function','the event path uses the same probe wiring');
  assert.deepEqual({event:c.activity.last_apply.event,enabled:c.activity.last_apply.enabled,applied:c.activity.last_apply.applied,skipped:c.activity.last_apply.skipped,failed:c.activity.last_apply.failed},{event:'setup.open',enabled:true,applied:1,skipped:1,failed:0});
  assert.equal(c.activity.last_apply.rows[0].probe_verdict,'pass');assert.equal(c.activity.running,false);
  const checked=await c.handle({op:'trigger',event:'setup.check'},enabled,{});
  assert.equal(checked.status,200);assert.equal(checks,2);assert.equal(seen.applyDeps.length,2,'setup.check from the page applies too');
  assert.equal(checked.value.result.apply.applied.length,1);assert.equal(checked.value.activity.last_apply.event,'setup.check');
  const disabled=fakeClock(false,async()=>{checks++;return {ran:true,skipped_reason:null,results:[]};});
  const off=await c.trigger(disabled,'setup.open');
  assert.equal(checks,3,'the check still runs while disabled');assert.equal(seen.applyDeps.length,2,'nothing is applied while disabled');
  assert.equal(off.apply.applied.length,0);assert.equal(off.apply.skipped_reason,'auto_update_disabled');
  assert.equal(c.activity.last_apply.enabled,false);assert.equal(c.activity.last_apply.applied,0);assert.match(c.activity.last_apply.note,/off/i);
  // A failed check never reaches apply.
  const broken=fakeClock(true,async()=>{throw new Error('registry down');});
  assert.equal(await c.trigger(broken,'setup.check'),null);assert.equal(seen.applyDeps.length,2);assert.equal(c.activity.last_error,'registry down');
});
// Gate rev_20260919044643_2l49 apply-stale-installed-versions: the Modalities overlay is bound to
// the installed semver, so an apply pass must drop the ten-minute version cache along with the
// maintenance cache; a disabled apply changed nothing and keeps it.
await test('an apply pass drops the cached installed versions; a disabled apply keeps them',async()=>{
  const {c}=clockSlice({applyResult:()=>({applied:[{name:'cli:codex',from:'1.0.0',to:'1.1.0',probe:{status:'pass',cli_version:'1.1.0'}}],skipped:[],failed:[],notices:[]})});
  const seed=()=>vm.runInContext('installedVersionsCache={at:Date.now(),value:{codex:"1.0.0"}};',c);
  const cached=()=>vm.runInContext('installedVersionsCache',c);
  seed();const off=await c.handle({op:'apply'},fakeClock(false),{});
  assert.equal(off.status,200);assert.equal(cached()?.value?.codex,'1.0.0','control: nothing was applied, so the cache stands');
  const on=await c.handle({op:'apply'},fakeClock(true),{});
  assert.equal(on.status,200);assert.equal(on.value.applied.length,1);
  assert.equal(cached(),null,'the pre-update version must not outlive the apply pass');
  seed();await c.trigger(fakeClock(true),'setup.check');
  assert.equal(cached(),null,'the event path applies through the same pass');
});
// Gate rev_20260919102005_4dn1 stale-version-scan-after-update: a version scan that began before
// the apply pass read the pre-update binary. When it lands it must not refill the cache, and a
// request arriving after the pass must start its own scan instead of joining the old one.
await test('a version scan already in flight when an apply pass ends neither refills the cache nor serves later requests',async()=>{
  const {c}=clockSlice({applyResult:()=>({applied:[{name:'cli:codex',from:'1.0.0',to:'1.1.0',probe:{status:'pass',cli_version:'1.1.0'}}],skipped:[],failed:[],notices:[]})});
  let installed='1.0.0',scans=0,release;const gate=new Promise(r=>{release=r;});
  Object.assign(c,{providers:{codex:{}},parseVersion:v=>/^\d+\.\d+\.\d+$/.test(String(v??''))?String(v):null,
    readiness:async()=>{scans++;const seen=installed;await gate;return {routes:[{agent:'codex',version:seen}]};}});
  const scan=()=>vm.runInContext('installedVersionsForRegistry()',c);
  const early=scan(),shared=scan();await new Promise(r=>setImmediate(r));
  assert.equal(scans,1,'control: requests before the apply still share one scan');
  installed='1.1.0';
  assert.equal((await c.handle({op:'apply'},fakeClock(true),{})).status,200);
  const late=scan();release();
  assert.equal((await early).codex,'1.0.0');assert.equal((await shared).codex,'1.0.0');
  assert.equal((await late).codex,'1.1.0','a request after the apply must not be handed the pre-update scan');
  assert.equal(scans,2);
  assert.equal(vm.runInContext('installedVersionsCache.value.codex',c),'1.1.0','the pre-update scan must not refill the cache');
  assert.equal((await scan()).codex,'1.1.0');assert.equal(scans,2,'the fresh scan is cached');
});
// Gate rev_20260919044643_2l49 ledger-throw-stale-exit-code: a rebuild that throws after a clean
// one must not leave last_exit_code 0 beside the failure, and an empty message is still a failure
// (GET /ledger reads a falsy last_error with exit code 0 as a good rebuild).
await test('a throwing ledger rebuild clears the previous exit code and always records a reason',async()=>{
  const a=source.indexOf('function createLedgerWatcher('),b=source.indexOf('\nfunction isLoopback(',a);assert(a>=0&&b>a);
  const make=vm.runInNewContext(source.slice(a,b)+';createLedgerWatcher',{fs,path,Promise,Date,Math,String,setTimeout,clearTimeout,safeDetail:v=>String(v||'').trim(),LEDGER_FILES:new Set(['review-log.jsonl']),LEDGER_MIN_GAP_MS:0});
  for(const message of ['spawn failed','']){
    let runs=0;
    const watcher=make({dir:os.tmpdir(),minGapMs:0,run:async()=>{if(runs++===0)return {code:0,stderr:''};throw new Error(message);}});
    const first=await watcher.rebuild();
    assert.equal(first.last_exit_code,0);assert.equal(first.last_error,null,'control: a clean rebuild records exit 0 and no error');
    const second=await watcher.rebuild();
    assert.equal(second.last_exit_code,null,`"${message}": the previous run's exit code must not stand beside a failure`);
    assert.equal(second.last_error,message||'ledger rebuild threw');assert.equal(second.regenerations,1);assert.equal(second.running,false);
  }
});
// guidance-body-limit-unenforced: saveGuidance answers 413 for a file over the cap,
// and the route hands that status to the page untouched.
await test('the guidance route passes a 413 from saveGuidance through untouched',async()=>{
  const h=handler({expected_sha256:null,guidance:{}},true,{saveGuidance:()=>({status:413,value:{error:'The guidance file would be 80774 bytes; the cap is 65536.'}})});
  const r=await h.serve({method:'POST',url:'/api/guidance',socket:{}},{});
  assert.equal(r.status,413);assert.match(r.value.error,/cap is 65536/);
});
// throw-flag-reads-as-did-not-throw: a crashed regression suite must read as a
// failure that says it threw, and the pass summary must treat that flag as failing.
await test('a regression-suite crash reads as dashboard_regression_threw:true and fails the summary',()=>{
  const a=source.indexOf('function recordRegressionThrow('),b=source.indexOf('async function dashboardRegression(',a);assert(a>=0&&b>a,'helpers must sit before dashboardRegression');
  const c=vm.createContext({process:{stderr:{write(){}}}});
  vm.runInContext(source.slice(a,b)+';this.record=recordRegressionThrow;this.summarize=summarizeChecks;',c);
  const checks=c.record({guidance_ok:true},new Error('boom'));
  assert.equal(checks.dashboard_regression_threw,true,'a throw must never be reported as threw:false');
  const summary=c.summarize(checks);
  assert.equal(summary.passed,false);same(summary.failing,['dashboard_regression_threw']);
  same(c.summarize({a:true,dashboard_regression_threw:false}),{passed:true,failing:[]});
  same(c.summarize({a:true,b:false}),{passed:false,failing:['b']});
});
// watcher-start-before-bind: the ledger watcher starts only once the socket is
// bound; a failed bind never leaves a watcher running behind a dead server.
await test('ledger watcher starts after listen succeeds and is stopped when listen fails',async()=>{
  const a=source.indexOf('function startSetupCenter('),b=source.indexOf('let options;',a);assert(a>=0&&b>a);
  const events=[];
  const fakeServer=(fail)=>{const handlers={};return {on(name,fn){handlers[name]=fn;},listen(port,host,cb){events.push(`listen ${host}:${port}`);if(fail)handlers.error(new Error('EADDRINUSE'));else cb();},address:()=>({port:4321})};};
  const fakeWatcher=()=>({start(){events.push('watcher.start');},stop(){events.push('watcher.stop');}});
  const run=(fail)=>{events.length=0;const c=vm.createContext({sessionToken:'fixture-session',process:{stdout:{write:t=>events.push(`out ${t.trim().split('\n')[0]}`)},stderr:{write:t=>events.push(`err ${t.trim()}`)},exitCode:0},openBrowser:()=>events.push('browser'),triggerClock:()=>{events.push('clock');return Promise.resolve(null);},safeDetail:s=>String(s),Promise});
    vm.runInContext(source.slice(a,b)+';this.start=startSetupCenter;',c);
    c.start({server:fakeServer(fail),watcher:fakeWatcher(),clock:{},port:0,browser:true});return c;};
  run(false);
  assert(events.includes('watcher.start'),'a successful bind starts the watcher: '+events.join(' | '));
  const pointerEvents=[];const pointer={write(url){pointerEvents.push(`write ${url}`);return true;},remove(){pointerEvents.push('remove');return true;}};
  {const handlers={};const server={on(name,fn){handlers[name]=fn;},listen(_p,_h,cb){cb();},address:()=>({port:4321})};
    const c=vm.createContext({sessionToken:'fixture-session',process:{stdout:{write(){}},stderr:{write(){}},exitCode:0},openBrowser(){},triggerClock:()=>Promise.resolve(null),safeDetail:s=>String(s),Promise});
    vm.runInContext(source.slice(a,b)+';this.start=startSetupCenter;',c);
    events.length=0;
    c.start({server,watcher:fakeWatcher(),clock:{},port:0,browser:false,pointer});
    assert.deepEqual(pointerEvents,['write http://127.0.0.1:4321/'],'setup-center.json is written with the bound URL once listening');
    handlers.close();assert.deepEqual(pointerEvents,['write http://127.0.0.1:4321/','remove'],'and removed when the server closes');
    // Gate rev_20260919000938_1nkh watcher-not-stopped-on-close: any close, not only /api/shutdown, stops the watcher.
    assert.deepEqual(events.filter(e=>e.startsWith('watcher.')),['watcher.start','watcher.stop'],'a closed server must not leave its ledger watcher running');
    events.length=0;run(false);}
  assert(events.indexOf('watcher.start')>events.indexOf('listen 127.0.0.1:0'),'watcher must not start before bind: '+events.join(' | '));
  assert(events.includes('out MOMM Setup Center: http://127.0.0.1:4321/#momm-token=fixture-session'));assert(events.includes('browser'));assert(events.includes('clock'));
  const c=run(true);
  assert(!events.includes('watcher.start'),'a failed bind must never start the watcher: '+events.join(' | '));
  assert(events.includes('watcher.stop'),'a failed bind stops any watcher: '+events.join(' | '));
  assert(events.some(e=>/^err .*EADDRINUSE/.test(e)),events.join(' | '));assert.equal(c.process.exitCode,1);
});
await test('skills preview fails closed on missing tools legacy receipts and unknown checks',async()=>{
  for(const b of [{status:'prerequisites_missing',installation:{route:'updater_preview'}},{status:'ready_to_verify',installation:{route:'legacy_bootstrap'}},{status:'inspection_required'}]){
    const h=handler({provider:'skills',action:'update'},true,{},b);const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});
    assert.equal(r.status,409);assert.equal(h.launches(),0);assert.match(r.value.error,/no update was launched/);
  }
  const h=handler({provider:'skills',action:'update'},true,{},{status:'ready_to_verify',installation:{route:'updater_preview'}});
  assert.equal((await h.serve({method:'POST',url:'/api/action',socket:{}},{})).status,202);assert.equal(h.launches(),1);
});
await test('malformed bootstrap response is inspection-required, never update-ready',async()=>{
  const r=await report();assert.equal(r.value.skills.update_readiness.status,'inspection_required');
});
await test('request body decodes split UTF-8 once and closes oversize streams',async()=>{
  const a=source.indexOf('function readBody('),b=source.indexOf('function authorized(',a);assert(a>=0&&b>a);
  const read=vm.runInNewContext(source.slice(a,b)+';readBody',{Buffer});
  const request=new EventEmitter();const promise=read(request);const bytes=Buffer.from('{"text":"😀"}');
  for(const byte of bytes) request.emit('data',Buffer.from([byte]));request.emit('end');assert.equal((await promise).text,'😀');
  const oversized=new EventEmitter();let destroyed=false;oversized.destroy=()=>{destroyed=true;};const pending=read(oversized);
  oversized.emit('data',Buffer.alloc(5000));await assert.rejects(pending);assert.equal(destroyed,false,'a client still writing must be able to read the 413');
  oversized.emit('data',Buffer.alloc(1_100_000));assert.equal(destroyed,true,'the excess after refusal stays bounded');
});
await test('reviewer settings malformed JSON is not misreported as a private-store failure',async()=>{
  const a=source.indexOf('function readBody('),b=source.indexOf('function authorized(',a);
  const read=vm.runInNewContext(source.slice(a,b)+';readBody',{Buffer});
  const request=new EventEmitter();const parsed=read(request,48000);
  request.emit('data',Buffer.from('{broken'));request.emit('end');
  let error;try{await parsed;}catch(e){error=e;}
  assert.equal(error?.code,'invalid_request_json');
  const h=handler({},true,{readBody:async()=>{throw error;}});
  const response=await h.serve({method:'POST',url:'/api/reviewers',headers:{origin:'http://127.0.0.1:1',host:'127.0.0.1:1'},socket:{}},{});
  assert.equal(response.status,400);assert.equal(response.value.code,'invalid_request_json');
});
await test('an oversized reviewer save reads a complete 413 over real HTTP, not a reset',async()=>{
  const a=source.indexOf('function readBody('),b=source.indexOf('function authorized(',a);
  const read=vm.runInNewContext(source.slice(a,b)+';readBody',{Buffer});let writes=0;
  const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  const server=handler({},true,{http,crypto,readBody:read,sendJson:json,reviewerRegistryStore:()=>({command(){writes++;return {};}})}).serve;
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const port=server.address().port,result=await new Promise((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port,path:'/api/reviewers',method:'POST',headers:{origin:`http://127.0.0.1:${port}`,'Content-Length':60_000}},res=>{
        let body='';res.setEncoding('utf8');res.on('data',b=>{body+=b;});res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,value:JSON.parse(body)}));
      });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(new Error('Synthetic HTTP deadline')));req.end(Buffer.alloc(60_000,97));
    });
    assert.equal(result.status,413);assert.equal(result.value.code,'request_body_too_large');assert.equal(writes,0);
  } finally {server.closeAllConnections?.();if(server.listening)await new Promise(resolve=>server.close(resolve));}
});
await test('an empty reviewer page parameter means absent, never zero',async()=>{
  const seen=[];const serve=handler({},true,{reviewerRegistryStore:()=>({snapshot(query){seen.push([query.limit,query.offset]);return {revision:0,profiles:[]};}})}).serve;
  const request={method:'GET',socket:{},headers:{host:'127.0.0.1:1',origin:'http://127.0.0.1:1'}};
  for(const query of ['?limit=&offset=','?limit=7&offset=2','?limit=-1&offset=x','?limit=0'])assert.equal((await serve({...request,url:'/api/reviewers'+query},{})).status,200);
  assert.deepEqual(seen,[[25,0],[7,2],[25,0],[0,0]]);
});
await test('review Bumblers need the private session and same origin, and hide internal errors',async()=>{
  const saved=[];const stubs={listBumblers:()=>[{name:'bab'}],saveBumbler:(name,entry)=>{saved.push([name,entry]);return [];},removeBumbler:()=>{throw Error('EACCES C:/private/path');}};
  const request={url:'/api/bumblers',socket:{},headers:{host:'127.0.0.1:1',origin:'http://127.0.0.1:1'}};const serve=body=>handler(body,true,stubs).serve;
  assert.equal((await handler({},false,stubs).serve({...request,method:'GET'},{})).status,403);
  const listed=await serve({})({...request,method:'GET'},{});assert.equal(listed.status,200);assert.equal(listed.value.bumblers[0].name,'bab');
  assert.equal((await serve({op:'save',name:'bab',entry:{}})({...request,method:'POST',headers:{...request.headers,origin:'http://evil.test'}},{})).status,403);assert.equal(saved.length,0);
  assert.equal((await serve({op:'save',name:'bab',entry:{}})({...request,method:'POST'},{})).status,200);assert.equal(saved.length,1);
  assert.equal((await serve({op:'other'})({...request,method:'POST'},{})).status,400);assert.equal((await serve({})({...request,method:'DELETE'},{})).status,405);
  const hidden=await serve({op:'remove',name:'bab'})({...request,method:'POST'},{});assert.equal(hidden.status,400);assert.doesNotMatch(hidden.value.error,/private/);
  // The longest guidance the form allows must still fit in the request, even when every character is escaped.
  let limit=0;const longest={op:'save',name:'bab',entry:{base_url:'http://100.64.0.1:8080/v1',model:'m'.repeat(200),max_tokens:65536,timeout_seconds:3600,rest_seconds:3600,guidance:'\u0001'.repeat(4000)}};
  await handler({},true,{...stubs,readBody:async(_,bytes)=>{limit=bytes;return longest;}}).serve({...request,method:'POST'},{});
  assert(Buffer.byteLength(JSON.stringify(longest))<=limit,'the request limit fits the longest allowed guidance');
});
await test('protected reviewer settings return a dashboard status and still refuse writes',async()=>{
  const fail=code=>()=>{throw Object.assign(Error('C:/hidden/settings'),{code});};
  const bumbler=fail('BUMBLER_SETTINGS_REFUSED');
  const registry=fail('MOMM_EVIDENCE_PERMISSIONS');
  const stubs={listBumblers:bumbler,saveBumbler:bumbler,reviewerRegistryStore:()=>({snapshot:registry,command:registry})};
  const request={socket:{},headers:{host:'127.0.0.1:1',origin:'http://127.0.0.1:1'}};
  for(const url of ['/api/reviewers?q=&state=visible&offset=0','/api/bumblers']){
    const serve=handler({op:'save'},true,stubs).serve;
    const read=await serve({...request,url,method:'GET'},{});
    assert.equal(read.status,200);
    assert.equal(read.value.code,'private_store_unavailable');
    assert.equal(read.value.storage_status,'unavailable');
    assert.doesNotMatch(JSON.stringify(read.value),/hidden|profiles|bumblers/);
    assert.equal((await serve({...request,url,method:'POST'},{})).status,409);
    assert.equal((await handler({},false,stubs).serve({...request,url,method:'GET'},{})).status,403);
  }
  const probe=await handler({},true,stubs).serve({...request,url:'/api/bumblers/probe?name=bee',method:'GET'},{});
  assert.equal(probe.status,409,'a probe refusal must be distinct from successful probe output');
  assert.match(probe.value.note,/reviewer settings/i);
  for(const [code,status] of [['registry_busy',409],['invalid_state',409],['invalid_configuration',409],['unsupported_schema',409],['EACCES',200],['EPERM',200]]){
    const serve=handler({},true,{reviewerRegistryStore:()=>({snapshot:fail(code)})}).serve;
    const result=await serve({...request,url:'/api/reviewers',method:'GET'},{});
    assert.equal(result.status,status);
    assert.equal(result.value.code,code==='registry_busy'?code:status===200?'private_store_unavailable':'reviewer_settings_invalid');
    assert.doesNotMatch(result.value.error,/hidden/);
  }
  const damaged=handler({},true,{listBumblers:fail('BUMBLER_SETTINGS_INVALID')}).serve;
  const badFile=await damaged({...request,url:'/api/bumblers',method:'GET'},{});
  assert.equal(badFile.status,409);
  assert.equal(badFile.value.storage_status,'invalid');
  assert.doesNotMatch(badFile.value.error,/hidden/);
  const unexpected=handler({},true,{reviewerRegistryStore:()=>({snapshot:fail('UNEXPECTED')})}).serve;
  const fault=await unexpected({...request,url:'/api/reviewers',method:'GET'},{});
  assert.equal(fault.status,500);
  assert.equal(fault.value.code,'reviewer_settings_error');
  assert.doesNotMatch(fault.value.error,/hidden/);
  const malformedRequest=handler({},true,{readBody:async()=>{throw Object.assign(new SyntaxError('fixture-only'),{code:'invalid_request_json'});}}).serve;
  const malformed=await malformedRequest({...request,url:'/api/reviewers',method:'POST'},{});
  assert.equal(malformed.status,400);
  assert.equal(malformed.value.code,'invalid_request_json');
});
await test('reviewer settings enforce session, same origin, methods and structured store errors',async()=>{
  let writes=0;const store={snapshot:()=>({revision:0,profiles:[]}),command:()=>{writes++;return {revision:1};}};
  const serve=handler({},true,{reviewerRegistryStore:()=>store}).serve;
  const request={url:'/api/reviewers',socket:{},headers:{host:'127.0.0.1:1',origin:'http://127.0.0.1:1'}};
  assert.equal((await serve({...request,method:'GET'},{})).status,200);
  assert.equal((await serve({...request,method:'POST'},{})).status,200);assert.equal(writes,1);
  assert.equal((await serve({...request,method:'POST',headers:{...request.headers,origin:'http://evil.test'}},{})).status,403);assert.equal(writes,1);
  assert.equal((await serve({...request,method:'DELETE'},{})).status,405);
  assert.equal((await handler({},false,{reviewerRegistryStore:()=>store}).serve({...request,method:'GET'},{})).status,403);
  for(const code of ['connector_conflict','policy_required','not_found','stale_revision']){
    const failed=handler({},true,{reviewerRegistryStore:()=>({command(){throw Object.assign(Error('Safe configuration error'),{code});}})});
    const response=await failed.serve({...request,method:'POST'},{});assert.equal(response.value.code,code);assert.equal(response.status,['stale_revision','policy_required'].includes(code)?409:400);
  }
});
// Drains host microtasks so promise chains inside the vm context settle.
const flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
// Controllable timers: every setTimeout/setInterval is queued; tick() fires
// what is due (intervals stay armed) and then drains microtasks.
function fakeTimers(){
  const queue=[];let id=0;
  const add=(fn,ms,repeat)=>{const t={id:++id,fn,ms,repeat,cleared:false};queue.push(t);return t;};
  return {setTimeout:(fn,ms)=>add(fn,ms,false),setInterval:(fn,ms)=>add(fn,ms,true),clearTimeout:t=>{if(t&&typeof t==='object')t.cleared=true;},clearInterval:t=>{if(t&&typeof t==='object')t.cleared=true;},
    pending:()=>queue.filter(t=>!t.cleared),flush,
    async tick(){for(const t of queue.filter(t=>!t.cleared)){if(t.cleared)continue;/* cleared by a sibling earlier in this tick */if(!t.repeat)t.cleared=true;t.fn();}await flush();}};
}
// An api() double whose every call is a held promise the test settles by hand.
function deferredApi(){
  const calls=[];
  const stub=(path,options={})=>{const call={path,method:options.method||'GET',body:options.body?JSON.parse(options.body):null,settled:false};call.promise=new Promise((res,rej)=>{call.resolve=v=>{call.settled=true;res(v);};call.reject=e=>{call.settled=true;rej(e);};});calls.push(call);return call.promise;};
  return {stub,calls,find:(pattern,method)=>calls.filter(c=>c.path.includes(pattern)&&(!method||c.method===method))};
}
function ui(extra={}) {
  // Minimal DOM double: every selector resolves to a node that accepts the
  // properties and listeners the page touches (theme toggle included), and
  // records its listeners so a test can drive the same handler the page wires.
  // Timers are inert by default so a declined update's background poll cannot
  // outlive the test; pass fakeTimers() in `extra` to drive them.
  const nodes=new Map();
  const node=()=>({value:'codex',textContent:'',innerHTML:'',title:'',hidden:false,disabled:false,style:{},dataset:{},options:[],classList:{add(){},remove(){},toggle(){}},listeners:{},addEventListener(name,fn){this.listeners[name]=fn;},querySelector:()=>null,querySelectorAll:()=>[]});
  const document={body:node(),querySelector:s=>{if(!nodes.has(s))nodes.set(s,node());return nodes.get(s);}};
  const inert=()=>({unref(){}});
  const context=vm.createContext({document,Map,Number,console,AbortSignal,setTimeout:inert,clearTimeout(){},setInterval:inert,clearInterval(){},localStorage:{getItem:()=>null,setItem(){}},window:{confirm:()=>false},fetch:()=>{throw Error('Unexpected network');},...extra});
  // Everything but the boot IIFE: the listener registrations stay in, so the
  // governor and Close handlers are reachable through node(...).listeners.
  const end=client.lastIndexOf('(async () => {');assert(end>0);
  const optional=name=>`${name}:typeof ${name}==='function'?${name}:null`;
  vm.runInContext(client.slice(0,end)+`\nthis.core={api,cliRow,miniStatus,launchAction,routeCopy,modelFact,renderMaintenance,loadMaintenance,render,providerCard,routeState,renderUsage,renderUpdateClock,loadUpdateClock,renderGuidance,renderGuidancePreview,draftGuidance,routeTotal,selectedBatch,refresh,runTest,runQuickSetup,saveGuidanceDraft,${['toggleBatch','runBatchUpdate','runAllUpdates','changeGovernor','closeSetupCenter','renderCapabilities','renderPlan','probeRoute','runPlan','pipelinesText','loadCapabilities','clockAction','renderStaleNotice'].map(optional).join(',')}};this.init=(s,m)=>{session=s;maintenance=m};this.setSession=s=>session=s;this.fail=(a,r)=>liveResults.set(a,{status:'failed',result:r});this.pass=a=>liveResults.set(a,{status:'success'});this.getLive=()=>new Map(liveResults);this.setReport=r=>report=r;this.getReport=()=>report;this.setApi=f=>api=f;this.getMaintenance=()=>maintenance;this.setUsage=u=>usage=u;this.setClock=c=>clockState=c;this.setGuidance=g=>guidance=g;this.getGuidance=()=>guidance;this.setCapabilities=c=>capabilities=c;this.node=s=>document.querySelector(s);const toastLog=this.toasts=[];showToast=m=>{toastLog.push(String(m));};`,context);
  return context;
}
// End shared dashboard fixture.
await test('all six provider cards guide discovery, sign-in, sample verification and recovery',()=>{
  const names=['codex','claude','gemini','antigravity','copilot','grok'];
  const providers=Object.fromEntries(names.map(name=>[name,{label:name,docs:'https://example.invalid'}]));
  for(const agent of names){
    const c=ui();c.init({platform:'win32',providers},null);
    const card=flags=>c.core.providerCard({agent,role:'reviewer',...flags});
    const missing=card({installed:false,ready:false});
    assert.match(missing,/Retry discovery/);assert.match(missing,/Launcher not found/);
    if(agent==='gemini')assert.match(missing,/organization account/);
    assert.match(card({installed:true,ready:false}),/Sign in/);
    const detected={installed:true,ready:true};
    assert.match(card(detected),/Verify connection/);
    c.fail(agent,{route_status:'quota',detail:'Check remaining allowance.'});
    assert.match(card(detected),/Check remaining allowance/);assert.doesNotMatch(card(detected),/data-action="login"/);
    c.fail(agent,{route_status:'authentication_required',detail:'Sign in again.'});
    assert.match(card(detected),/data-action="login"/);
    c.pass(agent);assert.match(card(detected),/Live verified/);
  }
});
await test('Claude offers browser sign-in first and keeps the copyable terminal command in help', () => {
  const c = ui();
  c.init({platform:'win32',providers:{claude:{label:'Claude Code',docs:'https://code.claude.com/docs/en/authentication'}}}, null);
  const card = c.core.providerCard({agent:'claude', installed:true, ready:false});
  const helpStart = card.indexOf('<details class="signin-guide"');
  assert.ok(helpStart > 0);
  assert.match(card.slice(0, helpStart), />Sign in with Claude</);
  assert.doesNotMatch(card.slice(0, helpStart), /claude auth login|\/login/);
  assert.match(card.slice(helpStart), /data-copy-login="claude"[^>]*><code>claude auth login<\/code>/);
  assert.doesNotMatch(card, /\/login/);
});
await test('six CLI rows include controller, unknown latest and explicit native update',()=>{
  const c=ui();const names=['codex','claude','gemini','antigravity','copilot','grok'];
  c.init({platform:'win32',providers:Object.fromEntries(names.map(n=>[n,{label:n,docs:'https://example.invalid'}]))},null);
  const html=names.map(agent=>c.core.cliRow({agent,current:'1.0.0',latest:null,source:'unavailable',status:'unknown',installed:true,update_command:'native update',installation:{kind:'native'}})).join('');
  assert.equal((html.match(/<tr>/g)||[]).length,6);assert.match(html,/Controller \(not a reviewer\)/);assert.match(html,/Run native updater/);assert(!html.includes('null'));assert(!html.includes('undefined'));
});
await test('batch checkbox appears only for rows with a verified update command',()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'},grok:{label:'Grok',docs:'x'},gemini:{label:'Gemini',docs:'x'}}},null);
  const ok=c.core.cliRow({agent:'codex',current:'1.0.0',latest:'1.1.0',source:'npm',status:'update_available',installed:true,update_command:'npm install -g --prefix p @openai/codex@latest',installation:{kind:'npm'}});
  const managed=c.core.cliRow({agent:'grok',current:'1.0.0',latest:null,source:'x',status:'unknown',installed:true,update_command:null,installation:{kind:'unknown'}});
  const missing=c.core.cliRow({agent:'gemini',current:null,latest:'1.0.0',source:'npm',status:'missing',installed:false,update_command:'npm install -g @google/gemini-cli@latest',installation:{kind:'unknown'}});
  const current=c.core.cliRow({agent:'codex',current:'1.1.0',latest:'1.1.0',source:'npm',status:'current',installed:true,update_command:'npm install -g @openai/codex@latest',installation:{kind:'npm'}});
  const unknown=c.core.cliRow({agent:'codex',current:'1.1.0',latest:null,source:'npm',status:'unknown',installed:true,update_command:'npm install -g @openai/codex@latest',installation:{kind:'npm'}});
  assert.doesNotMatch(current,/data-batch|data-maint-action="update"/);
  assert.doesNotMatch(unknown,/data-batch/);
  assert.match(unknown,/Run updater/);
  assert.match(ok,/data-batch="codex"/);assert(!managed.includes('data-batch'),'package-manager-owned rows are not batchable');assert(!missing.includes('data-batch'),'missing CLIs are not batchable');
  assert.equal((ok+managed+missing).match(/<tr>/g).length,3);
});
// batch-selection-lost-on-rerender: ticks live in a Set that survives
// renderMaintenance, and the re-rendered checkbox is restored as checked.
await test('batch selection survives a maintenance re-render and drops rows that stop being batchable',()=>{
  const c=ui();
  const row=(agent,extra={})=>({agent,current:'1.0.0',latest:'1.1.0',source:'npm',status:'update_available',installed:true,update_command:`npm install -g @x/${agent}@latest`,installation:{kind:'npm'},...extra});
  const good={cli_updates:[row('codex'),row('gemini'),row('grok',{update_command:null,installed:true})],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:new Date().toISOString()};
  c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'},gemini:{label:'Gemini',docs:'x'},grok:{label:'Grok',docs:'x'}}},good);
  assert.equal(typeof c.core.toggleBatch,'function','the page must own the selection, not the DOM');
  c.core.toggleBatch('codex',true);c.core.toggleBatch('grok',true);
  same(c.core.selectedBatch(),['codex'],'unbatchable rows are never selected');
  c.core.renderMaintenance();
  const html=c.node('#maintenance-grid').innerHTML;
  assert.match(html,/data-batch="codex"[^>]*\schecked\b/,'re-rendered checkbox restores the tick');
  assert(!/data-batch="gemini"[^>]*\schecked\b/.test(html),'unselected rows stay unticked');
  same(c.core.selectedBatch(),['codex'],'selection survives the re-render');
  assert.match(c.node('#batch-update').textContent,/Update 1 selected/);
  c.core.toggleBatch('codex',false);same(c.core.selectedBatch(),[]);
  c.core.toggleBatch('gemini',true);same(c.core.selectedBatch(),['gemini']);good.cli_updates[1]=row('gemini',{installed:false});c.core.renderMaintenance();
  same(c.core.selectedBatch(),[],'a row that lost its verified command is pruned on re-render');
});
await test('usage table says "0 of n reported", never a zero, for routes without CLI usage',()=>{
  const c=ui();c.init({platform:'win32',providers:{antigravity:{label:'Antigravity'},grok:{label:'Grok'}}},null);
  c.setUsage({rows:[{agent:'antigravity',reviews:3,tokens_reported:0,cost_reported:0,coverage:{tokens:'0 of 3',cost:'0 of 3'},median_total_tokens:null,total_cost_usd:null,cost_per_accepted_finding:null},
    {agent:'grok',reviews:2,tokens_reported:2,cost_reported:2,coverage:{tokens:'2 of 2',cost:'2 of 2'},median_total_tokens:12000,total_cost_usd:0.03,cost_per_accepted_finding:'no accepted findings'}],coverage:{reviews:5,reports_scanned:4,reports_available:4,reports_with_usage:2,limit:200},note:null});
  c.core.renderUsage();const html=c.node('#usage-table').innerHTML;
  assert.match(html,/not reported<\/span><small>0 of 3 reported/);assert.match(html,/12,000<small>2 of 2 reported/);assert.match(html,/no accepted findings/);assert.match(html,/as reported/);
  assert(!/<td>0<\/td>/.test(html),'absent data must never render as a zero');assert(!html.includes('null'));assert(!html.includes('NaN'));
  c.setUsage({rows:[],coverage:{},note:'No report carries CLI-reported usage yet.'});c.core.renderUsage();assert.match(c.node('#usage-table').innerHTML,/No report carries/);
});
await test('automatic updates card renders off by default with the exact timer command and no apply button',()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'}}},null);
  c.setClock({auto_update:{enabled:false,skill:true,clis:true,models:true,accept_protocol:false},clock:{},sources:[{name:'skill',kind:'skill',installed:'1.16.0',latest:'1.16.0',update_available:false,interval_ms:3600000,last_checked_at:null,next_due_at:null,last_error:null},{name:'cli:codex',kind:'cli',installed:'1.0.0',latest:'1.1.0',update_available:true,interval_ms:1800000,last_error:'HTTP 503'}],overhead_estimate_per_day:6,timer:{platform:'win32',install:'schtasks /Create /SC HOURLY /MO 6 /TN MOMM-UpdateClock /TR "x"',remove:'schtasks /Delete /TN MOMM-UpdateClock /F'},activity:{running:false}});
  c.core.renderUpdateClock();const html=c.node('#update-clock-card').innerHTML;
  assert.match(html,/data-clock-setting="enabled"(?! checked)/);assert(!html.includes('data-clock-action="apply"'),'apply is offered only when enabled');
  assert.match(html,/data-clock-setting="skill" checked disabled/,'sub-toggles are inert while the master is off');
  assert(html.includes('schtasks /Create /SC HOURLY /MO 6 /TN MOMM-UpdateClock /TR &quot;x&quot;'),'exact timer command shown, escaped');
  assert.match(html,/Estimated 6 conditional requests per day/);assert.match(html,/HTTP 503/);assert.match(html,/Codex CLI/);assert(!html.includes('undefined'));
});
// The card shows the last event's apply outcome — applied / skipped / failed —
// with each updated CLI's re-read version and probe verdict; a failed or
// unavailable probe reads "updated, containment not verified", never ready. It
// also discloses the synthetic probe traffic that enabling the switch causes.
await test('automatic updates card shows the last apply outcome per CLI, never presents an unverified route as ready, and discloses the probe traffic',async()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'},grok:{label:'Grok'},claude:{label:'Claude Code'}}},null);
  const base={auto_update:{enabled:true,skill:true,clis:true,models:true,accept_protocol:false},clock:{},sources:[],overhead_estimate_per_day:6,timer:{platform:'win32',install:'x',remove:'y'}};
  c.setClock({...base,activity:{running:false,last_event:'setup.open',last_finished_at:'2026-09-13T10:00:00.000Z',last_apply:{at:'2026-09-13T10:00:01.000Z',event:'setup.open',enabled:true,applied:2,skipped:1,failed:1,skipped_reason:null,
    rows:[{name:'cli:codex',cli:'codex',from:'1.0.0',to:'1.1.0',version:'1.1.0',probe_verdict:'fail',ready:false,verification:'updated, containment not verified'},{name:'cli:claude',cli:'claude',from:'1.0.0',to:'2.0.0',version:'2.0.0',probe_verdict:'pass',ready:true,verification:'verified: 2.0.0 passed the containment probe'}],
    failures:[{name:'cli:grok',reason:'exit 1'}],note:null}}});
  c.core.renderUpdateClock();const html=c.node('#update-clock-card').innerHTML;
  assert.match(html,/applied 2 \/ skipped 1 \/ failed 1/,'the last event outcome is counted on the card');assert.match(html,/setup\.open/);
  assert.match(html,/Codex CLI[^<]*<\/[^>]+>[^]*?1\.0\.0 → 1\.1\.0/,'the re-read version is shown for the applied CLI');
  assert.match(html,/updated, containment not verified/);assert.match(html,/probe fail/i);
  // Rows are cut at their own list item, so an empty or reversed slice can never satisfy a negative assertion.
  const applyRow=name=>{const start=html.indexOf(`data-apply-row="${name}"`),end=html.indexOf('</li>',start);assert(start>=0&&end>start,`apply row ${name} is rendered`);return html.slice(start,end);};
  const codexRow=applyRow('cli:codex');assert.match(codexRow,/probe fail/i);assert(!/\bready\b/i.test(codexRow),'a failed probe must not be presented as ready: '+codexRow);
  const claudeRow=applyRow('cli:claude');assert.match(claudeRow,/probe pass/i);assert.match(claudeRow,/· ready/i,'positive control: a passing probe reads as ready');
  assert.match(html,/Grok CLI[^]*?exit 1/,'a failed update is listed with its reason');
  assert.match(html,/one synthetic sentence and one synthetic 20-line diff per updated CLI to that CLI's provider/,'the probe traffic is disclosed on the card');
  c.setClock({...base,auto_update:{...base.auto_update,enabled:false},activity:{running:false,last_event:'setup.check',last_finished_at:'2026-09-13T10:00:00.000Z',last_apply:{at:'2026-09-13T10:00:01.000Z',event:'setup.check',enabled:false,applied:0,skipped:0,failed:0,skipped_reason:'auto_update_disabled',rows:[],failures:[],note:'automatic updates are off: checked only, nothing applied'}}});
  c.core.renderUpdateClock();const off=c.node('#update-clock-card').innerHTML;
  assert.match(off,/automatic updates are off: checked only, nothing applied/,'while disabled the card says nothing was applied');assert(!/applied 0 \/ skipped 0/.test(off),'no misleading zero tally while disabled');
  c.setClock({...base,activity:{running:false}});c.core.renderUpdateClock();
  assert.match(c.node('#update-clock-card').innerHTML,/No update has been applied from this Setup Center yet/,'no event yet reads as such, not as a zero tally');
  // Gate rev_20260919000938_1nkh clock-error-swallowed: a refresh that fails AFTER a good load keeps
  // the last known table but says, on the card, that it is stale and why; a later good load clears it.
  c.setApi(async()=>{throw new Error('synthetic <disk> failure');});await c.core.loadUpdateClock();
  const stale=c.node('#update-clock-card').innerHTML;
  assert.match(stale,/clock-table/,'the last known table stays');assert.match(stale,/could not be refreshed[^<]*synthetic &lt;disk&gt; failure/,'the refresh failure is shown, escaped, on the card');
  c.setApi(async()=>({...base,activity:{running:false}}));await c.core.loadUpdateClock();
  assert(!/could not be refreshed/.test(c.node('#update-clock-card').innerHTML),'a good refresh clears the notice');
  // Gate rev_20260919023950_h6hn trigger-masks-operation-failure: a check that FAILED answers 200 with
  // result:null and the reason in activity.last_error. It must never be reported as "skipped: another
  // check is running", and the card names the failure, escaped.
  c.setApi(async()=>({...base,result:null,activity:{running:false,last_event:'setup.check',last_error:'registry <down>'}}));
  c.toasts.length=0;await c.core.clockAction('check');
  assert.equal(c.toasts.length,1);assert.match(c.toasts[0],/Check failed: registry <down>/);assert(!/another check is running/.test(c.toasts[0]),c.toasts[0]);
  assert.match(c.node('#update-clock-card').innerHTML,/Last check or apply failed: registry &lt;down&gt;/);
  // clock-poll-stale-get: a poll that was already in flight when a POST answered must not paint its
  // older snapshot over the newer state.
  {let releaseGet;const mark=v=>({...base,sources:[{name:'skill',kind:'skill',installed:v,latest:v,update_available:false}],activity:{running:false}});
    c.setApi((p,o)=>o?.method==='POST'?Promise.resolve({...mark('9.9.9-post'),result:{ran:true,results:[]}}):new Promise(resolve=>{releaseGet=()=>resolve(mark('0.0.1-older-get'));}));
    const poll=c.core.loadUpdateClock();await c.core.clockAction('check');
    assert.match(c.node('#update-clock-card').innerHTML,/9\.9\.9-post/);
    releaseGet();await poll;
    assert.match(c.node('#update-clock-card').innerHTML,/9\.9\.9-post/,'the newer POST state stays on the card');assert(!/0\.0\.1-older-get/.test(c.node('#update-clock-card').innerHTML),'an older GET must not overwrite it');
    // The other order: a long POST that answers after polls came and went is the newest state and is shown.
    let releasePost;c.setApi((p,o)=>o?.method==='POST'?new Promise(resolve=>{releasePost=()=>resolve({...mark('7.7.7-long-post'),result:{ran:true,results:[]}});}):Promise.resolve(mark('5.5.5-poll')));
    const long=c.core.clockAction('check');await c.core.loadUpdateClock();
    assert.match(c.node('#update-clock-card').innerHTML,/5\.5\.5-poll/);releasePost();await long;
    assert.match(c.node('#update-clock-card').innerHTML,/7\.7\.7-long-post/,'a POST answer is as new as its arrival');}
  // clock-stale-result: while a new run is in flight the previous failure is not the current state.
  c.setClock({...base,activity:{running:true,last_event:'apply',last_error:'registry <down>'}});c.core.renderUpdateClock();
  assert(!/Last check or apply failed/.test(c.node('#update-clock-card').innerHTML),'a previous failure is not shown as current while a run is in flight');
  c.setApi(async()=>({...base,result:{ran:false,skipped_reason:'NO_UPDATE_CHECK is set'},activity:{running:false}}));
  c.toasts.length=0;await c.core.clockAction('check');
  assert.match(c.toasts[0],/Check skipped: NO_UPDATE_CHECK is set/);assert(!/failed/.test(c.node('#update-clock-card').innerHTML.match(/Last check or apply[^<]*/)?.[0]||''));
});
// effective-prompt-preview-overclaims: the preview is built with a contract stub
// and no persona, so the page and API call it a guidance preview and say what is missing.
await test('the guidance preview is labelled as such and notes that the built-in contract and persona are not rendered',()=>{
  const html=fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8');
  assert(!/Effective prompt preview/i.test(html),'the old label overclaims');assert.match(html,/Guidance preview/);assert.match(html,/id="guidance-preview-note"/);
  assert.match(html,/shows the resolved guidance layers in position; the built-in contract and persona text are not rendered here/);
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'}}},null);
  c.setGuidance({routes:['codex'],guidance_preview:{codex:'[guidance preview stub]\nGUIDANCE FOR codex'},guidance_preview_note:'shows the resolved guidance layers in position; the built-in contract and persona text are not rendered here',effective:{},resolve_error:null});
  c.core.renderGuidancePreview();
  assert.equal(c.node('#guidance-preview').textContent,'[guidance preview stub]\nGUIDANCE FOR codex','the page reads the renamed API field');
  assert.match(c.node('#guidance-preview-note').textContent,/built-in contract and persona text are not rendered here/);
});
await test('guidance editor omits empty blocks and totals a route against user-level layers',()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'}}},null);
  c.setGuidance({routes:['codex'],effective:{codex:{layers:[{name:'persona',chars:999},{name:'user:*',chars:100},{name:'project:.reviewrules',chars:50},{name:'project:*',chars:7000}]}}});
  assert.equal(c.core.routeTotal('codex',{'*':'abcd',codex:'   '}),100+50+4+2*2,'persona and stale project blocks excluded; blank draft blocks skipped');
  const editor=c.node('#guidance-editor');editor.querySelectorAll=()=>[{dataset:{guidance:'governor'},value:'  '},{dataset:{guidance:'*'},value:'keep spacing  '},{dataset:{guidance:'codex'},value:''}];
  assert.equal(JSON.stringify(c.core.draftGuidance()),JSON.stringify({reviewers:{'*':'keep spacing  '}}));
});
await test('declining update never calls mutation API',async()=>{
  const c=ui();let calls=0;c.setApi(async()=>{calls++;return {};});
  c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},{cli_updates:[{agent:'codex',current:'1.0.0',status:'update_available',installed:true,update_command:'codex update'}],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{platform:'win32',node:'22',git:'2',powershell:'7',node_ready:true},checked_at:'2026-10-09T00:00:00Z'});await c.core.launchAction('codex','update');assert.equal(calls,0);
  c.window.confirm=()=>true;await c.core.launchAction('codex','update');assert.equal(calls,1,'positive control must reach the same instrumented API');
});
await test('quota failure is not turned into authentication advice',()=>{
  const c=ui();c.fail('copilot',{route_status:'error',detail:'Monthly quota exceeded'});
  assert.equal(c.core.routeCopy({agent:'copilot'},'failed'),'Monthly quota exceeded');
  assert.equal(c.core.modelFact({agent:'copilot'},'failed',{}),'Check failed');
});
await test('malformed maintenance never replaces last good state',async()=>{
  const good={cli_updates:[],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:new Date().toISOString()};
  for(const bad of [{},{...good,models:undefined},{...good,cli_updates:''},{...good,environment:{api_key_names_present:null}},{...good,runtime:{platform:null}}]) {
    const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'}}},good);c.setReport({routes:[{agent:'codex',installed:true,ready:true}]});c.setApi(async()=>bad);
    await c.core.loadMaintenance();assert.equal(c.getMaintenance(),good,'invalid payload poisoned cached display');assert.doesNotThrow(()=>c.core.render());
  }
});
await test('failed login can be verified again without erasing the failed check',()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'},copilot:{label:'Copilot'}}},null);
  const route={agent:'codex',installed:true,ready:true};c.fail('codex',{route_status:'authentication_required',detail:'Expired login'});
  const html=c.core.providerCard(route);assert.match(html,/data-action="login"/);assert.match(html,/data-test="codex"/);assert.equal(c.core.routeState(route),'failed');
  c.fail('copilot',{route_status:'error',detail:'Monthly quota exceeded'});const quota=c.core.providerCard({...route,agent:'copilot'});assert.match(quota,/data-test="copilot"/);assert(!quota.includes('data-action="login"'));
});
// --- 1.16.0 gate findings (runs rev_20260913144450_tkrr) -------------------------------
// expired-verification-resurrected: once readiness falls, the cached success is
// gone for good; the session that returns must be verified again.
await test('an expired session drops the cached verification; a returning session reads Session found, not Verified',async()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);
  const status=ready=>({routes:[{agent:'codex',role:'reviewer',installed:true,ready}]});
  c.setApi(async()=>status(true));await c.core.refresh();c.pass('codex');
  assert.equal(c.core.routeState(c.getReport().routes[0]),'ready','control: a fresh success on a ready route is Verified');
  c.setApi(async()=>status(false));await c.core.refresh();assert.equal(c.core.routeState(c.getReport().routes[0]),'login');
  c.setApi(async()=>status(true));await c.core.refresh();
  assert.equal(c.core.routeState(c.getReport().routes[0]),'detected','the old session\'s verification must not resurrect as Verified');
});
// governor-transition-retains-old-work: the previous governor's in-flight
// status poll and verification job are discarded; the new governor gets its
// own status request.
await test('changing governor discards in-flight status polls and verification jobs from the previous governor',async()=>{
  const timers=fakeTimers();const c=ui({...timers});
  c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'},claude:{label:'Claude',docs:'x'},grok:{label:'Grok',docs:'x'}}},null);
  const d=deferredApi();c.setApi(d.stub);
  const governor=c.node('#governor');governor.value='codex';
  c.core.refresh();c.core.runTest('grok');await flush();
  assert.equal(d.find('/api/status').length,1);assert.equal(d.find('/api/test','POST').length,1);
  governor.value='claude';governor.listeners.change();await flush();
  d.find('/api/status')[0].resolve({routes:[{agent:'claude',role:'reviewer',installed:true,ready:true},{agent:'codex',role:'governor'}]});
  d.find('/api/test','POST')[0].resolve({id:'job-a'});await flush();await timers.tick();
  for(const call of d.find('/api/job/job-a'))call.resolve({status:'success',result:{route_status:'success'}});await flush();
  const forB=d.find('/api/status').filter(call=>call.path.includes('governor=claude'));
  assert.equal(forB.length,1,'a status request for the new governor must be issued: '+d.calls.map(x=>x.path).join(', '));
  assert.notEqual(c.getReport()?.routes?.[0]?.agent,'claude','the old governor\'s late routes must not become the report');
  assert.equal(c.getLive().has('grok'),false,'the old governor\'s verification must not repopulate live results');
  forB[0].resolve({routes:[{agent:'codex',role:'reviewer',installed:true,ready:true},{agent:'claude',role:'governor'}]});await flush();
  assert.equal(c.getReport().routes[1].agent,'claude','control: the new governor\'s answer is applied');
});
// quick-setup-duplicates-running-tests: one verification per provider at a time.
await test('Quick Setup and repeated clicks never start a second verification for a provider already being verified',async()=>{
  const timers=fakeTimers();const c=ui({...timers});
  c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'},grok:{label:'Grok',docs:'x'}}},null);
  const d=deferredApi();c.setApi(d.stub);
  c.core.runTest('codex');c.core.runTest('codex');await flush();
  const posts=()=>d.find('/api/test','POST').map(t=>t.body.provider);
  same(posts(),['codex'],'a second manual click must reuse the running job');
  c.core.runQuickSetup();await flush();
  d.find('/api/status')[0].resolve({routes:[{agent:'codex',installed:true,ready:true},{agent:'grok',installed:true,ready:true}]});await flush();
  d.find('/api/maintenance','POST')[0].reject(new Error('offline'));await flush();
  same(posts(),['codex','grok'],'Quick Setup skips the provider whose check is still running');
});
// late-poll-error-overwrites-success / run-test-unbounded-async-interval: polls
// are sequential (never overlapping) and stop for good once the job settles.
await test('verification polls never overlap, and a settled job is never touched by a later poll',async()=>{
  const timers=fakeTimers();const c=ui({...timers});
  c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);c.setReport({routes:[{agent:'codex',installed:true,ready:true}]});
  const d=deferredApi();c.setApi(d.stub);
  const run=c.core.runTest('codex');await flush();
  d.find('/api/test','POST')[0].resolve({id:'j1'});await flush();
  await timers.tick();await timers.tick();await timers.tick();
  assert.equal(d.find('/api/job/j1').length,1,'no poll may be issued while the previous one is unanswered');
  d.find('/api/job/j1')[0].resolve({status:'success',result:{route_status:'success'}});await flush();
  assert.equal((await run).status,'success');
  await timers.tick();await timers.tick();
  assert.equal(d.find('/api/job/j1').length,1,'no poll after the job settled');
  assert.equal(c.getLive().get('codex').status,'success','a settled success is never overwritten');
  assert.equal(c.core.routeState({agent:'codex',installed:true,ready:true}),'ready');
});
await test('a verification that never settles ends in a visible timeout state instead of polling forever',async()=>{
  let now=1_000_000;class FakeDate extends Date{static now(){return now;}}
  const timers=fakeTimers();const c=ui({...timers,Date:FakeDate});
  c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);c.setReport({routes:[{agent:'codex',installed:true,ready:true}]});
  const d=deferredApi();c.setApi(d.stub);
  const run=c.core.runTest('codex');await flush();
  d.find('/api/test','POST')[0].resolve({id:'j2'});await flush();
  for(let i=0;i<400&&c.getLive().get('codex').status==='running';i++){await timers.tick();for(const call of d.find('/api/job/j2').filter(x=>!x.settled))call.resolve({status:'running'});now+=1800;await flush();}
  const live=c.getLive().get('codex');
  assert.equal(live.status,'failed','after 12 minutes of "running" the card must show a failure, not spin forever');
  assert.equal(live.result?.route_status,'timeout');
  assert.equal(c.core.routeState({agent:'codex',installed:true,ready:true}),'failed');
  assert.match(c.core.routeCopy({agent:'codex'},'failed'),/time|minute/i);
  assert.equal(timers.pending().length,0,'no timer keeps polling after the timeout');
  assert.equal((await run).status,'failed');
});
await test('verification shows real dispatcher progress and settles a lost status request visibly',async()=>{
  const timers=fakeTimers(), c=ui({...timers});
  c.init({platform:'win32',providers:{copilot:{label:'Copilot',docs:'x'}}},null);
  c.setReport({routes:[{agent:'copilot',installed:true,ready:true}]});
  const d=deferredApi();c.setApi(d.stub);
  const run=c.core.runTest('copilot');await flush();
  d.find('/api/test')[0].resolve({id:'j3'});await flush();await timers.tick();
  d.find('/api/job/j3')[0].resolve({status:'running',phase:'waiting',received_output:true});await flush();
  assert.match(c.core.routeCopy({agent:'copilot'},'testing'),/produced output.*elapsed/);
  await timers.tick();const timeout=new Error('deadline');timeout.name='TimeoutError';
  d.find('/api/job/j3')[1].reject(timeout);await flush();
  assert.equal((await run).result.route_status,'unconfirmed');
  assert.match(c.core.routeCopy({agent:'copilot'},'failed'),/private ledger/);
  assert.equal(d.find('/api/test','POST').length,1);
});
// save-response-discards-new-edits: text typed while the POST is in flight
// stays in the editor; the response refreshes sha/trust only.
await test('edits typed while a guidance save is in flight survive the save response',async()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex'}}},null);
  const editor=c.node('#guidance-editor');let areas=[];
  const unescape=s=>s.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
  Object.defineProperty(editor,'innerHTML',{set(html){areas=[...html.matchAll(/<textarea data-guidance="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)].map(m=>({dataset:{guidance:unescape(m[1])},value:unescape(m[2])}));},get(){return areas.map(a=>`${a.dataset.guidance}=${a.value}`).join('|');}});
  editor.querySelectorAll=sel=>sel==='[data-guidance]'?areas:[];
  const snapshot=governor=>({file:'.momm/guidance.json',user_file:'u',routes:['codex'],project:{governor},project_sha256:'a'.repeat(64),trusted:true,user:null,effective:{},guidance_preview:{},notices:[]});
  c.setGuidance(snapshot('first'));c.core.renderGuidance();
  const area=()=>areas.find(a=>a.dataset.guidance==='governor');
  area().value='first edited';
  const d=deferredApi();c.setApi(d.stub);c.window.confirm=()=>true;
  const saving=c.core.saveGuidanceDraft();await flush();
  assert.equal(d.find('/api/guidance','POST')[0].body.guidance.governor,'first edited');
  area().value='first edited, then more';
  d.find('/api/guidance','POST')[0].resolve(snapshot('first edited'));await saving;
  assert.equal(area().value,'first edited, then more','typing during the save must not be discarded');
  assert.equal(c.getGuidance().project.governor,'first edited','the response still refreshes the loaded state');
  const again=c.core.saveGuidanceDraft();await flush();d.find('/api/guidance','POST')[1].resolve(snapshot('first edited, then more'));await again;
  assert.equal(area().value,'first edited, then more','control: an untouched editor shows the saved text');
});
// maintenance-validation-commits-invalid-state: rows that cannot be rendered are
// refused before the last good state is replaced.
await test('maintenance rows that cannot be rendered are refused before replacing the last good state',async()=>{
  const good={cli_updates:[{agent:'codex',current:'1.0.0',latest:'1.1.0',source:'npm',status:'update_available',installed:true,update_command:'npm i',installation:{kind:'npm'}}],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:new Date().toISOString()};
  for(const bad of [{cli_updates:[{}],models:[],skills:{versions:[]},environment:{},runtime:{platform:'linux'}},{...good,cli_updates:[{agent:'nobody'}]}]){
    const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},good);c.setReport({routes:[{agent:'codex',installed:true,ready:true}]});c.core.renderMaintenance();
    c.setApi(async()=>bad);await c.core.loadMaintenance();
    assert.equal(c.getMaintenance(),good,'an unrenderable payload replaced the last good state: '+JSON.stringify(bad.cli_updates));
    assert.doesNotThrow(()=>{c.core.renderMaintenance();c.core.render();});
    assert.match(c.node('#maintenance-grid').innerHTML,/data-maint-provider="codex"/,'the existing update control still renders from the retained state');
  }
});
// shutdown-failure-reported-as-closed: a failed shutdown keeps the page usable.
await test('a failed shutdown request keeps the page usable instead of announcing the server closed',async()=>{
  const c=ui();c.init({platform:'win32',providers:{}},null);
  c.setApi(async()=>{throw new Error('HTTP 500');});
  c.document.body.innerHTML='<main id="page">live</main>';
  const close=c.node('#close-server').listeners.click;assert.equal(typeof close,'function');
  await assert.doesNotReject(Promise.resolve(close({})),'the click handler must not leave an unhandled rejection');await flush();
  assert.equal(c.document.body.innerHTML,'<main id="page">live</main>','the server is still running; the page must not claim otherwise');
  assert.equal(c.node('#close-server').disabled,false,'the Close control stays available for a retry');
  c.setApi(async()=>({closing:true}));await close({});await flush();
  assert.match(c.document.body.innerHTML,/Setup Center closed/,'control: a successful shutdown shows the closed page');
});
// api-post-null-session-deref: a POST before the session exists rejects with a
// plain error the callers already handle, not a TypeError from inside api().
await test('a POST before the session is ready rejects with a plain error, never a TypeError, and never reaches fetch',async()=>{
  const c=ui();let fetched=0;c.fetch=()=>{fetched++;throw new Error('Unexpected network');};c.setSession(null);
  await assert.rejects(c.core.api('/api/shutdown',{method:'POST',body:'{}'}),e=>e.constructor.name!=='TypeError'&&/session/i.test(e.message));
  assert.equal(fetched,0,'nothing may be sent without the session token');
  c.setSession({token:'t'});await assert.rejects(c.core.api('/api/shutdown',{method:'POST',body:'{}'}),/Unexpected network/);assert.equal(fetched,1,'control: with a session the request reaches fetch');
});
// dark-theme-white-contrast / toast-ink-contrast / guidance-user-not-grid: the
// toast and the light primary button take their pair from tokens that both
// palettes define with WCAG AA contrast; .guidance-user is a grid on its own.
const css=fs.readFileSync(new URL('../assets/setup-ui/styles.css',import.meta.url),'utf8');
const theme=fs.readFileSync(new URL('../assets/setup-ui/momm-theme.css',import.meta.url),'utf8');
function luminance(hex){const m=/^#([0-9a-f]{6})$/i.exec(hex.trim());assert(m,`not a 6-digit hex colour: ${hex}`);const [r,g,b]=[0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)/255).map(c=>c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4);return 0.2126*r+0.7152*g+0.0722*b;}
function contrast(a,b){const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+0.05)/(lo+0.05);}
function block(selector,source=css){const i=source.indexOf(selector);assert(i>=0,`missing rule ${selector}`);const open=source.indexOf('{',i),close=source.indexOf('}',open);return source.slice(open+1,close);}
function token(body,name){const m=new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(body);assert(m,`token ${name} not declared in this palette`);return m[1].trim();}
await test('WCAG helper sanity',()=>{assert(Math.abs(contrast('#ffffff','#000000')-21)<0.01);assert(contrast('#ffffff','#e6ffe6')<1.1,'the reported white-on-dark-ink toast really was unreadable');assert(contrast('#00c27a','#ffffff')<3,'the reported dark --green on a white button really failed AA');});
await test('neutral chips retain 4.5:1 text contrast in every palette',()=>{
  const chip=block('.chip-neutral,',theme),fg=/color:\s*var\((--[\w-]+)\)/.exec(chip),bg=/background:\s*var\((--[\w-]+)\)/.exec(chip);
  assert(fg&&bg);
  for(const selector of [':root {',':root[data-theme="dark"]',':root:not([data-theme="light"])']){
    const palette=block(selector,theme),ratio=contrast(token(palette,fg[1]),token(palette,bg[1]));
    assert(ratio>=4.5,`${selector} neutral chip contrast ${ratio.toFixed(2)}:1`);
  }
});
// Gate rev_20260919000938_1nkh light-chip-aa-fail / muted-chip-opacity / low-contrast-focus-ring /
// dark-focus-ring-contrast: every status chip is 11px text (4.5:1) in every palette, a dashed
// chip is never dimmed by opacity, and the focus ring is a solid token colour at 3:1 or better.
const palettes=[':root {',':root[data-theme="dark"]',':root:not([data-theme="light"])'];
const ruleFor=selector=>{const i=theme.indexOf(selector);assert(i>=0,`missing rule ${selector}`);const open=theme.indexOf('{',i);return theme.slice(open+1,theme.indexOf('}',open));};
const colourVar=(body,property)=>{const m=new RegExp(`(?:^|[;\\s])${property}:\\s*var\\((--[\\w-]+)\\)`).exec(body);assert(m,`${property} must be a palette token in: ${body.trim()}`);return m[1];};
await test('every status chip keeps 4.5:1 text contrast in every palette, with no opacity dimming',()=>{
  for(const selector of ['.chip {','.chip-good,','.chip-warn,','.chip-bad,','.chip-neutral,']){
    const body=ruleFor(selector),fg=colourVar(body,'color'),bg=colourVar(body,'background');
    for(const name of palettes){const palette=block(name,theme),ratio=contrast(token(palette,fg),token(palette,bg));assert(ratio>=4.5,`${selector} ${fg} on ${bg} in ${name} is ${ratio.toFixed(2)}:1`);}
  }
  const dashed=ruleFor('.chip-self_excluded,'),fg=colourVar(dashed,'color');
  assert(!/opacity/.test(dashed),'a dashed chip must not be dimmed below its measured contrast');assert.match(dashed,/background:\s*transparent/);
  for(const name of palettes)for(const surface of ['--paper','--card']){const palette=block(name,theme),ratio=contrast(token(palette,fg),token(palette,surface));assert(ratio>=4.5,`dashed chip ${fg} on ${surface} in ${name} is ${ratio.toFixed(2)}:1`);}
});
await test('keyboard focus ring is a solid palette colour with at least 3:1 against both page surfaces',()=>{
  const ring=ruleFor('.theme-toggle:focus-visible'),m=/outline:\s*3px solid var\((--[\w-]+)\)/.exec(ring);
  assert(m,'the focus ring must be a solid token colour, never a translucent rgba');
  for(const name of palettes)for(const surface of ['--paper','--card']){const palette=block(name,theme),ratio=contrast(token(palette,m[1]),token(palette,surface));assert(ratio>=3,`focus ring on ${surface} in ${name} is ${ratio.toFixed(2)}:1`);}
});
// Gate rev_20260919000938_1nkh reduced-motion-regression / ungated-page-motion: the gate moved from
// styles.css into the shared theme, which both pages load; it must cover animation, transition and
// smooth scrolling for every element, and the Setup Center must actually load that stylesheet.
await test('reduced motion disables every animation, transition and smooth scroll through the shared theme',()=>{
  const reduce=ruleFor('@media (prefers-reduced-motion: reduce)');
  assert.match(reduce,/\*, \*::before, \*::after/);
  for(const rule of ['animation: none !important','transition: none !important','scroll-behavior: auto !important'])assert(reduce.includes(rule),`reduced-motion gate lacks ${rule}`);
  const page=fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8');
  assert(page.indexOf('href="/momm-theme.css"')>=0&&page.indexOf('href="/momm-theme.css"')<page.indexOf('href="/styles.css"'),'the Setup Center loads the shared theme');
  assert(/animation:/.test(css)&&!/prefers-reduced-motion/.test(css),'styles.css animates and relies on the theme gate, so the gate above is load-bearing');
});
await test('theme cross-fade is opt-in to no-preference motion policy',()=>{
  const noPreference=block('@media (prefers-reduced-motion: no-preference)',theme);
  assert.match(noPreference,/html\.theme-switching/);
  assert.match(noPreference,/transition:/);
});
for(const [palette,selector] of [['light',':root {'],['dark toggle',':root[data-theme="dark"]'],['dark system',':root:not([data-theme="light"])']]){
  await test(`${palette} palette declares toast and light-button pairs with contrast >= 4.5:1`,()=>{
    const body=block(selector,theme);
    for(const [bg,ink] of [['--toast-bg','--toast-ink'],['--light-button-bg','--light-button-ink']]){
      const ratio=contrast(token(body,bg),token(body,ink));assert(ratio>=4.5,`${palette} ${ink} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  });
}
await test('toast and light primary button read their colours from the tokens, never a hard-coded white',()=>{
  const toast=block('.toast {');assert.match(toast,/color:\s*var\(--toast-ink\)/);assert.match(toast,/background:\s*var\(--toast-bg\)/);assert(!/color:\s*white/.test(toast));assert(!/var\(--ink\)/.test(toast));
  const button=block('.button.primary.light {');assert.match(button,/color:\s*var\(--light-button-ink\)/);assert.match(button,/background:\s*var\(--light-button-bg\)/);assert(!/(?:^|[;\s])(?:color|background(?:-color)?):\s*(?:white|#fff(?:fff)?)\b/i.test(button),'no hard-coded white paint (white-space is not a colour)');
});
await test('.guidance-user establishes its own grid',()=>{assert.match(block('.guidance-user {'),/display:\s*grid/);});
// single-source-tokens: the theme declares every shared token in all three palettes and styles.css declares none of them;
// both pages read the same chip and table rules from the theme.
await test('momm-theme.css is the single source of tokens; styles.css keeps layout only',()=>{
  const tokens=['--ink','--muted','--paper','--card','--line','--green','--green-bright','--mint','--amber','--amber-soft','--red','--red-soft','--shadow','--glass','--pill','--hairline','--toast-bg','--toast-ink','--light-button-bg','--light-button-ink','--on-green','--chip-muted','--chip-amber'];
  for(const selector of [':root {',':root[data-theme="dark"]',':root:not([data-theme="light"])']){const body=block(selector,theme);for(const name of tokens)token(body,name);}
  for(const name of [...tokens,'--font-display','--font-sans','--font-mono','--ease','--dur','--dur-fast'])assert(!new RegExp(`${name}\\s*:`).test(css),`${name} must not be redefined in styles.css`);
  assert(!/^:root\s*\{/m.test(css),'styles.css has no :root palette block');
  for(const rule of ['.theme-toggle {','.orbit {','.momm-topbar {','.momm-brand-mark {','.momm-nav a,','.chip {','.chip-good,','.chip-bad,','.momm-table {','@keyframes rise','@keyframes toast-in','html.theme-switching'])assert(theme.includes(rule),`theme carries ${rule}`);
  for(const rule of ['@keyframes rise','.theme-toggle {','.orbit {','.chip {','.momm-table {'])assert(!css.includes(rule),`styles.css no longer carries ${rule}`);
});
await test('the dashboard emits the shared chip classes and tables compose .momm-table',()=>{
  const c=ui();const names=['codex','claude','gemini','antigravity','copilot','grok'];
  c.init({platform:'win32',providers:Object.fromEntries(names.map(n=>[n,{label:n,docs:'https://example.invalid'}]))},{cli_updates:[{agent:'grok',current:'1.0.0',latest:'1.1.0',status:'update_available',update_command:'grok update'}],models:[]});
  const detected=c.core.providerCard({agent:'codex',installed:true,ready:true,version:'1.0.0'}),missing=c.core.providerCard({agent:'grok',installed:false,ready:false});
  assert.match(detected,/class="chip status chip-warn"/,'a detected-but-unverified route is an amber chip');assert.match(missing,/class="chip status chip-warn"/);
  c.pass('codex');assert.match(c.core.providerCard({agent:'codex',installed:true,ready:true,version:'1.0.0'}),/class="chip status chip-good"/,'a verified route is a green chip');
  c.fail('codex',{route_status:'error'});assert.match(c.core.providerCard({agent:'codex',installed:true,ready:true,version:'1.0.0'}),/class="chip status chip-bad"/);
  for(const html of [detected,missing])assert(!/class="status (ready|login|install|failed)"/.test(html),'no legacy colour classes remain');
  assert.match(c.core.miniStatus('current'),/^<span class="chip chip-good mini-status">/);assert.match(c.core.miniStatus('missing'),/chip chip-bad/);assert.match(c.core.miniStatus('unknown'),/chip chip-neutral/);
  assert.equal((client.match(/<table class="momm-table cli-table/g)||[]).length,4,'every dashboard table composes the shared table rules (CLI versions, update clock, usage, modalities)');
});
// --- Modalities panel (1.16 E7) ---------------------------------------------------------------
// Routes: GET needs the session token and serves the snapshot; POST hands the handler's
// status through, so a generation probe without consent is the 409 the handler returns.
await test('the capabilities routes need the session token and pass the handler status through',async()=>{
  const denied=await handler({},false).serve({method:'GET',url:'/api/capabilities',socket:{}},{});assert.equal(denied.status,403);
  const served=await handler({}).serve({method:'GET',url:'/api/capabilities',socket:{}},{});assert.equal(served.status,200);assert.deepEqual(Object.keys(served.value.routes),['codex']);
  const refused=await handler({op:'probe',cli:'codex',generate:true}).serve({method:'POST',url:'/api/capabilities',socket:{}},{});assert.equal(refused.status,409,'probe generation without consent is refused at the handler and the route keeps the 409');
  const planned=await handler({op:'plan',need:{input:['text'],output:['image']}}).serve({method:'POST',url:'/api/capabilities',socket:{}},{});assert.equal(planned.status,200);assert.equal(planned.value.op,'plan');
  const gone=await handler({},true,{capabilitiesSnapshot:async()=>({status:503,value:{error:'registry unavailable'}})}).serve({method:'GET',url:'/api/capabilities',socket:{}},{});assert.equal(gone.status,503,'no registry degrades to 503, never a crash');
  const noToken=await handler({op:'plan',need:{}},false).serve({method:'POST',url:'/api/capabilities',socket:{}},{});assert.equal(noToken.status,403);
});
// The production handler with a fake registry module: consent gate, exact disclosure echo,
// blocked generative cells skipped without a request, input probes through the injected exec,
// plan passed through, busy guard.
import {runModalityProbes,generativeCells,routeDisclosure,latestModalityProbes} from './probes.mjs';
function capabilitiesSlice({matrix,planResult={possible:true,steps:[],routes_used:['codex'],blocked_by:[]},maxJobs=12,cliVersion=async()=>'9.9.9'}={}) {
  const a=source.indexOf('// --- Modalities panel (1.16 E7)'),b=source.indexOf('// --- Ledger auto-regeneration',a);assert(a>=0&&b>a);
  const written=[];
  const module={effective:({installedVersions})=>JSON.parse(JSON.stringify({...matrix,installed:installedVersions})),clearingAction:(blocker,route)=>`clear ${blocker} on ${route}`,levelAction:()=>null,writeOverlayEntry:(home,entry)=>{written.push({home,entry});},routable:c=>!!c&&['verified','documented'].includes(c.level)&&!c.blocker};
  const registry={module,plan:(m,need,extra)=>({...planResult,need,...extra}),error:null};
  const c=vm.createContext({providers:Object.fromEntries(['codex','claude','gemini','antigravity','copilot','grok'].map(a=>[a,{label:a,modalities:a==='grok'?['text']:['text','image','pdf']}])),jobs:new Map(),maxJobs,crypto,safeDetail:s=>String(s),os,process,Promise,Date,JSON,Object,Array,String,Number,Boolean,Set,Map,parseVersion:s=>String(s||'').match(/\d+\.\d+\.\d+/)?.[0]||null,cliVersion,probeExec:async()=>{throw new Error('the server exec must not be used when a test exec is injected');},recordProbe:()=>{},runModalityProbes,generativeCells,routeDisclosure,latestModalityProbes:()=>({})});
  vm.runInContext(source.slice(a,b)+';capabilitiesRegistry=this.registry;this.snapshot=capabilitiesSnapshot;this.handle=handleCapabilities;this.jobs=jobs;',Object.assign(c,{registry}));
  return {c,written,registry};
}
import crypto from 'node:crypto';
const capMatrix={schema:'momm-capabilities-effective/1',machine_id:'m',captured_at:'2026-09-13',overlay:{applied:1,reprobe:0,invalidated:[],stale:[]},routes:{
  codex:{installed_version:'9.9.9',input:{text:{level:'verified'},image:{level:'verified',how:'-i {file}',evidence:{help_capture:'references/cli/help/codex-exec.txt:37'}},pdf:{level:'no'}},output:{image_gen:{level:'documented',how:'image_gen tool',harvest:'~/.codex/generated_images/**/*.png',mime:'image/png'}}},
  claude:{installed_version:null,input:{text:{level:'verified'},image:{level:'documented'},pdf:{level:'documented'}},output:{image_gen:{level:'no'}}},
  gemini:{input:{text:{level:'verified'},image:{level:'documented',blocker:'auth_tier',source:'overlay',reason:'IneligibleTierError',overlay:{at:'2026-09-13T00:00:00.000Z',expires_at:'2026-09-20T00:00:00.000Z'}}},output:{}},
  antigravity:{input:{text:{level:'verified'},image:{level:'documented',requires:['--new-project']}},output:{image_gen:{level:'documented',harvest:'~/.gemini/antigravity-cli/brain/**/*.jpg',mime:'image/jpeg'},code_exec:{level:'documented',blocker:'allowlist'}}},
  copilot:{input:{text:{level:'verified'},image:{level:'verified',blocker:'reprobe',source:'overlay',reason:'quota recorded 2026-09-01 is expired; probe before routing'}},output:{}},
  grok:{input:{text:{level:'verified'},image:{level:'documented'},speech:{level:'model-only'}},output:{image_gen:{level:'documented',harvest:'~/.grok/sessions/**/images/*.jpg',mime:'image/jpeg'},video_gen:{level:'documented',blocker:'zdr',source:'overlay',harvest:'~/.grok/sessions/**/*.mp4',mime:'video/mp4'}}}}};
// syntheticPng (probes.mjs) writes a stored (uncompressed) IDAT: 8-byte signature, IHDR chunk
// (25 bytes), IDAT header (8 bytes), zlib header (2 bytes), stored-block header (5 bytes) and
// the first scanline's filter byte at offset 48, so bytes 49-51 are the first pixel's RGB.
const colourOf=file=>{const b=fs.readFileSync(file);const [r,g,bl]=[b[49],b[50],b[51]];return r>200&&g>200?'yellow':r>200?'red':g>150?'green':bl>150?'blue':'unknown';};
// Waits for a job to leave "running"; a job still running after five seconds is a failure in its own right.
const settle=async job=>{for(let i=0;i<500&&job.status==='running';i++)await new Promise(r=>setTimeout(r,10));if(job.status==='running')throw new Error(`job ${job.id} for ${job.provider} still running after 5 s`);return job;};
await test('the capabilities snapshot carries blockers with clearing actions, per-route disclosures and derived pipelines',async()=>{
  const {c}=capabilitiesSlice({matrix:capMatrix});
  const snap=await c.snapshot({home:os.tmpdir(),installedVersions:{codex:'9.9.9'}});
  assert.equal(snap.status,200);const v=snap.value;
  assert.equal(v.routes.gemini.input.image.blocker,'auth_tier');
  same(v.blockers.map(b=>`${b.route}.${b.direction}.${b.modality}=${b.blocker}`),['gemini.input.image=auth_tier','antigravity.output.code_exec=allowlist','copilot.input.image=reprobe','grok.output.video_gen=zdr']);
  assert.equal(v.blockers.find(b=>b.blocker==='reprobe').clearing_action,'clear reprobe on copilot');assert.equal(v.blockers.find(b=>b.blocker==='auth_tier').expires_at,'2026-09-20T00:00:00.000Z');
  assert.equal(v.generation.grok.open,1);assert.equal(v.generation.grok.cells.find(x=>x.cell==='video_gen').blocked,true);assert.equal(v.generation.grok.cells.find(x=>x.cell==='video_gen').clearing_action,'clear zdr on grok');
  assert.match(v.generation.grok.disclosure,/image_gen/);assert(!v.generation.grok.disclosure.includes('video_gen'),'a blocked cell is not in the disclosure');assert.match(v.generation.codex.disclosure,/quota is spent/);assert.equal(v.generation.claude.disclosure,null);
  same(v.pipelines.image_critique.routes,['codex','claude','antigravity'],'grok binds no media on the card, gemini and copilot are blocked');
  same(v.pipelines.image_critique.blocked,[{route:'gemini',blocker:'auth_tier'},{route:'copilot',blocker:'reprobe'}]);
  same(v.pipelines.image_generation.routes,['codex','antigravity','grok']);same(v.pipelines.video_generation.routes,[]);same(v.pipelines.video_generation.blocked,[{route:'grok',blocker:'zdr'}]);
  assert(!JSON.stringify(v).includes('all five'));
});
await test('probe generation needs consent and the exact disclosure, skips blocked cells without a request, and input probes run through the injected exec',async()=>{
  const {c,written}=capabilitiesSlice({matrix:capMatrix});
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'momm-cap-home-'));
  const calls=[];
  const exec=async(command,args,options)=>{calls.push(args);if(args[0]==='--version')return {code:0,stdout:'9.9.9',stderr:''};const blob=[...args,options.input].filter(v=>typeof v==='string').join('\n');const png=/This is a capability probe/.test(blob)?blob.match(/View the image file at ([^\r\n]+?probe\.png) with your file or image tool/)?.[1]:null;if(png)return {code:0,stdout:JSON.stringify({text:colourOf(png)}),stderr:''};if(/capability probe/.test(blob))return {code:0,stdout:JSON.stringify({text:'a page'}),stderr:''};const dir=path.join(home,'.grok','sessions','s','images');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'1.jpg'),(await import('./media-fixtures.mjs')).JPEG);return {code:0,stdout:JSON.stringify({text:'written'}),stderr:''};};
  const deps={home,installedVersions:{grok:'9.9.9'},exec};
  try{
    const snap=await c.snapshot(deps);const disclosure=snap.value.generation.grok.disclosure;
    const noConsent=await c.handle({op:'probe',cli:'grok',generate:true},deps);assert.equal(noConsent.status,409);assert.equal(noConsent.value.disclosure,disclosure);assert.match(noConsent.value.error,/consent/i);
    assert.equal((await c.handle({op:'probe',cli:'grok',generate:true,consent:true,disclosure:'other text'},deps)).status,409,'a stale disclosure is refused');
    assert.equal((await c.handle({op:'probe',cli:'grok',generate:true,consent:'yes',disclosure},deps)).status,409,'consent must be the literal true');
    assert.equal((await c.handle({op:'probe',cli:'claude',generate:true,consent:true,disclosure:''},deps)).status,409,'no generative cell: nothing to consent to');
    assert.equal((await c.handle({op:'probe',cli:'grok'},deps)).status,400);assert.equal((await c.handle({op:'probe',cli:'zork',inputs:true},deps)).status,400);assert.equal((await c.handle({op:'zap'},deps)).status,400);
    assert.equal(calls.length,0,'no request leaves the machine on a refusal');
    const job=await c.handle({op:'probe',cli:'grok',generate:true,consent:true,disclosure},deps);
    assert.equal(job.status,202);assert.equal((await c.handle({op:'probe',cli:'grok',inputs:true},deps)).status,409,'one probe per route at a time');
    await settle(job.value);
    assert.equal(job.value.status,'success',JSON.stringify(job.value.result));
    same(job.value.disclosed.filter(t=>!/skipped/.test(t)),[disclosure],'the exact disclosure is what was shown before sending');assert(job.value.disclosed.some(t=>/skipped, blocker zdr/.test(t)));
    const video=job.value.result.cells.find(x=>x.modality==='video_gen');assert.equal(video.status,'skipped');assert.equal(video.blocker,'zdr');assert.equal(video.clearing_action,'clear zdr on grok');
    const sent=calls.filter(a=>a[0]!=='--version');assert.equal(sent.length,1,'exactly one generation request');assert(sent[0].join(' ').includes('image_gen tool'));assert(!sent.some(a=>a.join(' ').includes('image_to_video')));
    assert.equal(job.value.result.cells.find(x=>x.modality==='image').status,'skipped','inputs were not requested by the generation button');
    assert.equal(written.length,1);assert.equal(written[0].entry.route,'grok');assert.equal(written[0].entry.modality,'image_gen');assert.equal(written[0].entry.level,'verified');
    calls.length=0;
    const inputs=await c.handle({op:'probe',cli:'grok',inputs:true},deps);assert.equal(inputs.status,202);await settle(inputs.value);
    const image=inputs.value.result.cells.find(x=>x.modality==='image');assert.equal(image.status,'verified',image.reason);assert.equal(calls.filter(a=>a[0]!=='--version').length,1,'image only: grok pdf is absent in this fixture');
    assert.equal(inputs.value.result.cells.find(x=>x.modality==='image_gen').status,'skipped');assert.match(inputs.value.result.cells.find(x=>x.modality==='image_gen').reason,/consent_required/);
    const planned=await c.handle({op:'plan',need:{input:['text'],output:['image']}},deps);assert.equal(planned.status,200);assert.equal(planned.value.plan.possible,true);same(planned.value.plan.need,{input:['text'],output:['image']});
    assert.equal((await c.handle({op:'plan'},deps)).status,400);assert.equal((await c.handle({op:'plan',need:[]},deps)).status,400);
    const gone={module:null,plan:null,error:'gone'};assert.equal((await c.snapshot({registry:gone})).status,503);assert.equal((await c.handle({op:'plan',need:{}},{registry:gone})).status,503);
  } finally {fs.rmSync(home,{recursive:true,force:true});}
});
// The page: chips at the four levels with the invocation in the title, blocker badges
// (reprobe included) carrying the clearing action, per-route probe buttons, the generation
// confirm showing the disclosure, and a planner that renders the chain and its blockers.
const capSnapshot={...capMatrix,levels:['verified','documented','model-only','no'],input_modalities:['image','pdf','audio','video','speech'],output_modalities:['image_gen','video_gen','speech','code_exec','web'],
  blockers:[{route:'gemini',direction:'input',modality:'image',blocker:'auth_tier',reason:'IneligibleTierError',clearing_action:'Use a Standard or Enterprise Code Assist licence'},{route:'copilot',direction:'input',modality:'image',blocker:'reprobe',reason:'expired',clearing_action:'Probe before routing: run node momm/scripts/probes.mjs copilot --modalities'},{route:'grok',direction:'output',modality:'video_gen',blocker:'zdr',clearing_action:'Inside grok run /privacy'},{route:'antigravity',direction:'output',modality:'code_exec',blocker:'allowlist',clearing_action:'Add command(<target>)'}],
  generation:{codex:{open:1,disclosure:'MOMM generative probe, codex / image_gen: one request ... quota is spent ...',cells:[{cell:'image_gen',blocked:false,blocker:null}]},grok:{open:1,disclosure:'MOMM generative probe, grok / image_gen: ... quota is spent ...',cells:[{cell:'image_gen',blocked:false},{cell:'video_gen',blocked:true,blocker:'zdr',clearing_action:'Inside grok run /privacy'}]},claude:{open:0,disclosure:null,cells:[]},gemini:{open:0,disclosure:null,cells:[]},antigravity:{open:1,disclosure:'x',cells:[{cell:'image_gen',blocked:false}]},copilot:{open:0,disclosure:null,cells:[]}},
  pipelines:{image_critique:{routes:['codex','claude','antigravity'],blocked:[{route:'gemini',blocker:'auth_tier'},{route:'copilot',blocker:'reprobe'}]},pdf_critique:{routes:['claude','antigravity'],blocked:[]},audio_critique:{routes:[],blocked:[]},video_critique:{routes:[],blocked:[]},image_generation:{routes:['codex','antigravity','grok'],blocked:[]},video_generation:{routes:[],blocked:[{route:'grok',blocker:'zdr'}]}},
  probes:{running:[],last:{codex:{at:'2026-09-13T10:00:00.000Z',verdict:'pass',summary:{verified:1,failed:0,blocked:0,skipped:4}}}},level_actions:{'model-only':'No headless path','no':'No path found'}};
const capProviders={codex:{label:'Codex'},claude:{label:'Claude Code'},gemini:{label:'Gemini'},antigravity:{label:'Antigravity'},copilot:{label:'GitHub Copilot'},grok:{label:'Grok'}};
await test('the Modalities panel renders level chips, blocker badges with clearing actions, probe buttons and derived pipelines',()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);c.setCapabilities(capSnapshot);
  assert.equal(typeof c.core.renderCapabilities,'function');c.core.renderCapabilities();
  const html=c.node('#capabilities-grid').innerHTML;
  assert.match(html,/<table class="momm-table cli-table cap-table"/);
  for(const level of ['verified','documented','model-only','no'])assert.match(html,new RegExp(`class="chip cap-chip cap-${level}`),`a ${level} chip renders`);
  assert.match(html,/cap-chip cap-verified[^"]*" title="Invocation: -i \{file\}[^"]*Evidence: help capture references\/cli\/help\/codex-exec\.txt:37/,'the invocation and evidence sit in the chip title');
  assert.match(html,/cap-documented cap-probed" title="[^"]*Set by this machine&#39;s probe/,'an overlay cell is marked as probed here');
  assert.match(html,/<span class="cap-blocker cap-blocker-auth_tier" title="IneligibleTierError\nTo clear: Use a Standard or Enterprise Code Assist licence">auth_tier<\/span>/);
  assert.match(html,/cap-blocker cap-blocker-reprobe" title="[^"]*probes\.mjs copilot --modalities">reprobe<\/span>/,'a reprobe badge names the clearing action');
  assert.match(html,/cap-blocker-zdr[^>]*>zdr</);assert.match(html,/cap-blocker-allowlist[^>]*>allowlist</);
  assert.equal((html.match(/data-cap-probe="inputs"/g)||[]).length,6);assert.equal((html.match(/data-cap-probe="generation"/g)||[]).length,6);
  assert.match(html,/data-cap-probe="generation" data-route="claude" disabled title="No generative cell/);
  assert.match(html,/data-cap-probe="generation" data-route="grok"  title="Sends 1 generation request after your consent; skips video_gen \(zdr\)"/);
  assert.match(html,/Last probe [^<]*pass \(1 verified, 0 failed, 0 blocked\)/);assert.match(html,/Not probed on this machine yet/);
  assert.match(c.node('#capabilities-summary').textContent,/6 routes · 4 blockers on this machine/);
  const pipelines=c.node('#capabilities-pipelines').textContent;
  assert.match(pipelines,/Image critique: Codex, Claude Code, Antigravity \(Gemini blocked by auth_tier, GitHub Copilot blocked by reprobe\)/);assert.match(pipelines,/Video generation: none \(Grok blocked by zdr\)/);
  assert(!/all five/i.test(pipelines+html),'no hard-coded claim about which routes critique media');
  assert(!html.includes('undefined')&&!html.includes('null'));
});
await test('Probe generation confirms with the exact disclosure and never posts without it; the planner renders chain and blockers',async()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);c.setCapabilities(capSnapshot);
  const posts=[];c.setApi(async(p,o)=>{posts.push({path:p,body:o?.body?JSON.parse(o.body):null});return {id:'job-x',status:'running'};});
  let shown=null;c.window.confirm=text=>{shown=text;return false;};
  assert.equal(await c.core.probeRoute('grok','generation'),null);
  assert.match(shown,/spends the provider's quota/);assert(shown.includes(capSnapshot.generation.grok.disclosure),'the confirm shows the exact disclosure');assert.match(shown,/Skipped \(blocked, never sent\):\nvideo_gen: blocked by zdr — Inside grok run \/privacy/);
  assert.equal(posts.length,0,'declining sends nothing');
  assert.equal(await c.core.probeRoute('claude','generation'),null);assert.equal(posts.length,0,'nothing to generate: no request');
  c.window.confirm=()=>true;
  c.core.probeRoute('grok','generation');await flush();
  assert.equal(posts.length,1);same(posts[0].body,{op:'probe',cli:'grok',generate:true,consent:true,disclosure:capSnapshot.generation.grok.disclosure});
  c.core.probeRoute('codex','inputs');await flush();
  same(posts[1].body,{op:'probe',cli:'codex',inputs:true},'input probes carry no consent field');
  const plan={schema:'momm-plan/1',possible:false,routes_used:['codex'],chain:[{from:['text'],to:['image_gen']},{from:['image'],to:['video_gen']}],steps:[
    {from:['text'],to:['image_gen'],chosen:'codex',candidates:[{route:'codex',routable:true,level:'documented',blocker:null,how:{'output.image_gen':'image_gen tool'}},{route:'claude',routable:false,level:'no',blocker:null}]},
    {from:['image'],to:['video_gen'],chosen:null,candidates:[{route:'grok',routable:false,level:'documented',blocker:'zdr',clearing_action:'Inside grok run /privacy'}]}],
    blocked_by:[{step:1,route:'grok',level:'documented',blocker:'zdr',clearing_action:'Inside grok run /privacy',reason:'blocked by zdr'}]};
  c.core.renderPlan(plan);const html=c.node('#plan-result').innerHTML;
  assert.match(html,/Not possible on this machine right now/);assert.match(html,/Step 1<\/strong> text → image_gen: <span class="chip chip-good">Codex<\/span> <small>documented · image_gen tool<\/small>/);
  assert.match(html,/Step 2<\/strong> image → video_gen: <span class="chip chip-bad">no route<\/span>/);
  assert.match(html,/<span class="cap-blocker cap-blocker-zdr">zdr<\/span> step 2 · Grok: blocked by zdr — <em>Inside grok run \/privacy<\/em>/);
  c.core.renderPlan({...plan,possible:true,blocked_by:[]});assert.match(c.node('#plan-result').innerHTML,/Possible: Codex\. Nothing was executed/);
  c.node('#plan-in').value='text, Image';c.node('#plan-out').value='video';await c.core.runPlan({preventDefault(){}});
  same(posts.at(-1).body,{op:'plan',need:{input:['text','image'],output:['video']}});
});
// Review rev_20260913213315_o8c2, setup-ui.mjs: active-probe-evicted / modality-job-fifo-evicts-running.
// The job map is bounded, but eviction may only drop FINISHED jobs: a running probe is the
// route's mutex and its poll id. When every job is still running the insert is refused.
await test('job eviction never removes a running modality probe, and a map full of running jobs refuses the new one',async()=>{
  const {c}=capabilitiesSlice({matrix:capMatrix,maxJobs:2});
  let release=null;const held=new Promise(r=>{release=r;});let holding=true,heldCalls=0;
  const exec=async(command,args)=>{if(args[0]==='--version')return {code:0,stdout:'9.9.9',stderr:''};if(holding){heldCalls++;await held;}return {code:0,stdout:JSON.stringify({text:'a page'}),stderr:''};};
  const deps={home:os.tmpdir(),installedVersions:{grok:'9.9.9',codex:'9.9.9',antigravity:'9.9.9',claude:'9.9.9'},exec};
  const waitHeld=async n=>{for(let i=0;i<500&&heldCalls<n;i++)await new Promise(r=>setTimeout(r,10));assert.equal(heldCalls,n,'the held probe reached exec');};
  const grok=await c.handle({op:'probe',cli:'grok',inputs:true},deps);assert.equal(grok.status,202);await waitHeld(1);
  holding=false;
  const first=await c.handle({op:'probe',cli:'codex',inputs:true},deps);assert.equal(first.status,202);await settle(first.value);assert.notEqual(first.value.status,'running');
  assert.equal(c.jobs.size,2);
  const second=await c.handle({op:'probe',cli:'codex',inputs:true},deps);assert.equal(second.status,202,'room is made by dropping the finished job');await settle(second.value);
  assert(c.jobs.has(grok.value.id),'the running grok job stays pollable');assert(!c.jobs.has(first.value.id),'the finished codex job is what was evicted');
  assert.equal(grok.value.status,'running');
  assert.equal((await c.handle({op:'probe',cli:'grok',inputs:true},deps)).status,409,'the grok mutex still holds');
  holding=true;
  const anti=await c.handle({op:'probe',cli:'antigravity',inputs:true},deps);assert.equal(anti.status,202);await waitHeld(2);
  assert.equal(c.jobs.size,2);assert(!c.jobs.has(second.value.id));
  const refused=await c.handle({op:'probe',cli:'claude',inputs:true},deps);
  assert.equal(refused.status,429,'every job is running: nothing may be evicted, so the probe is refused');assert.match(refused.value.error,/running/i);
  assert.equal(c.jobs.size,2);assert(c.jobs.has(grok.value.id)&&c.jobs.has(anti.value.id),'both running jobs survive the refused insert');
  release();await settle(grok.value);await settle(anti.value);assert.notEqual(grok.value.status,'running');assert.notEqual(anti.value.status,'running');
});
// inherited-route-accepted: `providers[cli]` is truthy for inherited names; the declared route set is Object.hasOwn.
await test('route validation uses the declared provider set, never inherited object properties',async()=>{
  const {c}=capabilitiesSlice({matrix:capMatrix});
  const deps={home:os.tmpdir(),installedVersions:{},exec:async()=>{throw new Error('no probe may run for an unknown route');}};
  for(const cli of ['constructor','__proto__']){const r=await c.handle({op:'probe',cli,inputs:true},deps);assert.equal(r.status,400,cli);assert.equal(c.jobs.size,0,cli);}
  let started=0;
  const h=handler({provider:'constructor',governor:'codex'},true,{providers:{codex:{},grok:{}},startConnectivityJob:()=>{started++;return {id:'j'};}});
  const r=await h.serve({method:'POST',url:'/api/test',socket:{}},{});assert.equal(r.status,400,'/api/test validates the same way');assert.equal(started,0);
  const ok=await handler({provider:'grok',governor:'codex'},true,{providers:{codex:{},grok:{}},startConnectivityJob:()=>{started++;return {id:'j'};}}).serve({method:'POST',url:'/api/test',socket:{}},{});
  assert.equal(ok.status,202);assert.equal(started,1);
});
await test('Bumbler sample admits only the confirmed saved destination and refuses concurrent requests', async () => {
  const row = {name:'bee', base_url:'http://127.0.0.1:1234/v1', model:'local'};
  const body = {provider:'bee', governor:'codex', base_url:row.base_url, model:row.model};
  let starts = 0;
  const deps = {providers:{}, jobs:new Map(), listBumblers:()=>[row], sampleTargetId:()=>'pinned',
    startConnectivityJob:(name, governor, pin)=>{assert.equal(pin,'pinned'); starts++;return {id:'fixture'};}};
  const post = value => handler(value,true,deps).serve({method:'POST',url:'/api/test',socket:{}},{});
  assert.equal((await post({...body,model:'changed'})).status,409);
  assert.equal((await post(body)).status,202);
  deps.jobs.set('fixture',{provider:'bee',status:'running'});
  assert.equal((await post(body)).status,409);
  assert.equal(starts,1);
});
// app.js: poll-failure-locks-route + unhandled-api-error-in-poll-capability-job. The poll's
// failure must be reported, the route released (only if it still owns the job) and the matrix
// re-read so the buttons follow the server's probes.running, not a stale local map.
const probeApi=(calls,{job='job-1',poll,snapshot})=>async(p,o)=>{calls.push({path:p,method:o?.method||'GET'});if(o?.method==='POST')return {id:job,status:'running'};if(p.startsWith('/api/job/'))return poll();return snapshot();};
await test('a rejected job poll reports the error, releases the route and re-reads the matrix instead of locking the buttons',async()=>{
  const timers=fakeTimers();const c=ui(timers);c.init({platform:'win32',providers:capProviders},null);c.setCapabilities(capSnapshot);
  const toasts=[];c.showToast=m=>toasts.push(String(m));
  const calls=[];c.setApi(probeApi(calls,{poll:()=>{throw new Error('job status unavailable');},snapshot:()=>({...capSnapshot,probes:{running:[],last:{}}})}));
  const outcome=c.core.probeRoute('codex','inputs').then(()=>'settled',e=>`rejected: ${e.message}`);
  await flush();
  assert.match(c.node('#capabilities-grid').innerHTML,/data-cap-probe="inputs" data-route="codex" disabled/,'the route locks while the job runs');
  await timers.tick();await flush();
  assert.equal(await outcome,'settled','the poll failure must not escape probeRoute');
  assert(toasts.some(t=>/job status unavailable/.test(t)),`the error is reported: ${JSON.stringify(toasts)}`);
  const firstPoll=calls.findIndex(x=>x.path.startsWith('/api/job/'));
  assert(calls.some((x,i)=>i>firstPoll&&x.path==='/api/capabilities'&&x.method==='GET'),'the matrix is re-read after the failure');
  assert(!/data-route="codex" disabled/.test(c.node('#capabilities-grid').innerHTML),'buttons recover when the server reports no running probe');
  assert.equal(timers.pending().length,0,'no poll keeps running');
});
// timeout-reenables-inflight-probe: the 15-minute deadline drops the page's own handle on
// the job but the server may still be running it, so the matrix is re-read before any
// Probe button can be enabled; a route the server reports as running stays locked.
await test('a probe past its deadline re-reads the matrix before enabling buttons, so an in-flight server job stays locked',async()=>{
  const timers=fakeTimers();const c=ui(timers);c.init({platform:'win32',providers:capProviders},null);c.setCapabilities(capSnapshot);
  c.showToast=()=>{};
  let now=Date.now();vm.runInContext('Date',c).now=()=>now;
  const calls=[];c.setApi(probeApi(calls,{job:'job-2',poll:()=>({id:'job-2',status:'running'}),snapshot:()=>({...capSnapshot,probes:{running:['codex'],last:{}}})}));
  const outcome=c.core.probeRoute('codex','inputs');await flush();
  await timers.tick();await flush();
  assert.match(c.node('#capabilities-grid').innerHTML,/data-route="codex" disabled/,'still running after the first poll');
  assert.equal(calls.filter(x=>x.path==='/api/capabilities'&&x.method==='GET').length,0);
  now+=16*60_000;
  await timers.tick();await flush();await outcome;
  assert.equal(calls.filter(x=>x.path==='/api/capabilities'&&x.method==='GET').length,1,'the matrix is re-read at the deadline');
  assert.match(c.node('#capabilities-grid').innerHTML,/data-cap-probe="inputs" data-route="codex" disabled/,'the server still reports the probe running: the route stays locked');
  assert.equal(timers.pending().length,0,'polling stops at the deadline');
});
// gen-cells-unguarded: a generation entry with open+disclosure but no cells list must not reject the click.
await test('Probe generation tolerates a generation entry without cells: the confirm still appears and nothing rejects',async()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);
  c.setCapabilities({...capSnapshot,generation:{...capSnapshot.generation,claude:{open:1,disclosure:'MOMM generative probe, claude / image_gen'}}});
  let shown=null;c.window.confirm=t=>{shown=t;return false;};
  c.setApi(async()=>{throw new Error('declined: nothing may be posted');});
  await assert.doesNotReject(()=>c.core.probeRoute('claude','generation'));
  assert.match(String(shown),/MOMM generative probe, claude \/ image_gen/);
});
// unescaped-html-placeholder-in-plan + plan-command-placeholder-parsed-as-html: `<file>` must reach the reader.
await test('the planner command placeholder <file> is escaped, not swallowed as an element',()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);
  c.core.renderPlan({possible:true,steps:[],routes_used:['codex'],blocked_by:[]});
  const html=c.node('#plan-result').innerHTML;
  assert(html.includes('--plan &lt;file&gt; --consent'),`placeholder is escaped: ${html}`);assert(!html.includes('<file>'),'a raw <file> is parsed as a tag');
});
// plan-candidate-how-string-splitting: `how` may be a string (one cell) or an object (per cell).
await test('a string invocation in a plan candidate renders whole, not split per character',()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);
  c.core.renderPlan({possible:true,routes_used:['codex'],blocked_by:[],steps:[{from:['text'],to:['image_gen'],chosen:'codex',candidates:[{route:'codex',routable:true,level:'documented',blocker:null,how:'image_gen tool'}]}]});
  const html=c.node('#plan-result').innerHTML;
  assert.match(html,/documented · image_gen tool</);assert(!html.includes('i; m; a'),'Object.values on a string splits it');
});
// Suggestions applied from the same review (setup-ui.mjs): a cold installed-version scan is
// shared by concurrent requests; a finished probe refreshes that route's cached version so its
// overlay entry cannot read as `reprobe` against a stale number; a matrix without routes is served.
await test('concurrent snapshots share one installed-version scan, and a probe refreshes the cached version for its route',async()=>{
  let versionCalls=0,reported='9.9.9';
  const {c}=capabilitiesSlice({matrix:capMatrix,cliVersion:async()=>{versionCalls++;await new Promise(r=>setTimeout(r,5));return reported;}});
  const home=os.tmpdir();
  const [a,b]=await Promise.all([c.snapshot({home}),c.snapshot({home})]);
  assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(versionCalls,6,'six routes, one scan for both requests');
  assert.equal(a.value.installed.codex,'9.9.9');
  await c.snapshot({home});assert.equal(versionCalls,6,'the cache serves the third read');
  const exec=async(command,args)=>args[0]==='--version'?{code:0,stdout:'10.0.0',stderr:''}:{code:0,stdout:'a page',stderr:''};
  const job=await c.handle({op:'probe',cli:'codex',inputs:true},{home,exec});assert.equal(job.status,202);await settle(job.value);
  assert.equal(job.value.result.cli_version,'10.0.0');
  const after=await c.snapshot({home});assert.equal(after.value.installed.codex,'10.0.0','the probe version replaces the cached one');assert.equal(after.value.installed.grok,'9.9.9');assert.equal(versionCalls,6,'no rescan was needed');
});
await test('a matrix without routes is served as an empty panel, not a crash',async()=>{
  const {c}=capabilitiesSlice({matrix:{schema:'momm-capabilities-effective/1',overlay:{}}});
  const snap=await c.snapshot({home:os.tmpdir(),installedVersions:{}});
  assert.equal(snap.status,200);same(snap.value.blockers,[]);same(snap.value.generation,{});same(snap.value.pipelines.image_critique,{routes:[],blocked:[]});
});
// Suggestion applied (app.js): the route is owned synchronously on click, so a double click
// sends one POST; a failed POST hands the buttons back.
await test('a second click before the probe POST answers sends nothing, and a failed POST re-enables the buttons',async()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);c.setCapabilities(capSnapshot);
  const toasts=[];c.showToast=m=>toasts.push(String(m));
  const d=deferredApi();c.setApi(d.stub);
  const first=c.core.probeRoute('codex','inputs');const second=c.core.probeRoute('codex','inputs');
  assert.match(c.node('#capabilities-grid').innerHTML,/data-cap-probe="inputs" data-route="codex" disabled/,'the route locks before the POST answers');
  await flush();assert.equal(d.find('/api/capabilities','POST').length,1,'one POST for two clicks');assert.equal(await second,null);
  d.calls[0].reject(new Error('A modality probe for Codex is already running.'));
  assert.equal(await first,null);
  assert(toasts.some(t=>/already running/.test(t)));
  assert(!/data-route="codex" disabled/.test(c.node('#capabilities-grid').innerHTML),'a failed POST releases the route');
});
// load-error-leaves-pipelines: a failed refresh must not leave the previous capability sentence under an empty grid.
await test('a failed matrix refresh clears the pipelines sentence along with the grid',async()=>{
  const c=ui();c.init({platform:'win32',providers:capProviders},null);c.setCapabilities(capSnapshot);c.core.renderCapabilities();
  assert.match(c.node('#capabilities-pipelines').textContent,/Potential pipelines \(adapter capability, not a readiness check\)/);
  c.setApi(async()=>{throw new Error('registry unavailable');});
  assert.equal(typeof c.core.loadCapabilities,'function');await c.core.loadCapabilities();
  assert.match(c.node('#capabilities-summary').textContent,/registry unavailable/);assert.equal(c.node('#capabilities-grid').innerHTML,'');assert.equal(c.node('#capabilities-pipelines').textContent,'');
});
// --- 1.17.1 R10: stale Setup Center notice ----------------------------------------------------
// The server is long-running: an update replaces the files under it and the process keeps the code
// and the version it started with. The watch below is the production one, sliced from setup-ui.mjs
// and bound to a fixture dispatcher whose declared version the test changes under it.
// Closing the browser window does not stop the server, so the sentence names the control that does.
const STALE_SENTENCE=/Setup Center is running 1\.17\.1; 1\.17\.2 is now installed\. Choose Close Setup Center, then start it again\./;
await test('a server started on one version reports the version now installed, prints one console line, and never runs the dispatcher',()=>{
  const marker=path.join(staleRoot,'executed.txt'),file=staleDispatcher('detect','1.17.1',`import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "x");\n`);
  const w=versionWatch(file);
  same(w.check(),{running_version:'1.17.1',installed_version:'1.17.1',stale:false});assert.equal(w.lines.length,0,'no line while the versions agree');
  staleDispatcher('detect','1.17.2');
  same(w.check(),{running_version:'1.17.1',installed_version:'1.17.2',stale:true},'the answer carries two versions and one flag, nothing else');
  assert.equal(w.lines.length,1);assert.match(w.lines[0],/Setup Center is running 1\.17\.1; 1\.17\.2 is now installed\./);
  assert.match(w.lines[0],/^[^\n]+\n$/,'exactly one line');assert.match(w.lines[0],/start it again/,'the line names the next action');
  assert.equal(w.check().stale,true);assert.equal(w.check().stale,true);assert.equal(w.lines.length,1,'the console line is printed when the difference is first seen, not on every refresh');
  staleDispatcher('detect','1.17.1');
  assert.equal(w.check().stale,false,'a rollback to the running version withdraws the notice');
  assert.equal(fs.existsSync(marker),false,'the installed dispatcher is read, never imported or executed');
});
await test('an installed version that cannot be read is unknown, never a difference',()=>{
  const file=staleDispatcher('unknown','1.17.1'),w=versionWatch(file);
  fs.rmSync(file);same(w.check(),{running_version:'1.17.1',installed_version:null,stale:false},'a dispatcher missing mid-update raises nothing');
  fs.mkdirSync(file);assert.equal(w.check().stale,false,'a directory at the dispatcher path');fs.rmdirSync(file);
  for(const text of ['const MOMM_VERSION = "not a version";\n','const MOMM_VERSION = "1.17.2'+String.fromCharCode(27)+'[31m";\n','// const MOMM_VERSION = "9.9.9";\nconst NOTE = `const MOMM_VERSION = "8.8.8";`;\nconst MOMM_VERSION = "1.17.1";\n']){
    fs.writeFileSync(file,text);assert.equal(w.check().stale,false,JSON.stringify(text));
  }
  assert.equal(w.read(file),'1.17.1','a commented or quoted decoy is not the declaration');
  assert.equal(w.lines.length,0);
  // A server that could not read its own version at start has nothing to compare with.
  const late=path.join(staleRoot,'late','scripts','multi-review.mjs'),blind=versionWatch(late);
  staleDispatcher('late','1.17.2');
  same(blind.check(),{running_version:null,installed_version:'1.17.2',stale:false});assert.equal(blind.lines.length,0);
});
await test('the version is read with the installations inventory\'s own pattern, and the notice code can only read',()=>{
  const inventory=fs.readFileSync(new URL('./installations.mjs',import.meta.url),'utf8');
  const line=(text,name)=>new RegExp(`^const ${name} = .*$`,'m').exec(text)?.[0];
  for(const name of ['SEMVER','VERSION_LINE']){assert(line(inventory,name),`installations.mjs declares ${name}`);assert.equal(line(staleSlice(),name),line(inventory,name),`${name} must not drift from installations.mjs`);}
  // Security posture: a notice only. No child process, no import of the new code, no restart, no terminal.
  // (`VERSION_LINE.exec` is the pattern match, hence the lookbehind.)
  assert.doesNotMatch(staleSlice(),/spawn|import\s*\(|(?<!\.)\bexec|process\.exit|launchTerminal|runNode|runCommand|openBrowser|writeFileSync|\.listen\(/);
});
await test('status and maintenance answers carry the version check; it needs the session token and adds no route',async()=>{
  const file=staleDispatcher('routes','1.17.1'),w=versionWatch(file),report={cli_updates:[]};
  const extra={setupCenterVersion:w.check,maintenanceReport:async()=>report};
  const get=(h,url)=>h.serve({method:'GET',url,socket:{}},{}),post=(h,url)=>h.serve({method:'POST',url,socket:{}},{});
  const current=await get(handler({},true,extra),'/api/status?governor=codex');
  assert.equal(current.status,200);same(current.value.setup_center,{running_version:'1.17.1',installed_version:'1.17.1',stale:false});
  staleDispatcher('routes','1.17.2');
  const stale=await get(handler({},true,extra),'/api/status?governor=codex');
  same(stale.value.setup_center,{running_version:'1.17.1',installed_version:'1.17.2',stale:true});same(stale.value.routes,[],'the readiness report is still served: a notice refuses nothing');
  const maintained=await post(handler({governor:'codex'},true,extra),'/api/maintenance');
  assert.equal(maintained.status,200);same(maintained.value.setup_center,{running_version:'1.17.1',installed_version:'1.17.2',stale:true});same(maintained.value.cli_updates,[]);
  assert.equal('setup_center' in report,false,'the ten-minute maintenance cache must never hold a version check');
  assert.equal(w.lines.length,1,'one console line across both routes');
  for(const denied of [await get(handler({},false,extra),'/api/status?governor=codex'),await post(handler({governor:'codex'},false,extra),'/api/maintenance')]){
    assert.equal(denied.status,403);assert.doesNotMatch(JSON.stringify(denied),/setup_center|1\.17\./,'no version is disclosed without the session token');
  }
  for(const url of ['/api/restart','/api/setup-center','/api/version'])for(const call of [get,post])assert.equal((await call(handler({},true,extra),url)).status,404,`${url} must not exist`);
});
await test('the page shows the restart notice from a status or maintenance answer, escaped, and withdraws it when the versions agree',async()=>{
  const c=ui();c.init({platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);
  assert.equal(typeof c.core.renderStaleNotice,'function','the page must render the notice');
  const region=c.node('#stale-notice');let writes=0,html='';
  Object.defineProperty(region,'innerHTML',{get:()=>html,set(value){writes++;html=String(value);}});
  const status=setup_center=>({routes:[{agent:'codex',role:'reviewer',installed:true,ready:true}],...(setup_center===undefined?{}:{setup_center})});
  const answer=async value=>{c.setApi(async()=>value);await c.core.refresh();};
  await answer(status({running_version:'1.17.1',installed_version:'1.17.1',stale:false}));assert.equal(html,'','no notice while the versions agree');
  await answer(status({running_version:'1.17.1',installed_version:'1.17.2',stale:true}));
  assert.match(html,STALE_SENTENCE);assert.equal(writes,1);
  await answer(status({running_version:'1.17.1',installed_version:'1.17.2',stale:true}));
  assert.equal(writes,1,'an unchanged notice is not written again, so a screen reader does not repeat it on every refresh');
  await answer(status(undefined));assert.match(html,STALE_SENTENCE,'an answer without the field changes nothing');
  await answer(status({running_version:'1.17.1',installed_version:'1.17.1',stale:false}));assert.equal(html,'','versions agree again: the notice is withdrawn');
  // Only two plain version numbers and the literal flag make a notice; nothing else reaches the markup.
  const hostile='"><img src=x onerror=alert(1)>';
  for(const bad of [{running_version:hostile,installed_version:'1.17.2',stale:true},{running_version:'1.17.1',installed_version:hostile,stale:true},{running_version:'1.17.1',installed_version:'1.17.2',stale:'true'},{running_version:'1.17.1',installed_version:null,stale:true},{running_version:'1.17.2',installed_version:'1.17.2',stale:true},'stale',null]){
    await answer(status(bad));assert.equal(html,'',JSON.stringify(bad));
  }
  // The maintenance refresh ("Check everything", and the refresh that follows an applied update) shows it too.
  const good={cli_updates:[],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:new Date().toISOString()};
  c.setApi(async(url)=>url==='/api/maintenance'?{...good,setup_center:{running_version:'1.17.1',installed_version:'1.17.2',stale:true}}:{});
  await c.core.loadMaintenance(true);await flush();
  assert.match(html,STALE_SENTENCE);assert.doesNotMatch(html,/<(?!\/?p\b)/,'the notice is text in a paragraph: no control, no link, no script');
});
// A refresh that fails after the installed scripts changed is when the notice matters most: the error
// answers of the two refresh routes carry the version check, and the page shows the banner from them.
await test('a failed status or maintenance refresh still carries the version check; other errors and other routes do not',async()=>{
  const file=staleDispatcher('errors','1.17.1'),w=versionWatch(file);staleDispatcher('errors','1.17.2');
  const broken=async()=>{throw new Error('Readiness check failed');};
  const extra={setupCenterVersion:w.check,readiness:broken,maintenanceReport:broken,saveGuidance:()=>{throw new Error('guidance failed');}};
  const expected={running_version:'1.17.1',installed_version:'1.17.2',stale:true};
  const status=await handler({},true,extra).serve({method:'GET',url:'/api/status?governor=codex',socket:{}},{});
  assert.equal(status.status,500);assert.equal(status.value.error,'Readiness check failed');same(status.value.setup_center,expected);
  const maintained=await handler({governor:'codex'},true,extra).serve({method:'POST',url:'/api/maintenance',socket:{}},{});
  assert.equal(maintained.status,500);assert.equal(maintained.value.error,'Readiness check failed');same(maintained.value.setup_center,expected);
  assert.equal(w.lines.length,1,'the console line is still printed once');
  const guidance=await handler({},true,extra).serve({method:'POST',url:'/api/guidance',socket:{}},{});
  assert.equal(guidance.status,500);assert.equal('setup_center' in guidance.value,false,'only the two refresh routes carry the check');
  const refused=await handler({},true,extra).serve({method:'GET',url:'/api/status?governor=nobody',socket:{}},{});
  assert.equal(refused.status,400);assert.equal('setup_center' in refused.value,false,'a refused request is not a failed refresh');
  for(const [method,url] of [['GET','/api/status?governor=codex'],['POST','/api/maintenance']]){
    const denied=await handler({governor:'codex'},false,extra).serve({method,url,socket:{}},{});
    assert.equal(denied.status,403);assert.doesNotMatch(JSON.stringify(denied),/setup_center|1\.17\./,'no version is disclosed without the session token');
  }
});
await test('the page shows the banner from a failed refresh when the server says it is stale, and still reports the failure',async()=>{
  const check={running_version:'1.17.1',installed_version:'1.17.2',stale:true};let body={error:'Readiness check failed',setup_center:check};
  const c=ui({fetch:async()=>({ok:false,status:500,json:async()=>body})});
  c.init({token:'t',platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);
  const region=c.node('#stale-notice');
  await c.core.refresh();
  assert.match(region.innerHTML,STALE_SENTENCE,'a failed status refresh shows the banner');
  assert.match(c.node('#summary').textContent,/could not check/);assert(c.toasts.some(t=>/Readiness check failed/.test(t)),'the failure itself is still shown');
  body={error:'Readiness check failed',setup_center:{...check,installed_version:'1.17.1',stale:false}};
  await c.core.refresh();assert.equal(region.innerHTML,'','an error answer that says the versions agree shows no banner');
  body={error:'Readiness check failed'};await c.core.refresh();assert.equal(region.innerHTML,'','an error without the field changes nothing');
  body={error:'Readiness check failed',setup_center:check};
  await c.core.loadMaintenance(true);await flush();
  assert.match(region.innerHTML,STALE_SENTENCE,'a failed maintenance refresh shows the banner');
  assert.match(c.node('#maintenance-summary').textContent,/could not finish/);
});
// R10: a refresh that fails with no answer about the server verified nothing. A notice the last
// successful check produced stays, and says it was not checked again; no notice is invented.
await test('a refresh that fails without the version check keeps a verified notice and marks it as not checked again',async()=>{
  const check={running_version:'1.17.1',installed_version:'1.17.2',stale:true},UNCHECKED=/The last refresh failed, so this was not checked again/;
  const good={routes:[{agent:'codex',role:'reviewer',installed:true,ready:true}]};
  let answer=()=>({ok:true,status:200,json:async()=>({...good,setup_center:check})});
  const c=ui({fetch:async()=>answer()});
  c.init({token:'t',platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);
  const region=c.node('#stale-notice');
  const failed=()=>({ok:false,status:500,json:async()=>({error:'Readiness check failed'})});
  answer=failed;await c.core.refresh();
  assert.equal(region.innerHTML,'','no notice was verified, so a failure invents none');
  answer=()=>({ok:true,status:200,json:async()=>({...good,setup_center:check})});await c.core.refresh();
  assert.match(region.innerHTML,STALE_SENTENCE);assert.doesNotMatch(region.innerHTML,UNCHECKED,'a verified notice carries no mark');
  answer=failed;await c.core.refresh();
  assert.match(region.innerHTML,STALE_SENTENCE,'the verified notice stays');assert.match(region.innerHTML,UNCHECKED,'and says the refresh failed');
  assert.match(c.node('#summary').textContent,/could not check/,'the failure itself is still shown');
  assert.doesNotMatch(region.innerHTML,/<(?!\/?p\b)/,'still text in one paragraph: no control, no link, no script');
  const marked=region.innerHTML;let writes=0,html=marked;
  Object.defineProperty(region,'innerHTML',{get:()=>html,set(value){writes++;html=String(value);}});
  await c.core.refresh();assert.equal(writes,0,'a second failure does not write the same notice again');
  answer=()=>{throw new Error('Failed to fetch');};await c.core.refresh();
  assert.equal(html,marked,'a server that does not answer at all is the same case');
  answer=failed;await c.core.loadMaintenance(true);await flush();assert.equal(html,marked,'a failed maintenance refresh keeps it marked');
  answer=()=>({ok:false,status:500,json:async()=>({error:'Readiness check failed',setup_center:check})});await c.core.refresh();
  assert.match(html,STALE_SENTENCE);assert.doesNotMatch(html,UNCHECKED,'an error answer that carries the check verified the notice again');
  answer=failed;await c.core.refresh();assert.match(html,UNCHECKED);
  answer=()=>({ok:true,status:200,json:async()=>({...good,setup_center:{...check,installed_version:'1.17.1',stale:false}})});await c.core.refresh();
  assert.equal(html,'','a successful check that finds the versions agree withdraws the notice and the mark');
  answer=failed;await c.core.refresh();assert.equal(html,'','and a later failure does not bring it back');
});
// Closing review of 1.17.1 (stale-unchecked-survives-newer-check). The mark says "The last refresh
// failed": it stayed after a refresh that succeeded without the version check, and a request that was
// asked for before the last verified answer and failed after it stamped it on that verified notice.
await test('the failed-refresh mark goes when a refresh succeeds without the version check; the verified sentence stays',async()=>{
  const check={running_version:'1.17.1',installed_version:'1.17.2',stale:true},UNCHECKED=/The last refresh failed, so this was not checked again/;
  const good={routes:[{agent:'codex',role:'reviewer',installed:true,ready:true}]};
  let answer=()=>({ok:true,status:200,json:async()=>({...good,setup_center:check})});
  const c=ui({fetch:async()=>answer()});
  c.init({token:'t',platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);
  const region=c.node('#stale-notice');
  await c.core.refresh();
  answer=()=>({ok:false,status:500,json:async()=>({error:'Readiness check failed'})});await c.core.refresh();
  assert.match(region.innerHTML,STALE_SENTENCE);assert.match(region.innerHTML,UNCHECKED,'control: the failure marks the verified notice');
  answer=()=>({ok:true,status:200,json:async()=>good});await c.core.refresh();
  assert.match(region.innerHTML,STALE_SENTENCE,'nothing was verified, so the last verified sentence stays');
  assert.doesNotMatch(region.innerHTML,UNCHECKED,'the last refresh did not fail, so the notice must not say that it did');
  assert.doesNotMatch(c.node('#summary').textContent,/could not check/,'the refresh itself succeeded');
});
await test('a refresh that was asked for before the last verified answer and fails after it does not mark the notice',async()=>{
  const check={running_version:'1.17.1',installed_version:'1.17.2',stale:true},UNCHECKED=/The last refresh failed, so this was not checked again/;
  const status={routes:[{agent:'codex',role:'reviewer',installed:true,ready:true}],setup_center:check};
  const maintained={cli_updates:[],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:new Date().toISOString(),setup_center:check};
  const start=()=>{const c=ui(),wire=deferredApi();c.init({token:'t',platform:'win32',providers:{codex:{label:'Codex',docs:'x'}}},null);c.setApi(wire.stub);return {c,wire,region:c.node('#stale-notice')};};
  // "Check everything" is still running when "Check again" is asked for and answered.
  const one=start(),slow=one.c.core.loadMaintenance(true),quick=one.c.core.refresh();
  one.wire.find('/api/status')[0].resolve(status);await quick;await flush();
  assert.match(one.region.innerHTML,STALE_SENTENCE);assert.doesNotMatch(one.region.innerHTML,UNCHECKED);
  one.wire.find('/api/maintenance')[0].reject(new Error('Failed to fetch'));await slow;await flush();
  assert.match(one.region.innerHTML,STALE_SENTENCE,'the verified notice is never lost on a failure');
  assert.doesNotMatch(one.region.innerHTML,UNCHECKED,'the failed request is older than the check that verified the notice');
  assert.match(one.c.node('#maintenance-summary').textContent,/could not finish/,'the failure itself is still shown');
  // The other way round: a status refresh is in flight when the maintenance check is asked for and verifies the notice.
  const two=start(),first=two.c.core.refresh(),second=two.c.core.loadMaintenance(true);
  two.wire.find('/api/maintenance')[0].resolve(maintained);await second;await flush();
  assert.match(two.region.innerHTML,STALE_SENTENCE);
  two.wire.find('/api/status')[0].reject(new Error('Failed to fetch'));await first;await flush();
  assert.doesNotMatch(two.region.innerHTML,UNCHECKED,'an older status refresh that fails late does not mark it either');
  // Control: a refresh asked for after the verified answer, and failing, still marks the notice.
  two.c.setApi(async()=>{throw new Error('Failed to fetch');});await two.c.core.refresh();
  assert.match(two.region.innerHTML,STALE_SENTENCE);assert.match(two.region.innerHTML,UNCHECKED);
  // And an older success without the check does not take away the mark a newer failure left.
  const three=start();three.c.setApi(async()=>status);await three.c.core.refresh();
  three.c.setApi(three.wire.stub);
  const older=three.c.core.loadMaintenance(true),newer=three.c.core.refresh();
  three.wire.find('/api/status')[0].reject(new Error('Failed to fetch'));await newer;await flush();
  assert.match(three.region.innerHTML,UNCHECKED,'control: the newer failure marks the notice');
  const {setup_center:_none,...withoutCheck}=maintained;
  three.wire.find('/api/maintenance')[0].resolve(withoutCheck);await older;await flush();
  assert.match(three.region.innerHTML,UNCHECKED,'the newest refresh is the one that failed');
});
await test('the banner names the control that stops the server, by its label on the page',()=>{
  const page=fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8');
  const label=/<button id="close-server"[^>]*>([^<]+)<\/button>/.exec(page)?.[1];
  assert.equal(label,'Close Setup Center');
  assert(client.includes(`is now installed. Choose ${label}, then start it again.`),'the sentence uses the button label exactly');
  assert.doesNotMatch(client,/Close this window/,'closing the browser window does not stop the server');
});
await test('the notice region is a polite live region that is always in the page, above the content',()=>{
  const page=fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8');
  const region=/<div id="stale-notice"([^>]*)><\/div>/.exec(page);
  assert(region,'index.html carries an empty #stale-notice region');
  assert.match(region[1],/\brole="status"/);assert.match(region[1],/\baria-live="polite"/);assert.match(region[1],/\baria-atomic="true"/);
  assert.doesNotMatch(region[1],/\bhidden\b|aria-hidden/,'a hidden region is not announced when its text arrives');
  assert(page.indexOf('id="stale-notice"')>page.indexOf('</header>')&&page.indexOf('id="stale-notice"')<page.indexOf('<main'),'the notice sits between the topbar and the page content');
});
await test('the notice is readable text on its surface in every palette, and is never hidden or dimmed',()=>{
  const notice=block('.stale-notice {'),fg=colourVar(notice,'color'),bg=colourVar(notice,'background');
  for(const name of palettes){const palette=block(name,theme),ratio=contrast(token(palette,fg),token(palette,bg));assert(ratio>=4.5,`${fg} on ${bg} in ${name} is ${ratio.toFixed(2)}:1`);}
  assert.doesNotMatch(notice,/opacity|display:\s*none|visibility/);
  const size=/font-size:\s*(\d+)px/.exec(notice);assert(size&&Number(size[1])>=14,'body-size text, not a footnote');
  assert.doesNotMatch(block('.stale-notice-region {'),/display:\s*none|visibility|opacity/,'the live region itself stays rendered while empty');
  assert(!/--[\w-]+\s*:/.test(notice),'the notice declares no colour of its own: tokens only');
});
// --- 1.17.1 R1 in the Setup Center: a remembered CLI/model mismatch has its own card state -----
// Preflight reports such a route as not ready, with `compatibility` and `update_hint`. The card says
// the CLI needs updating for the configured model, offers the existing update action when this
// installation has an allowlisted command (else shows the hint as text), and never says "sign in".
const compatRoute=(extra={})=>({agent:'codex',role:'reviewer',installed:true,ready:false,auth:'ok',version:'0.157.1',note:'codex: CLI 0.157.1 and the configured model gpt-test-9 did not work together on this machine.',
  update_hint:'npm install -g @openai/codex@latest',compatibility:{cli_version:'0.157.1',model:'gpt-test-9',at:'2026-10-03T14:02:11.000Z',notice:'n'},...extra});
const compatSession={token:'t',platform:'win32',providers:{codex:{label:'Codex',docs:'https://example.invalid'}}};
const allowlisted="npm install -g --prefix 'p' @openai/codex@latest";
const compatMaintenance=(cli={},models='update_required')=>({cli_updates:[{agent:'codex',current:'0.157.1',latest:'0.158.0',source:'npm registry',status:'update_available',installed:true,update_command:allowlisted,installation:{kind:'npm'},...cli}],models:[{agent:'codex',status:models,models:[]}],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:new Date().toISOString()});
const SIGN_IN=/sign[\s-]?in/i;
await test('a route with a compatibility record says the CLI needs updating for the configured model and shows the update command',()=>{
  const c=ui();c.init(compatSession,null);const route=compatRoute();
  assert.equal(c.core.routeState(route),'update','its own state, not the inconclusive-check stopgap');
  const card=c.core.providerCard(route);
  assert.match(card,/class="chip status chip-warn">CLI update needed</);
  assert.match(card,/The installed CLI \(0\.157\.1\) needs an update to work with the configured model gpt-test-9\./);
  assert.match(card,/<code>npm install -g @openai\/codex@latest<\/code>/,'without an allowlisted action the update_hint is shown as text');
  assert.match(card,/then choose Check again/);
  // The control it names is the status banner's own button, which asks for readiness again (no model call).
  assert.match(fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8'),/<button id="refresh"[^>]*>Check again<\/button>/,'the card names that button by its label on the page');
  assert(client.includes('refreshButton.addEventListener("click", refresh);'),'Check again runs the readiness check');
  assert.doesNotMatch(card,/data-action=/,'the hint is text: no action is offered that the server did not allowlist');
  assert.doesNotMatch(card,/Check inconclusive|Verify connection|data-test=/,'a verification would spend allowance on a route known not to work');
  assert.doesNotMatch(card,SIGN_IN);
  const bare=c.core.providerCard(compatRoute({compatibility:{cli_version:'0.157.1',model:null,at:'2026-10-03T14:02:11.000Z',notice:'n'},update_hint:null}));
  assert.match(bare,/The installed CLI \(0\.157\.1\) needs an update to work with its configured model\./);
  assert.match(bare,/official update command/);assert.doesNotMatch(bare,/<code>|data-action=/);assert.doesNotMatch(bare,SIGN_IN);
});
await test('with an allowlisted update command the card offers the existing update action, and only that',async()=>{
  const c=ui({window:{confirm:()=>true}});c.init(compatSession,compatMaintenance());const route=compatRoute();
  const card=c.core.providerCard(route);
  assert.match(card,/<button class="button primary" data-action="update" data-provider="codex">Update CLI…<\/button>/);
  assert.equal((card.match(/data-action="update"/g)||[]).length,1,'one update control, not two');
  assert.deepEqual([...card.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),['update'],'no new action type');
  assert.doesNotMatch(card,/<code>/,'the confirmation shows the exact allowlisted command; the hint is not a second command');
  assert.match(card,/<strong>Needs CLI update<\/strong>/);assert.doesNotMatch(card,SIGN_IN);
  // The button is the existing action: the page echoes the Setup Center's own command, never the hint.
  const d=deferredApi();c.setApi(d.stub);c.core.launchAction('codex','update');await flush();
  same(d.find('/api/action','POST').map(call=>call.body),[{provider:'codex',action:'update',expected_command:allowlisted}]);
  // A package-manager-owned installation has no allowlisted command: text only, and nothing is posted.
  const owned=ui({window:{confirm:()=>true}});owned.init(compatSession,compatMaintenance({update_command:null,installation:{kind:'homebrew'}}));
  const text=owned.core.providerCard(route);assert.doesNotMatch(text,/data-action=/);assert.match(text,/<code>npm install -g @openai\/codex@latest<\/code>/);
  const none=deferredApi();owned.setApi(none.stub);await owned.core.launchAction('codex','update');assert.equal(none.calls.length,0,'the hint can never be launched from the page');
});
await test('a card with a compatibility record never says sign in, whatever else is cached about the route',()=>{
  const c=ui();c.init(compatSession,compatMaintenance({},'login_required'));
  const variants=[compatRoute(),compatRoute({auth:'absent',login_hint:'codex login'}),compatRoute({note:null})];
  for(const route of variants){const card=c.core.providerCard(route);assert.equal(c.core.routeState(route),'update');assert.doesNotMatch(card,SIGN_IN,JSON.stringify(route));assert.doesNotMatch(card,/data-action="login"/);}
  c.fail('codex',{route_status:'authentication_required',detail:'Sign in using this provider’s browser login, then verify again.'});
  const failed=c.core.providerCard(compatRoute());
  assert.equal(c.core.routeState(compatRoute()),'update','a remembered mismatch explains the failed check');assert.doesNotMatch(failed,SIGN_IN);assert.doesNotMatch(failed,/data-action="login"/);
  // Values from the record are text.
  const hostile='"><img src=x onerror=alert(1)>';
  const escaped=ui();escaped.init(compatSession,null);
  for(const route of [compatRoute({update_hint:hostile}),compatRoute({compatibility:{cli_version:hostile,model:hostile,at:'x',notice:'n'}})]){const card=escaped.core.providerCard(route);assert.doesNotMatch(card,/<img/);assert.match(card,/&lt;img/);}
  for(const hint of ['line one\nline two',{command:'x'},'x'.repeat(400)])assert.doesNotMatch(escaped.core.providerCard(compatRoute({update_hint:hint})),/<code>/,'only a short single-line string is shown as a command');
  // Control: a signed-out route without a record still reads Sign in.
  const signedOut={agent:'codex',role:'reviewer',installed:true,ready:false,auth:'absent',version:'0.157.1'};
  assert.equal(escaped.core.routeState(signedOut),'login');assert.match(escaped.core.providerCard(signedOut),/data-action="login"[^>]*>Sign in with Codex</i);
});
await test('an installed reviewer without local sign-in evidence can verify its connection directly',()=>{
  const c=ui();c.init(compatSession,null);
  const html=c.core.providerCard({agent:'codex',installed:true,ready:false,auth:'absent',version:'1.2.3'});
  assert.match(html,/Sign-in unconfirmed/);
  assert.match(html,/Verify connection/);
  assert.match(html,/Access unverified/);
});
await test('the status summary and Quick Setup count an outdated CLI as an update, not an account to connect',async()=>{
  const c=ui();c.init(compatSession,null);c.setReport({routes:[compatRoute()]});c.core.render();
  assert.match(c.node('#summary').textContent,/1 CLI to update for its configured model/);
  assert.doesNotMatch(c.node('#summary').textContent,/account|inconclusive/);assert.doesNotMatch(c.node('#quick-setup-note').textContent,SIGN_IN);
  c.setApi(async url=>url.startsWith('/api/status')?{routes:[compatRoute()]}:compatMaintenance());
  await c.core.runQuickSetup();await flush();
  assert(c.toasts.length>0,'Quick Setup says what is left');for(const toast of c.toasts)assert.doesNotMatch(toast,SIGN_IN,toast);
  assert(c.toasts.some(toast=>/provider cards/.test(toast)));
});
// --- 1.17.1 gate review rev_20261004085003_77d89c336993 (Setup Center packet) -------------------
// quick-setup-verifies-incompatible-cli: the card already says the CLI and its configured model do
// not work together, so Quick Setup must not spend allowance verifying it. Preflight reports such a
// route as not ready; the page decides by the state it shows and does not depend on that flag.
await test('Quick Setup never verifies a CLI the card says needs an update, whatever the readiness flag says',async()=>{
  const session={token:'t',platform:'win32',providers:{codex:{label:'Codex',docs:'x'},grok:{label:'Grok',docs:'x'}}};
  const detected={agent:'grok',role:'reviewer',installed:true,ready:true,version:'1.0.41'};
  const run=async routes=>{
    const c=ui();c.init(session,null);const verified=[];
    c.setApi(async(url,options={})=>{
      if(url.startsWith('/api/status'))return {routes};
      if(url==='/api/test'){verified.push(JSON.parse(options.body).provider);throw new Error('synthetic: the verification is not started');}
      throw new Error('offline');
    });
    await c.core.runQuickSetup();await flush();return {c,verified};
  };
  const withSession=compatRoute({ready:true});
  const mixed=await run([withSession,detected]);
  assert.equal(mixed.c.core.routeState(withSession),'update');
  same(mixed.verified,['grok'],'the detected session is verified (control); the outdated CLI is not');
  const only=await run([withSession]);
  same(only.verified,[],'no verification is asked for a CLI known not to work with its configured model');
  assert(only.c.toasts.some(toast=>/provider cards/.test(toast)),'Quick Setup says what is left');
  for(const toast of only.c.toasts){assert.doesNotMatch(toast,/already verified/,toast);assert.doesNotMatch(toast,SIGN_IN,toast);}
  // As preflight reports it (not ready): the same answer.
  same((await run([compatRoute(),detected])).verified,['grok']);
  // Control: without a record the same two routes are both verified. An empty pool cannot imply success.
  same((await run([{...withSession,compatibility:undefined,update_hint:undefined},detected])).verified,['codex','grok']);
  const none=await run([]);same(none.verified,[]);assert(none.c.toasts.some(toast=>/No additional reviewer sessions are ready/.test(toast)),'an empty pool does not report verification');
});
await test('the update state follows the compatibility record for every readiness and installation combination',()=>{
  const c=ui();c.init(compatSession,null);
  for(const [extra,expected] of [[{ready:false},'update'],[{ready:true},'update'],[{ready:true,auth:'present'},'update'],[{installed:null,version:null,version_status:'timeout'},'update'],
    [{installed:false},'install'],[{compatibility:null},'login'],[{compatibility:null,ready:true},'detected']])
    assert.equal(c.core.routeState(compatRoute(extra)),expected,JSON.stringify(extra));
  // A route that reads ready beside a record still gets the update card: no verification control, no sign-in.
  const card=c.core.providerCard(compatRoute({ready:true}));
  assert.match(card,/class="chip status chip-warn">CLI update needed</);assert.doesNotMatch(card,/data-test=|data-action="login"/);assert.doesNotMatch(card,SIGN_IN);
  c.setReport({routes:[compatRoute({ready:true})]});c.core.render();
  assert.match(c.node('#summary').textContent,/1 CLI to update for its configured model/);assert.doesNotMatch(c.node('#summary').textContent,/detected session/);
  assert.equal(c.node('#quick-setup').textContent,'Verify detected sessions','an outdated CLI is not counted as a session to verify');
  assert.equal(c.node('#quick-setup').disabled,true);
});
// missing-test-update-required-branch: modelStatus is the production function, sliced from
// setup-ui.mjs and called directly. A route that is not ready is never asked for its models.
await test('modelStatus answers update_required for a remembered mismatch and login_required for a signed-out route, without running a CLI',async()=>{
  const a=source.indexOf('function extractModelNames('),b=source.indexOf('\nasync function bootstrapStatus(',a);
  assert(a>=0&&b>a&&source.indexOf('async function modelStatus(')>a&&source.indexOf('async function modelStatus(')<b,'modelStatus sits between extractModelNames and bootstrapStatus');
  const commands=[];
  const c=vm.createContext({providers:Object.fromEntries(['codex','claude','gemini','antigravity','copilot','grok'].map(n=>[n,{}])),safeDetail:s=>String(s||''),
    runCommand:async(command,args)=>{commands.push([command,...args]);return {code:0,stdout:'grok-test-1\n',stderr:''};}});
  vm.runInContext(source.slice(a,b)+';this.models=modelStatus;',c);
  const rows=Object.fromEntries((await c.models([
    compatRoute(),
    {agent:'claude',installed:true,ready:false,auth:'absent'},
    {agent:'gemini',installed:false,ready:false,compatibility:{cli_version:'1.0.0',model:null}},
    {agent:'copilot',installed:true,ready:true},
    {agent:'grok',installed:true,ready:true},
  ])).map(row=>[row.agent,row]));
  assert.equal(rows.codex.status,'update_required','a remembered CLI/model mismatch is an update, never a sign-in');
  assert.equal(rows.claude.status,'login_required','a signed-out route without a record still reads sign-in');
  assert.equal(rows.gemini.status,'missing','a CLI that is not installed is missing, whatever else the route carries');
  assert.equal(rows.antigravity.status,'missing','a route the readiness answer did not mention');
  assert.equal(rows.copilot.status,'interactive_selector');assert.equal(rows.grok.status,'available','control: a ready route with a model list command');
  same(commands,[['grok','models']],'no CLI is run for a route that is not ready');
  for(const agent of ['codex','claude','gemini','antigravity'])same(rows[agent].models,[],agent);
  // The page reads that status as an update on the card's Models fact.
  const page=ui();page.init(compatSession,compatMaintenance({},rows.codex.status));
  assert.match(page.core.providerCard(compatRoute()),/<strong>Needs CLI update<\/strong>/);
});
// Suggestion 58b9d959 (modified): the console line is a courtesy. A console that cannot be written
// to must not fail the answer that carries the notice, on a good refresh or on a failed one.
await test('a console that cannot be written to never fails a refresh: the notice still reaches the page',async()=>{
  const expected={running_version:'1.17.1',installed_version:'1.17.2',stale:true};
  const closed=name=>{const w=versionWatch(staleDispatcher(name,'1.17.1'),'synthetic: console closed');staleDispatcher(name,'1.17.2');return w;};
  const direct=closed('console-direct');
  let first;assert.doesNotThrow(()=>{first=direct.check();});same(first,expected);
  same(direct.check(),expected);assert.equal(direct.lines.length,1,'the line is tried once per installed version, not on every refresh');
  const good=closed('console-good');
  const answered=await handler({},true,{setupCenterVersion:good.check}).serve({method:'GET',url:'/api/status?governor=codex',socket:{}},{});
  assert.equal(answered.status,200,'a healthy status answer is not turned into an error by the console: '+JSON.stringify(answered.value));
  same(answered.value.setup_center,expected);same(answered.value.routes,[]);
  const broken=async()=>{throw new Error('Readiness check failed');};
  for(const [method,url] of [['GET','/api/status?governor=codex'],['POST','/api/maintenance']]){
    const w=closed('console-failed-'+method.toLowerCase());
    const failed=await handler({governor:'codex'},true,{setupCenterVersion:w.check,readiness:broken,maintenanceReport:broken}).serve({method,url,socket:{}},{});
    assert.equal(failed.status,500,url);assert.equal(failed.value.error,'Readiness check failed','the failure reported is the refresh, not the console');
    same(failed.value.setup_center,expected);assert.equal(w.lines.length,1);
  }
});
// --- Found on the released 1.17.1: the self-test followed the caller's MOMM_EVIDENCE_HOME -------
// `setup-ui.mjs --self-test` is also how an installation is checked. Its fixtures keep their evidence
// in their own temporary projects, but the product read the caller's variable, looked under that home,
// found no reports there and the regression stopped (usage_zero_of_n_for_reports_without_usage,
// dashboard_regression_threw). The real command is run here, as a child, the way a user runs it.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
await test('the self-test passes whatever MOMM_EVIDENCE_HOME the caller has set, and writes nothing there',()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'momm-selftest-home-'));
  try{
    // A usable home, and a setting the product refuses for a real project (a relative path).
    for(const [label,value] of [['a usable evidence home',home],['a refused setting','relative-evidence-home']]){
      const r=spawnSync(process.execPath,[fileURLToPath(new URL('./setup-ui.mjs',import.meta.url)),'--self-test'],{encoding:'utf8',timeout:120000,windowsHide:true,env:{...process.env,MOMM_EVIDENCE_HOME:value}});
      let report=null;try{report=JSON.parse(r.stdout);}catch{/* reported below */}
      assert(report,`${label}: the self-test printed no report (exit ${r.status}): ${String(r.stderr).slice(0,300)}`);
      assert.deepEqual(report.failing,[],label);assert.equal(report.passed,true,label);assert.equal(r.status,0,label);
      assert.equal(report.tests.evidence_home_followed_by_ledger_view_status_pointer_usage_and_watcher,true,`${label}: the evidence-home check still ran, with a home of its own`);
    }
    assert.deepEqual(fs.readdirSync(home),[],'nothing was written into the caller\'s evidence home');
  }finally{fs.rmSync(home,{recursive:true,force:true});}
});
// Issue #57: exercise the production handlers and client, not a second model of the UI.
const journeySession={platform:'win32',providers:{antigravity:{label:'Antigravity',docs:'https://example.invalid',login:{win32:'agy'}},copilot:{label:'Copilot',docs:'https://example.invalid',login:{win32:'copilot login'}}}};
const journeyRoute={agent:'antigravity',installed:true,ready:true,version:'1.3.1',note:'weak evidence: shared local account evidence'};
await test('a missing CLI gets a repair button and a detected version still needs a sample review',async()=>{
  const c=ui();c.init(journeySession,null);
  const missing={agent:'antigravity',installed:false,ready:false};
  c.setReport({routes:[missing]});c.core.render();
  assert.match(c.core.providerCard(missing),/Install CLI/);
  vm.runInContext("actionReceipts.set('antigravity',{provider:'antigravity',action:'install',status:'launch_requested',completion:'unobserved'})",c);
  c.setApi(async()=>({routes:[journeyRoute]}));await c.core.refresh();
  assert.doesNotMatch(c.core.providerCard(journeyRoute),/data-action="install"/);
  assert.match(c.core.providerCard(journeyRoute),/CLI version detected after installation/);
  assert.match(c.core.providerCard(journeyRoute),/Verify connection/);
  assert.equal(c.node('#setup-percent').textContent,'0%');
  c.pass('antigravity');c.core.render();assert.equal(c.node('#setup-percent').textContent,'100%');
});
await test('shared local evidence is not presented as a verified account',()=>{
  const c=ui();c.init(journeySession,null);
  const card=c.core.providerCard(journeyRoute);
  assert.match(card,/shared|weak/i);assert.match(card,/not.*verified/i);
  assert.equal(c.core.routeState(journeyRoute),'detected');
  c.fail('antigravity',{route_status:'authentication_required'});
  assert.match(c.core.providerCard(journeyRoute),/<strong>Not verified<\/strong>/);
});
await test('version timeout names a safe version check and a zero-model discovery retry',()=>{
  const c=ui();c.init(journeySession,null);
  const card=c.core.providerCard({agent:'copilot',installed:null,ready:false,version_status:'timeout',note:'Version check inconclusive'});
  assert.match(card,/copilot --version/);assert.match(card,/fresh terminal/i);assert.match(card,/data-discovery="copilot"/);
  assert.match(card,/not.*login|not.*sign.in/i);
});
await test('sign-in launch has persistent, truthful feedback and blocks duplicate pending clicks',async()=>{
  const calls=deferredApi(),c=ui();c.init(journeySession,null);c.setApi(calls.stub);
  const first=c.core.launchAction('antigravity','login');
  assert.match(c.core.providerCard(journeyRoute),/Launching/i);
  await c.core.launchAction('antigravity','login');assert.equal(calls.calls.length,1);
  calls.calls[0].resolve({launched:true,note:'Finish in the terminal.'});await first;
  c.core.render();const card=c.core.providerCard(journeyRoute);
  assert.match(card,/Waiting for Antigravity to recognize your sign-in/i);assert.match(card,/Verify after login/);
  assert.match(card,/data-copy-login="antigravity"/);
});
await test('Antigravity waits for the CLI session and requires a separate live review',async()=>{
  const timers=fakeTimers(),c=ui({...timers});
  const signedOut={...journeyRoute,ready:false,auth:'absent'},signedIn={...journeyRoute,auth:'ok'};
  c.init(journeySession,null);c.setReport({routes:[signedOut]});
  const paths=[];
  let auth='absent';
  c.setApi(async path=>{
    paths.push(path);
    if(path==='/api/action')return {launched:true};
    if(path==='/api/antigravity-signin')return {auth};
    if(path.startsWith('/api/status?'))return {routes:[signedIn]};
    throw Error('Unexpected request');
  });
  await c.core.launchAction('antigravity','login');
  const pendingCard=c.core.providerCard(signedOut);
  assert.doesNotMatch(pendingCard,/data-test="antigravity"/);
  assert.match(pendingCard,/select 1\. Google OAuth and press Enter/i);
  assert.match(pendingCard,/Copy to Clipboard/i);
  assert.match(pendingCard,/terminal closed before you pasted the code/);
  assert.match(pendingCard,/sharing interaction data separately/);
  await timers.tick();
  assert.deepEqual(paths,['/api/action','/api/antigravity-signin']);
  auth='ok';await timers.tick();
  const card=c.core.providerCard(signedIn);
  assert.match(card,/recognized your sign-in/);
  assert.match(card,/data-test="antigravity"/);
  assert.doesNotMatch(card,/Live verified/);
  const count=paths.length;await timers.tick();assert.equal(paths.length,count);
});
await test('Windows Antigravity sign-in launches one named console with the resolved executable',async()=>{
  const start=source.indexOf('function launchTerminal('),end=source.indexOf('function openBrowser(',start);
  assert.ok(start>=0 && end>start);
  const calls=[],exe="C:/Program Files/Antigravity/agy.exe";
  const context=vm.createContext({process:{platform:'win32',env:{}},Buffer,
    providers:{antigravity:{label:'Antigravity'}},windowsTool:name=>name,
    windowsLauncher:()=>({command:exe,args:[]}),
    runCommand:async(command,args)=>{calls.push({command,args});return {code:0};}});
  vm.runInContext(source.slice(start,end),context);
  assert.equal(await context.launchTerminal('agy','antigravity','login'),true);
  assert.equal(calls.length,1);
  const script=calls[0].args.at(-1);
  assert.match(script,/conhost\.exe/);assert.doesNotMatch(script,/-NoExit/);
  const payload=Buffer.from(script.match(/-EncodedCommand ([A-Za-z0-9+/=]+)/)[1],'base64').toString('utf16le');
  assert.ok(payload.includes("WindowTitle = 'MOMM - Antigravity'"));
  assert.ok(payload.endsWith("& '"+exe+"'"));
});
await test('Antigravity sign-in status returns only a classified result and requires the private session',async()=>{
  const req={method:'GET',url:'/api/antigravity-signin',socket:{}};
  assert.equal((await handler({},false).serve(req,{})).status,403);
  for(const status of ['ok','absent','unknown']){
    const h=handler({},true,{runNode:async(script,args)=>{
      assert.deepEqual(Array.from(args),['--preflight','--governor','other','--reviewers','antigravity']);
      return {code:0,stdout:JSON.stringify({routes:[{agent:'antigravity',auth:status,detail:'PRIVATE_MARKER'}]})};
    }});
    const res=await h.serve(req,{});assert.equal(res.status,200);assert.equal(JSON.stringify(res.value),JSON.stringify({auth:status}));
  }
});
await test('failed and uncertain launches do not echo sensitive diagnostics',async()=>{
  // The second action follows an uncertain result; the owner explicitly confirms that retry.
  const c=ui({window:{confirm:()=>true}});c.init(journeySession,null);
  c.setApi(async()=>{throw new Error('https://example.invalid/oauth?code=PRIVATE_OAUTH_MARKER '+'C:/'+'Users/'+'PRIVATE_ACCOUNT_MARKER');});
  await c.core.launchAction('antigravity','login');
  const card=c.core.providerCard(journeyRoute);
  assert.match(card,/unconfirmed|not.*confirmed/i);assert.doesNotMatch(card,/PRIVATE_|oauth\?/);
  c.setApi(async()=>({launched:false}));await c.core.launchAction('antigravity','login');
  assert.match(c.core.providerCard(journeyRoute),/not.*launch|launch.*failed/i);
});
await test('login clears old verification and action receipt export contains fixed fields only',async()=>{
  let copied='';const c=ui({navigator:{clipboard:{writeText:async t=>{copied=t;}}}});c.init(journeySession,null);c.pass('antigravity');
  c.setApi(async()=>({launched:true,note:'PRIVATE_OAUTH_MARKER'}));await c.core.launchAction('antigravity','login');
  assert.equal(c.core.routeState(journeyRoute),'detected');
  const click=c.node('#provider-grid').listeners.click;
  await click({target:{closest:selector=>selector==='[data-copy-receipt]'?{dataset:{copyReceipt:'antigravity'}}:null}});
  const receipt=JSON.parse(copied);assert.equal(receipt.provider,'antigravity');assert.equal(receipt.action,'login');
  assert.equal(receipt.completion,'unobserved');assert.doesNotMatch(copied,/PRIVATE_|command|detail|account|path|token/i);
  await click({target:{closest:selector=>selector==='[data-copy-login]'?{dataset:{copyLogin:'antigravity'}}:null}});
  assert.equal(copied,'agy');
  c.init({...journeySession,native_antigravity:true},null);
  await click({target:{closest:selector=>selector==='[data-copy-login]'?{dataset:{copyLogin:'antigravity'}}:null}});
  assert.equal(copied,'& "$env:LOCALAPPDATA/agy/bin/agy.exe"');
});
await test('action endpoint separates launch acceptance from unobserved completion',async()=>{
  const h=handler({provider:'copilot',action:'login'});
  const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});
  assert.equal(r.status,202);assert.equal(r.value.receipt.status,'launch_requested');assert.equal(r.value.receipt.completion,'unobserved');
  assert.equal(r.value.receipt.provider,'copilot');assert.equal(r.value.receipt.action,'login');
});
await test('a refused launch retains authentication failure and an existing successful check; uncertainty never restores success',async()=>{
  for(const status of ['absent','success'])for(const outcome of ['failed','blocked','lost']){
    const c=ui();c.init(journeySession,null);if(status==='success')c.pass('antigravity');else c.fail('antigravity',{route_status:'authentication_required'});
    c.setApi(async()=>{if(outcome==='failed')return {launched:false};const e=new Error('synthetic');if(outcome==='blocked')e.status=409;throw e;});
    await c.core.launchAction('antigravity','login');
    if(status==='absent')assert.match(c.core.providerCard(journeyRoute),/data-action="login"/,outcome);
    else assert.equal(c.core.routeState(journeyRoute),outcome==='lost'?'detected':'ready',outcome);
  }
});
await test('running and successful verification have truthful account facts and no stale login instruction',async()=>{
  const c=ui();c.init(journeySession,null);c.setApi(async()=>({launched:true}));await c.core.launchAction('antigravity','login');c.pass('antigravity');
  const ready=c.core.providerCard(journeyRoute);assert.match(ready,/Live verified/);assert.match(ready,/Last terminal action/);
  assert.doesNotMatch(ready,/Finish the provider login yourself|Copy login command/);
  c.setApi(()=>new Promise(()=>{}));c.core.runTest('antigravity');const pending=c.core.providerCard(journeyRoute);
  assert.match(pending,/<strong>Live check running<\/strong>/);assert.doesNotMatch(pending,/<strong>Not connected<\/strong>|Finish the provider login yourself/);
});
await test('fixed refusal reasons are actionable without exporting them or private diagnostics',async()=>{
  const c=ui({window:{confirm:()=>true},navigator:{clipboard:{writeText:async()=>{}}}});c.init(journeySession,null);
  c.setApi(async()=>{const e=new Error('PRIVATE_MARKER');e.status=409;e.action_receipt={provider:'skills',action:'update',status:'blocked',reason:'dirty_checkout'};throw e;});
  await c.core.launchAction('skills','update');assert.match(c.toasts.at(-1),/local skill changes/);assert.doesNotMatch(c.toasts.at(-1),/PRIVATE_MARKER/);
  const h=handler({provider:'skills',action:'update'},true,{runCommand:async()=>({code:0,stdout:' M synthetic-file'})},{status:'ready_to_verify',installation:{route:'updater_preview'}});
  const result=await h.serve({method:'POST',url:'/api/action',socket:{}},{});assert.equal(result.value.receipt.reason,'dirty_checkout');assert.equal(h.launches(),0);
  const invalid=ui();invalid.init(journeySession,null);invalid.setApi(()=>{throw Error('must not call API');});await invalid.core.launchAction('unlisted','login');
  assert.match(invalid.toasts.at(-1),/Unsupported/);
});
await test('a hung launch observes a bounded deadline, releases the pending state and claims no terminal outcome',async()=>{
  const timers=fakeTimers(),c=ui({...timers,AbortController});c.init(journeySession,null);c.setApi(()=>new Promise(()=>{}));
  const pending=c.core.launchAction('antigravity','login');const deadline=timers.pending().find(t=>t.ms===15_000);
  assert(deadline);deadline.fn();await pending;assert.match(c.core.providerCard(journeyRoute),/Launch could not be confirmed/);
  assert.doesNotMatch(c.core.providerCard(journeyRoute),/Finish the provider login yourself/);
});
await test('a render failure after accepted launch is not relabelled as an unknown launch',async()=>{
  const c=ui();c.init(journeySession,null);c.setApi(async()=>({launched:true}));
  vm.runInContext("this.renderActuallyThrew=false;render=()=>{if(!this.renderActuallyThrew && providerCard(journeyRoute).includes('Launch request accepted')){this.renderActuallyThrew=true;throw Error('synthetic render failure');}};",Object.assign(c,{journeyRoute}));
  await c.core.launchAction('antigravity','login');assert.equal(c.renderActuallyThrew,true);assert.match(c.core.providerCard(journeyRoute),/Launch request accepted/);
});
await test('copy messages identify the operation, and non-timeout discovery keeps diagnostics private',async()=>{
  let copied='';const c=ui({navigator:{clipboard:{writeText:async t=>{copied=t;}}}});c.init(journeySession,null);
  const click=c.node('#provider-grid').listeners.click;
  await click({target:{closest:s=>s==='[data-copy-login]'?{dataset:{copyLogin:'antigravity'}}:null}});
  assert.equal(copied,'agy');assert.match(c.toasts.at(-1),/Login command copied/);
  c.setApi(async()=>({launched:false}));await c.core.launchAction('antigravity','login');assert.doesNotMatch(c.core.providerCard(journeyRoute),/Finish the provider login yourself/);
  const text=c.core.routeCopy({agent:'copilot',installed:null,version_status:'error',note:'PRIVATE_MARKER'},'unknown');assert.match(text,/failed|unreadable/);assert.doesNotMatch(text,/PRIVATE_MARKER/);
});
await test('an unconfirmed launch needs explicit retry confirmation and a decline dispatches nothing',async()=>{
  const timers=fakeTimers();let calls=0,confirmed=0;
  const c=ui({...timers,AbortController,window:{confirm:()=>{confirmed++;return false;}}});c.init(journeySession,null);
  c.setApi(()=>{calls++;return new Promise(()=>{});});const pending=c.core.launchAction('antigravity','login');
  timers.pending().find(t=>t.ms===15_000).fn();await pending;
  await c.core.launchAction('antigravity','login');assert.equal(calls,1);assert.equal(confirmed,1);
  assert.match(c.core.providerCard(journeyRoute),/Launch could not be confirmed/);
});
await test('production HTTP 500 launch refusal traverses the real client API and preserves previous verification',async()=>{
  const h=handler({provider:'antigravity',action:'login'},true,{launchTerminal:()=>false});
  const result=await h.serve({method:'POST',url:'/api/action',socket:{}},{});
  assert.equal(result.status,500);assert.equal(result.value.receipt.status,'launch_failed');
  const c=ui({fetch:async()=>({ok:false,status:result.status,json:async()=>result.value})});
  c.init({...journeySession,token:crypto.randomBytes(24).toString('hex')},null);c.pass('antigravity');
  await c.core.launchAction('antigravity','login');assert.equal(c.core.routeState(journeyRoute),'ready');
  assert.match(c.core.providerCard(journeyRoute),/Terminal was not launched/);
});
await test('all five fixed refusal reasons agree between production handler and client without leaking diagnostics',async()=>{
  const ready={status:'ready_to_verify',installation:{route:'updater_preview'}};
  const cases=[
    ['command_mismatch',{provider:'skills',action:'update',expected_command:'not-confirmed'},{},ready,/confirm the exact command/],
    ['update_prerequisites',{provider:'skills',action:'update'},{},{status:'prerequisites_missing',installation:{route:'legacy_bootstrap'}},/Check update prerequisites/],
    ['no_git_checkout',{provider:'skills',action:'update'},{fs:{existsSync:()=>false}},ready,/not a Git checkout/],
    ['git_check_failed',{provider:'skills',action:'update'},{runCommand:async()=>({code:1,stdout:'PRIVATE_MARKER'})},ready,/Git could not verify/],
    ['dirty_checkout',{provider:'skills',action:'update'},{runCommand:async()=>({code:0,stdout:' M PRIVATE_MARKER'})},ready,/local skill changes/]
  ];
  for(const [reason,body,extra,bootstrap,label] of cases){
    const h=handler(body,true,extra,bootstrap);const r=await h.serve({method:'POST',url:'/api/action',socket:{}},{});
    assert.equal(r.status,409,reason);assert.equal(r.value.receipt.reason,reason);assert.equal(h.launches(),0);
    assert.doesNotMatch(JSON.stringify(r.value),/PRIVATE_MARKER/);
    const c=ui({window:{confirm:()=>true},fetch:async()=>({ok:false,status:r.status,json:async()=>r.value})});
    c.init({...journeySession,token:crypto.randomBytes(24).toString('hex')},null);await c.core.launchAction('skills','update');
    assert.match(c.toasts.at(-1),label,reason);assert.doesNotMatch(c.toasts.at(-1),/PRIVATE_MARKER/);
  }
});
await test('receipt state matrix and four-field whitelist preserve historical facts without stale instructions',()=>{
  const c=ui();c.init(journeySession,null);Object.assign(c,{fixtureRoute:journeyRoute});
  for(const state of ['ready','testing','login','detected','unknown','failed'])for(const status of ['launching','launch_requested','launch_failed','launch_unconfirmed','blocked'])for(const action of ['login','update']){
    vm.runInContext(`actionReceipts.set('antigravity',${JSON.stringify({provider:'antigravity',action,status,completion:'unobserved',reason:'dirty_checkout',extra:'PRIVATE_MARKER'})});`,c);
    const html=vm.runInContext(`receiptHtml('antigravity',${JSON.stringify(state)})`,c);
    assert.doesNotMatch(html,/PRIVATE_MARKER|undefined/);
    if(status!=='launch_requested'||['ready','testing'].includes(state))assert.doesNotMatch(html,/Finish the provider login yourself|Finish in the terminal/);
    const copied=JSON.parse(vm.runInContext("receiptCopy('antigravity')",c));assert.deepEqual(Object.keys(copied).sort(),['action','completion','provider','status']);
  }
});
await test('bare HTTP statuses remain generic; only a fixed private-session code names that cause',async()=>{
  for(const status of [400,403]){
    const c=ui();c.init(journeySession,null);c.setApi(async()=>{const e=new Error('PRIVATE_MARKER');e.status=status;throw e;});
    await c.core.launchAction('antigravity','login');assert.match(c.toasts.at(-1),/^Action blocked/);assert.doesNotMatch(c.toasts.at(-1),/Unsupported|reopen|PRIVATE_MARKER/);
  }
  const c=ui();c.init(journeySession,null);c.setApi(async()=>{const e=new Error('PRIVATE_MARKER');e.status=403;e.action_reason='private_session';throw e;});
  await c.core.launchAction('antigravity','login');assert.match(c.toasts.at(-1),/reopen the private Setup Center launch link/);
});
const dashboardSession={token:'fixture-session',platform:'win32',providers:{codex:{label:'Codex',docs:'x'},copilot:{label:'Copilot',docs:'x'},grok:{label:'Grok',docs:'x'}}};
await test('maintenance receipt-copy click reaches its production listener and never launches',async()=>{
  const begin=client.indexOf('maintenanceGrid.addEventListener("click",'),end=client.indexOf('maintenanceGrid.addEventListener("change",',begin);
  assert(begin>=0&&end>begin,'production maintenance listener exists');let listener;
  const copies=[],actions=[],context=vm.createContext({maintenanceGrid:{addEventListener:(type,fn)=>{assert.equal(type,'click');listener=fn;}},
    copySetupText:(text,kind)=>copies.push([text,kind]),receiptCopy:provider=>JSON.stringify({provider,action:'update',status:'launch_requested',completion:'unobserved'}),
    launchAction:(...args)=>actions.push(args),clockAction(){},timerAction(){},runBatchUpdate(){},runAllUpdates(){}});
  vm.runInContext(client.slice(begin,end),context);
  await listener({target:{closest:selector=>selector==='[data-copy-receipt]'?{dataset:{copyReceipt:'codex'}}:null}});
  assert.equal(copies.length,1,'maintenance receipt click reaches the copy handler exactly once');assert.equal(copies[0][1],'receipt');assert.equal(JSON.parse(copies[0][0]).provider,'codex');assert.equal(actions.length,0,'copy never launches');
  await listener({target:{closest:selector=>selector==='[data-maint-action]'?{dataset:{maintProvider:'copilot',maintAction:'update'}}:null}});
  same(actions,[['copilot','update']],'ordinary action delegation is preserved');assert.equal(copies.length,1);
});
const dashboardMaintenance=()=>({cli_updates:[
  {agent:'codex',current:'1.0.0',latest:'1.1.0',status:'update_available',installed:true,update_command:'synthetic codex'},
  {agent:'copilot',current:'1.0.0',latest:'1.1.0',status:'update_available',installed:true,update_command:'synthetic copilot'},
  {agent:'grok',current:'1.0.0',latest:null,status:'unknown',installed:true,update_command:'synthetic grok'}
],models:[],skills:{versions:[],repository_dirty:false},environment:{},runtime:{node_ready:true,node:'22',git:'2',powershell:'7',platform:'win32'},checked_at:'2026-10-09T00:00:00Z'});
function visibleText(c) {
  return c.toasts.join('\n')+['#provider-grid','#maintenance-grid','#batch-progress','#operation-status','#action-confirm-copy'].map(selector=>{const node=c.node(selector);return String(node.innerHTML||'')+String(node.textContent||'');}).join('\n');
}
await test('readiness percentage counts live-verified reviewers only and exposes its denominator',()=>{
  const c=ui();c.init(dashboardSession,null);c.setReport({routes:[{agent:'codex',role:'governor',installed:true,ready:true},{agent:'copilot',role:'reviewer',installed:true,ready:true},{agent:'grok',role:'reviewer',installed:true,ready:true}]});
  c.core.render();assert.equal(c.node('#setup-percent').textContent,'0%','presence and installation are not completed live verification');
  c.pass('copilot');c.core.render();assert.equal(c.node('#setup-percent').textContent,'50%');assert.match(c.node('#setup-progress-detail').textContent,/1 of 2/);
  assert.equal(c.node('#setup-percent-compact').textContent,'50%');
});
await test('an empty reviewer pool is unavailable rather than 100 percent complete',()=>{
  const c=ui();c.init(dashboardSession,null);c.setReport({routes:[]});c.core.render();assert.equal(c.node('#setup-percent').textContent,'—');assert.equal(c.node('#setup-percent-compact').textContent,'—');assert.match(c.node('#status-title').textContent,/No built-in CLI reviewers/);
});
await test('Update all is prominent and selects only known available updates with verified commands',()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.core.renderMaintenance();assert.match(c.node('#maintenance-grid').innerHTML,/id="update-all"/);
  assert.match(c.node('#update-all-top').textContent,/Update all.*2/);assert.equal(typeof c.core.runAllUpdates,'function');
  const missingCommand=dashboardMaintenance();missingCommand.cli_updates[1].update_command=null;c.init(dashboardSession,missingCommand);c.core.renderMaintenance();assert.match(c.node('#update-all-top').textContent,/Update all.*1/);
});
await test('a batch launch refusal preserves live evidence and never says the updater opened',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.pass('codex');c.core.toggleBatch('codex',true);
  c.setApi(async()=>({launched:false}));const pending=c.core.runBatchUpdate();await flush();
  assert.equal(c.getLive().get('codex')?.status,'success');assert.doesNotMatch(visibleText(c),/Updater opened/);await pending;assert.match(c.node('#maintenance-grid').innerHTML,/Terminal was not launched/);
});
await test('a batch transport error is fixed-field uncertainty and never echoes private diagnostics',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.core.toggleBatch('codex',true);
  c.setApi(async()=>{throw Error('PRIVATE_OAUTH_MARKER');});await c.core.runBatchUpdate();
  assert.doesNotMatch(visibleText(c),/PRIVATE_OAUTH_MARKER/);assert.match(c.node('#maintenance-grid').innerHTML,/unconfirmed|could not be confirmed/i);
});
await test('a live-check guard stops a batch as not launched, never as an uncertain launch',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;
  const requests=[];c.setApi(async(p)=>{requests.push(p);if(p==='/api/test')return new Promise(()=>{});return {launched:false};});
  c.core.runTest('codex');await flush();
  await c.core.runBatchUpdate(['codex','copilot']);
  assert.equal(requests.filter(p=>p==='/api/action').length,0,'neither guarded provider nor the remaining batch may launch');
  assert.match(c.node('#batch-progress').textContent,/Stopped:.*not launched/i);
  assert.doesNotMatch(c.node('#batch-progress').textContent,/launch unconfirmed/i);
  assert(c.toasts.some(t=>/live connection check/.test(t)),'the guard still explains why no launch was sent');
});
await test('a stalled batch launch has a bounded observation deadline and stops the remaining queue',async()=>{
  const timers=fakeTimers(),c=ui(timers);c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.core.toggleBatch('codex',true);c.core.toggleBatch('copilot',true);
  const calls=[];c.setApi(async(p,o)=>{calls.push(p);if(p==='/api/action')return new Promise(()=>{});return {};});const pending=c.core.runBatchUpdate();await flush();
  const deadline=timers.pending().find(t=>t.ms===15000);assert(deadline,'batch must not await its launch response forever');deadline.fn();await flush();await pending;
  assert.equal(calls.filter(p=>p==='/api/action').length,1,'unknown launch must halt this queue');assert.match(c.node('#batch-progress').textContent,/stopped|unconfirmed/i);
});
await test('the walkthrough shortcut expands its instructions in one click',()=>{
  const c=ui();const shortcut=c.node('#walkthrough-open');assert.equal(typeof shortcut.listeners.click,'function');shortcut.listeners.click();assert.equal(c.node('#setup-walkthrough').open,true);
});
await test('in-page Update all confirmation cancels without dispatch, then admits only its listed commands',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());
  const dialog=c.node('#action-confirm');dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
  const calls=[];c.setApi(async(p,o)=>{calls.push(JSON.parse(o.body));return {launched:false};});
  const cancel=c.core.runAllUpdates();await flush();assert.equal(dialog.open,true);assert.match(c.node('#action-confirm-copy').textContent,/synthetic codex/);assert.match(c.node('#action-confirm-copy').textContent,/synthetic copilot/);assert.doesNotMatch(c.node('#action-confirm-copy').textContent,/synthetic grok/);
  assert.equal(calls.length,0);c.node('#action-confirm-cancel').onclick();await cancel;assert.equal(calls.length,0);assert.equal(dialog.open,false);
  const accept=c.core.runAllUpdates();await flush();c.node('#action-confirm-accept').onclick();await accept;
  same(calls,[{provider:'codex',action:'update',expected_command:'synthetic codex'}],'a launch that was not accepted stops the rest of the batch');
});
await test('dialog Escape cancels without dispatch',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());const dialog=c.node('#action-confirm');dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};let calls=0;c.setApi(async()=>{calls++;return {launched:false};});
  const pending=c.core.runAllUpdates();await flush();assert.equal(dialog.open,true);let prevented=false;dialog.oncancel({preventDefault(){prevented=true;}});await pending;assert.equal(prevented,true);assert.equal(dialog.open,false);assert.equal(calls,0);
});
await test('a batch stops after unobserved version evidence',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.waitForVersionChange=async()=>null;let calls=0;c.setApi(async()=>{calls++;return {launched:true};});
  await c.core.runBatchUpdate(['codex','copilot']);assert.equal(calls,1);assert.match(c.node('#batch-progress').textContent,/Stopped.*unconfirmed/);
});
await test('batch activity retains observed versions, the refusal, and skipped providers after refresh',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;
  Object.assign(c.getMaintenance().cli_updates.find(item=>item.agent==='grok'),{latest:'1.1.0',status:'update_available'});
  let actions=0;c.setApi(async()=>({launched:++actions===1}));
  c.waitForVersionChange=async(agent,before,row)=>{
    assert.equal(agent,'codex');assert.match(row.detail,/first version check/);
    assert.match(c.node('#batch-activity').innerHTML,/Queued/);return '1.1.0';
  };
  await c.core.runBatchUpdate(['codex','copilot','grok']);c.core.renderMaintenance();
  const html=c.node('#batch-activity').innerHTML;
  assert.match(html,/1.0.0 → 1.1.0/);assert.match(html,/Copilot.*not launched/i);assert.match(html,/Grok.*Skipped/);
  assert.equal(actions,2);assert.equal(c.getMaintenance().cli_updates[0].current,'1.1.0');
});
await test('a changed batch command is blocked before any terminal request',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>{c.getMaintenance().cli_updates[0].update_command='different synthetic command';return true;};let calls=0;c.setApi(async()=>{calls++;return {launched:false};});
  await c.core.runBatchUpdate(['codex']);assert.equal(calls,0);assert.match(c.toasts.join('\n'),/confirm the exact command again/);
});
await test('a previous batch summary cannot hide a current connection-check operation',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.core.toggleBatch('codex',true);c.setApi(async()=>({launched:false}));await c.core.runBatchUpdate();
  c.setApi(async p=>p.startsWith('/api/status')?new Promise(()=>{}):{});c.core.refresh();assert.match(c.node('#operation-status').textContent,/Checking reviewer discovery/);
});
await test('an individual verification is visible in the operation status while awaiting its result',async()=>{
  const c=ui();c.init(dashboardSession,null);c.setReport({routes:[{agent:'copilot',role:'reviewer',installed:true,ready:true}]});c.setApi(async()=>new Promise(()=>{}));c.core.runTest('copilot');await flush();assert.match(c.node('#operation-status').textContent,/Verifying.*connection/i);
});
await test('a terminal update cannot start while the same provider has a live check in flight',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.setReport({routes:[{agent:'copilot',role:'reviewer',installed:true,ready:true}]});
  const calls=[];c.setApi(async p=>{calls.push(p);return new Promise(()=>{});});c.core.runTest('copilot');await flush();c.core.launchAction('copilot','update');await flush();assert.equal(calls.filter(p=>p==='/api/action').length,0);
});
await test('the toolbar links to getting started and updates without covering the anchor target',()=>{
  const html=fs.readFileSync(new URL('../assets/setup-ui/index.html',import.meta.url),'utf8'),css=fs.readFileSync(new URL('../assets/setup-ui/styles.css',import.meta.url),'utf8');
  assert.match(html,/id="setup-percent-compact"/);assert.match(html,/id="setup-progress-detail"/);assert.match(html,/<dialog[^>]+id="action-confirm"/);
  assert.match(html,/href="#setup-walkthrough"/);assert.match(html,/href="#maintenance-title"/);
  assert.doesNotMatch(css,/\.setup-toolbar\s*\{[^}]*position:\s*(sticky|fixed)/);
});
await test('an accepted unobserved update needs explicit reconfirmation',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;let calls=0;c.setApi(async()=>{calls++;return {launched:true};});await c.core.launchAction('codex','update');
  const prompts=[];c.window.confirm=text=>{prompts.push(text);return false;};await c.core.launchAction('codex','update');assert.equal(calls,1);assert.match(prompts[0],/unconfirmed|unobserved/);
});
await test('unknown update launch invalidates old verification while a refused launch preserves it',async()=>{
  for(const unknown of [true,false]){const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.pass('codex');c.setApi(async()=>{if(unknown)throw Error('synthetic lost reply');return {launched:false};});await c.core.launchAction('codex','update');assert.equal(c.getLive().has('codex'),!unknown);}
});
await test('governor review probes run in the canonical dashboard suite',async()=>{
  const {runReviewProbes}=await import('./setup-review-regressions.test.mjs');const result=await runReviewProbes();assert.equal(result.passed,true,JSON.stringify(result.results.filter(row=>!row.passed)));
});
await test('a refused reply followed by render failure never claims an accepted launch',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.setApi(async()=>({launched:false}));let renders=0;vm.runInContext('this.replaceRender=f=>{render=f;};',c);c.replaceRender(()=>{if(++renders===2)throw Error('synthetic');});const receipt=await c.core.launchAction('codex','update');assert.equal(receipt.status,'launch_failed');assert.doesNotMatch(c.toasts.join('\n'),/Launch request accepted/);assert.match(c.toasts.at(-1),/not launched/);
});
await test('an explicit batch consumes processed selections and keeps unrelated ticks',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.core.toggleBatch('codex',true);c.core.toggleBatch('copilot',true);c.waitForVersionChange=async()=> '2';c.setApi(async()=>({launched:true}));await c.core.runBatchUpdate(['codex']);same(c.core.selectedBatch(),['copilot']);
});
await test('accepted reply with render failure has phase-specific recovery copy',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.setApi(async()=>({launched:true}));let renders=0;vm.runInContext('this.replaceRender=f=>{render=f;};',c);c.replaceRender(()=>{if(++renders===2)throw Error('synthetic');});const receipt=await c.core.launchAction('codex','update');assert.equal(receipt.status,'launch_requested');assert.match(c.toasts.at(-1),/Launch request accepted/);assert.match(c.toasts.at(-1),/reload/i);
});
await test('lost reply and render failure explicitly require page recovery',async()=>{
  const c=ui();c.init(dashboardSession,dashboardMaintenance());c.window.confirm=()=>true;c.setApi(async()=>{throw Error('synthetic lost reply');});let renders=0;vm.runInContext('this.replaceRender=f=>{render=f;};',c);c.replaceRender(()=>{if(++renders===2)throw Error('synthetic');});const receipt=await c.core.launchAction('codex','update');assert.equal(receipt.status,'launch_unconfirmed');assert.match(c.toasts.at(-1),/reload/i);assert.doesNotMatch(c.toasts.join('\n'),/synthetic lost reply/);
});
await test('an older setup server produces one installation status request and a persistent recovery message',async()=>{
  for (const status of [404,405,410]) {
    let requests=0,timers=0;
    const c=ui({AbortSignal,setTimeout(){timers++;},fetch:async()=>{
      requests++;
      return {ok:false,status,json:async()=>{throw Error('plain-text response');}};
    }});
    c.init(dashboardSession,dashboardMaintenance());
    await vm.runInContext('syncStandardInstall()',c);
    await c.node('#install-standard').listeners.click();
    await vm.runInContext('syncStandardInstall()',c);
    assert.equal(requests,1);
    assert.equal(timers,0);
    assert.equal(c.node('#install-standard').disabled,true);
    assert.match(c.node('#standard-install-summary').textContent,/Open the latest Setup Center/);
  }
});
await test('a running setup server keeps serving the frontend from its launch',()=>{
  const start=source.indexOf('function loadSetupAssets()');
  const end=source.indexOf('// --- Setup Center <->',start);
  assert(start>=0 && end>start);
  let contents='first';
  const c=vm.createContext({fs:{readFileSync:()=>Buffer.from(contents)},path,assetDir:'assets',
    STATIC_ASSETS:{'/app.js':['app.js','text/javascript']},securityHeaders:()=>({}),Buffer,Map});
  const first=vm.runInContext(source.slice(start,end)+';loadSetupAssets()',c);
  contents='second';
  let served;
  const response={writeHead(){},end(value){served=value.toString();}};
  first(response,'app.js','text/javascript');
  assert.equal(served,'first');
  vm.runInContext('loadSetupAssets()',c)(response,'app.js','text/javascript');
  assert.equal(served,'second');
});
await test('the setup button offers a freshly checked update batch after installing missing CLIs',async()=>{
  const c=ui({AbortSignal});
  c.init(dashboardSession,dashboardMaintenance());
  c.window.confirm=()=>true;
  const initial={id:0,status:'idle',rows:[],plan:[{agent:'codex',label:'Codex',command:'fixture install'}]};
  const finished={...initial,id:1,status:'complete',rows:[{agent:'codex',status:'already_installed',version:'1.0.0'}]};
  const calls=[];
  c.prepareUpdates=async (force,options)=>{calls.push(['check',force,options.checkOnly]);return true;};
  c.offerUpdates=async agents=>{calls.push(['preview',Array.from(agents)]);return true;};
  c.setApi(async (_url,request)=>request.method==='POST'?{...finished,started:true}:finished);
  vm.runInContext('standardSnapshot='+JSON.stringify(initial)+';loadMaintenance=prepareUpdates;runBatchUpdate=offerUpdates;refresh=async()=>{};',c);
  await c.node('#install-standard').listeners.click();
  await flush();
  same(calls,[['check',true,true],['preview',['codex','copilot']]]);
  assert.match(c.node('#standard-install-summary').textContent,/1 of 1/);
});
await test('a setup confirmation cannot start an install if update preparation started while it was open',async()=>{
  const c=ui();
  c.init(dashboardSession,dashboardMaintenance());
  vm.runInContext("standardSnapshot={id:1,status:'complete',rows:[],plan:[{agent:'codex',label:'Codex',command:'fixture'}]};",c);
  c.window.confirm=()=>{vm.runInContext('standardUpdateChecking=true',c);return true;};
  const requests=[];
  c.setApi(async (path,request)=>{requests.push([path,request.method]);return {id:1,status:'complete',rows:[]};});
  await c.node('#install-standard').listeners.click();
  same(requests,[]);
});
await test('the guided setup refresh checks versions without invoking automatic updates',async()=>{
  const events=[];
  const stubs={updateClock:{setInstalled(){}},triggerClock:(_clock,event)=>events.push(event)};
  const request={method:'POST',url:'/api/maintenance',socket:{},headers:{host:'127.0.0.1:1',origin:'http://127.0.0.1:1'}};
  assert.equal((await handler({force:true,check_only:true},true,stubs).serve(request,{})).status,200);
  assert.deepEqual(events,[]);
  assert.equal((await handler({force:true},true,stubs).serve(request,{})).status,200);
  assert.deepEqual(events,['setup.check']);
});
await test('the setup panel shows queued CLI updates and verified versions while the real batch controller runs',async()=>{
  const c=ui({AbortSignal});
  c.init(dashboardSession,dashboardMaintenance());
  c.window.confirm=()=>true;
  c.setApi(async (path,request)=>{
    if(path==='/api/maintenance'){
      same(JSON.parse(request.body),{governor:'codex',force:true,check_only:true});
      return dashboardMaintenance();
    }
    if(path==='/api/update-clock')return {};
    assert.equal(path,'/api/action');
    return {launched:true};
  });
  let releaseVersion;
  const version=new Promise(resolve=>{releaseVersion=resolve;});
  c.waitForVersionChange=agent=>agent==='codex'?version:Promise.resolve('1.1.0');
  vm.runInContext("standardSnapshot={id:1,status:'complete',rows:[]};this.previewUpdates=previewStandardUpdates;",c);
  const pending=c.previewUpdates();
  try {
    await flush();
    assert.match(c.node('#standard-update-status').textContent,/Watching Codex/);
    assert.match(c.node('#standard-update-activity').innerHTML,/Copilot.*Queued/);
  } finally {releaseVersion('1.1.0');await pending;}
  assert.match(c.node('#standard-update-status').textContent,/2 of 2 version changes confirmed/);
  assert.match(c.node('#standard-update-activity').innerHTML,/1\.0\.0 → 1\.1\.0/);
  assert.match(c.node('#standard-update-elapsed').textContent,/Elapsed/);
});
await test('cancelling the guided update preview starts no updater and leaves a retry action',async()=>{
  const c=ui({AbortSignal});
  c.init(dashboardSession,dashboardMaintenance());
  c.window.confirm=()=>false;
  const requests=[];
  c.setApi(async path=>{requests.push(path);return {};});
  vm.runInContext("standardSnapshot={id:1,status:'complete',rows:[]};loadMaintenance=async()=>true;this.previewUpdates=previewStandardUpdates;",c);
  await c.previewUpdates();
  same(requests,[]);
  assert.match(c.node('#standard-update-status').textContent,/preview closed/i);
  assert.equal(c.node('#standard-review-updates').disabled,false);
});
await test('a retry can poll while the last installation is refreshing the slower dashboard',async()=>{
  const c=ui({AbortSignal});
  c.init(dashboardSession,dashboardMaintenance());
  let releaseScan,reads=0;
  const scan=new Promise(resolve=>{releaseScan=resolve;});
  c.scan=()=>scan;
  vm.runInContext("standardSnapshot={id:1,status:'running',rows:[]}; refresh=scan; this.syncInstall=syncStandardInstall;",c);
  c.setApi(async()=>({id:++reads,status:reads===1?'needs_attention':'running',rows:[]}));
  const first=c.syncInstall();
  try {
    await flush();
    await c.syncInstall();
    assert.equal(reads,2,'a fresh job must always get a new progress read');
    assert.match(c.node('#install-standard').textContent,/Installing/);
  } finally {releaseScan();await first;}
});
console.log(JSON.stringify({passed:passed.length,checks:passed,failures},null,2));
if(failures.length) process.exitCode=1;
