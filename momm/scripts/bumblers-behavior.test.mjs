// Production module under a synthetic DOM/transport. No credentials or live requests.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
delete process.env.MOMM_EVIDENCE_HOME;
const source=fs.readFileSync(new URL('../assets/setup-ui/bumblers.js',import.meta.url),'utf8');
const flush=async()=>{for(let n=0;n<8;n++)await new Promise(r=>setImmediate(r));};
const profile={id:'fixture-id',label:'Bab',kind:'bumbler',state:'draft',model_id:null,connector_id:null,route:null,task_type:'source-check',wording:'',overlay_hash:'fixture-hash',overlay_approved:false};
const snapshot=(revision=1)=>({revision,total:1,profiles:[{...profile}],connectors:[],baseline_excluded:[],counts:{registered:1,enabled:0,active_jobs:0},remote_policy:{active:false}});
function fixture(fetch){
  const nodes=new Map(),listeners={};
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',disabled:false,open:false,addEventListener(name,fn){listeners[id+':'+name]=fn;},setAttribute(){},showModal(){this.open=true;},close(){this.open=false;},querySelector(){return node('submit');}});return nodes.get(id);};
  node('bee-filter').value='visible';
  const defaults={label:'Bab',kind:'bumbler',model_id:'',connector_id:'',route:'codex',task_type:'source-check',auth_mode:'oauth',base_url:'',pod_id:'',certificate:''};
  const elements=Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,{value,innerHTML:''}]));
  node('bee-form').elements=elements;node('bee-form').reset=()=>{for(const [key,value]of Object.entries(defaults))elements[key].value=value;};
  const context=vm.createContext({document:{querySelector:()=>node('root'),getElementById:node,createElement:()=>node('dialog-'+nodes.size),body:{append(){}}},window:{addEventListener:(name,fn)=>{listeners[name]=fn;},mommSetupSession:{subscribe:fn=>{listeners['momm-reviewer-session']=event=>fn(event.detail.token);}}},sessionStorage:{getItem:()=>null},fetch,console,Promise,JSON,encodeURIComponent,setTimeout,clearTimeout});
  const at=source.lastIndexOf('})();');assert(at>0);
  vm.runInContext(source.slice(0,at)+';this.fixtureApi={refresh,mutate,api,edit,bumblerApi,snapshot:()=>snapshot};'+source.slice(at),context);
  listeners['momm-reviewer-session']({detail:{token:'a'.repeat(48)}});
  return {context,core:context.fixtureApi,node,elements,listeners};
}
const response=(value,status=200)=>({ok:status<400,status,json:async()=>value});
const cases={
  async toggleDuringWrite(){
    let finish;
    const f=fixture(async (url,request)=>{
      if(request.method==='POST')return new Promise(resolve=>{finish=resolve;});
      return response(url==='/api/bumblers'?{bumblers:[]}:snapshot());
    });
    await flush();
    const elements=Object.fromEntries(['name','base_url','model','max_tokens','timeout_seconds'].map(k=>[k,{value:'1'}]));
    const saving=f.node('bump-form').onsubmit({preventDefault(){},currentTarget:{elements}});
    f.node('bump-panel').open=true;
    f.node('bump-panel').ontoggle();
    await flush();
    finish(response({storage_status:'unavailable',code:'private_store_unavailable',error:'Cannot read settings.'},409));
    await saving;
    assert.equal(f.node('reviewer-store-recovery').hidden,false);
    assert.equal(f.node('submit').disabled,true);
  },
  async invalidRead(){
    const f=fixture(async url=>response(url==='/api/bumblers'?{bumblers:[]}:{...snapshot(),storage_status:'invalid',code:'reviewer_settings_invalid',error:'Invalid settings.'}));
    await flush();
    assert.equal(f.node('reviewer-store-recovery').hidden,false);
    assert.equal(f.node('bee-add').disabled,true);
  },
  async invalidStorageReply(){
    const f=fixture(async (url,request)=>request.method==='POST'
      ? response({storage_status:'invalid',code:'reviewer_settings_invalid',error:{unexpected:true}})
      : response(url==='/api/bumblers'?{bumblers:[]}:snapshot()));
    await flush();
    await assert.rejects(f.core.bumblerApi({op:'save'}),/request refused/);
    assert.equal(f.node('bump-write-warning').hidden,false);
  },
  async storageRecovery(){
    const unavailable={storage_status:'unavailable',code:'private_store_unavailable',error:'Private reviewer settings could not be opened safely.'};
    const bumbler={name:'bee',model:'example',base_url:'http://127.0.0.1:9/v1',enabled:false};
    let blocked=false, posts=0;
    const f=fixture(async (url,request)=>{
      if(request.method==='POST'){posts++;return response(unavailable,409);}
      if(blocked)return response(unavailable);
      return response(url==='/api/bumblers'?{bumblers:[bumbler]}:snapshot());
    });
    await flush();
    assert.match(f.node('bee-cards').innerHTML,/Bab/);
    assert.match(f.node('bump-list').innerHTML,/bee/);
    blocked=true;
    await assert.rejects(f.core.mutate('wording',{id:profile.id,wording:'keep'}),/could not be opened safely/);
    assert.equal(f.node('bee-cards').innerHTML,'');
    assert.equal(f.node('bee-add').disabled,true);
    await assert.rejects(f.core.mutate('wording',{id:profile.id,wording:'keep'}));
    assert.equal(posts,1);
    f.node('bump-refresh').onclick();
    await flush();
    assert.equal(f.node('bump-list').innerHTML,'');
    assert.equal(f.node('submit').disabled,true);
    assert.equal(f.node('reviewer-store-recovery').hidden,false);
    blocked=false;
    await f.core.refresh();
    f.node('bump-refresh').onclick();
    await flush();
    assert.match(f.node('bee-cards').innerHTML,/Bab/);
    assert.match(f.node('bump-list').innerHTML,/bee/);
    assert.equal(f.node('bee-add').disabled,false);
    assert.equal(f.node('submit').disabled,false);
    assert.equal(f.node('reviewer-store-recovery').hidden,true);
  },
  async savedSample(){
    const row={name:'bee',model:'example',base_url:'http://127.0.0.1:9/v1'};
    const f=fixture(async url=>response(url==='/api/bumblers'?{bumblers:[row]}:snapshot()));
    await flush();
    let requests=0;
    f.context.runTest=async (name,notify,destination)=>{assert.equal(name,row.name);assert.equal(destination.base_url,row.base_url);requests++;return {status:'success',result:{run_id:'sample-1'}};};
    const click=()=>f.node('bump-list').onclick({target:{dataset:{sample:row.name}}});
    const cancelled=click();f.node('bee-confirm-cancel').onclick();await cancelled;assert.equal(requests,0);
    const confirmed=click();f.node('bee-confirm-accept').onclick();await confirmed;assert.equal(requests,1);
    assert.match(f.node('bump-sample-result-bee').textContent,/succeeded.*sample-1/);
  },
  async legacyCards(){const f=fixture(async()=>response({...snapshot(),profiles:[{...profile,state:'active',auth_mode:'api_key'}]}));await flush();const html=f.node('bee-cards').innerHTML;assert.match(html,/Unsupported saved authentication/);assert.match(html,/data-bee="archive"/);for(const op of ['edit','wording','duplicate','test'])assert(!html.includes('data-bee="'+op+'"'),'quarantined cards must not offer '+op);},
  async legacyAuthToggle(){const posts=[],f=fixture(async(_url,options)=>{if(options.method==='POST'){posts.push(JSON.parse(options.body));return response({});}return response(snapshot());});await flush();f.core.edit({...profile,auth_mode:'api_key'});f.elements.kind.value='cli';f.elements.kind.onchange();f.elements.kind.value='bumbler';f.elements.kind.onchange();f.elements.auth_mode.value='oauth';await f.node('bee-form').onsubmit({preventDefault(){},currentTarget:{elements:f.elements}});assert.equal(posts.length,0,'legacy saved mode must not be converted through type toggles');assert.match(f.node('bee-editor-error').textContent,/OAuth|unsupported/i);},
  async authChoice(){const posts=[],f=fixture(async(_url,options)=>{if(options.method==='POST'){posts.push(JSON.parse(options.body));return response({});}return response(snapshot());});await flush();f.core.edit(profile);assert.equal(f.elements.auth_mode.value,'oauth');f.elements.auth_mode.value='api_key';await f.node('bee-form').onsubmit({preventDefault(){},currentTarget:{elements:f.elements}});assert.equal(posts.length,0);assert.match(f.node('bee-editor-error').textContent,/OAuth/);f.elements.kind.value='cli';f.elements.kind.onchange();assert.equal(f.elements.auth_mode.value,'api_key');assert.equal(f.elements.auth_mode.disabled,true);},
  async lostSession(){const f=fixture(async()=>response(snapshot()));await flush();f.core.edit(profile);f.listeners['momm-reviewer-session']({detail:{token:null}});assert.equal(f.node('bee-cards').innerHTML,'');assert.equal(f.node('bee-clis').innerHTML,'');assert(f.node('bee-add').disabled);assert(f.node('bee-prev').disabled);assert(f.node('bee-next').disabled);assert(![...Object.keys(f.context)].includes('token'));},
  async missingEdit(){const f=fixture(async()=>response(snapshot()));await flush();await f.listeners['root:click']({target:{closest:()=>({dataset:{bee:'edit',id:'missing'}})}});assert.match(f.node('bee-status').textContent,/no longer|refresh/i);assert.equal(f.node('bee-editor-title').textContent,'');},
  async ambiguousConnector(){let posts=0;const f=fixture(async(url,o)=>{if(o.method==='POST'){posts++;return response({});}return response(snapshot());});await flush();f.core.edit(profile);f.elements.connector_id.value='saved';f.elements.base_url.value='https://example.test/v1';await f.node('bee-form').onsubmit({preventDefault(){},currentTarget:{elements:f.elements}});assert.equal(posts,0);assert.match(f.node('bee-editor-error').textContent,/either|saved connection/i);},
  async stale(){let revision=1,posts=0;const f=fixture(async(url,options)=>{if(options.method==='POST'){posts++;if(posts===1){revision=2;return response({code:'stale_revision',error:'Stale revision'},409);}assert.equal(JSON.parse(options.body).revision,2);return response({});}return response(snapshot(revision));});await flush();await assert.rejects(f.core.mutate('wording',{id:profile.id,wording:'keep'}));await f.core.mutate('wording',{id:profile.id,wording:'keep'});},
  async payload(){const posts=[];const f=fixture(async(url,options)=>{if(options.method==='POST'){posts.push(JSON.parse(options.body));return response({});}return response(snapshot());});await flush();f.core.edit(profile);await f.node('bee-form').onsubmit({preventDefault(){},currentTarget:{elements:f.elements}});assert(!Object.hasOwn(posts[0].profile,'route'),'remote profile payload must omit a CLI route');},
  async errorjson(){const f=fixture(async()=>({ok:false,status:502,json:async()=>{throw Error('PRIVATE_HTML_PARSER');}}));await flush();assert(!f.node('bee-status').textContent.includes('PRIVATE_HTML_PARSER'));assert.equal(f.node('bee-status').textContent,'Settings request refused.');},
  async session(){let calls=0;const f=fixture(async(url)=>{if(url==='/api/bumblers')return response({bumblers:[]});calls++;return response(snapshot());});await flush();f.listeners['momm-reviewer-session']({detail:{token:'a'.repeat(48)}});await flush();assert.equal(calls,2,'a validated same-token session event must permit draft recovery');},
  async baseline(){const f=fixture(async()=>response(snapshot()));await flush();assert(f.node('bee-cards').innerHTML.includes('Bab'));assert(f.node('bee-cards').innerHTML.includes('Not qualified'));assert(f.node('bee-clis').innerHTML.includes('Restore')===false);}
};
const focus=process.argv[2];if(focus){assert(cases[focus]);await cases[focus]();}else for(const fn of Object.values(cases))await fn();
console.log(JSON.stringify({passed:true,focus:focus||'all',scope:'synthetic production-client behavior; no live requests'}));
