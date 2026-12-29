// Protected backend persistence; this module never stores credentials or settings in browser storage.
(() => {
  const root=document.querySelector('#bumblers-panel');if(!root)return;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const storageCodes={unavailable:'private_store_unavailable',invalid:'reviewer_settings_invalid'};
  function storageFailure(response,value,write){
    const status=value?.storage_status;
    if(typeof status!=='string'||!Object.hasOwn(storageCodes,status)||value.code!==storageCodes[status]||typeof value.error!=='string')return null;
    return ((!write&&response.status===200)||response.status===409)?status:null;
  }
  const routes=['codex','claude','antigravity','copilot','grok','gemini'];
  root.innerHTML=`<div class="panel-head"><div><h2>Local and team model reviewers</h2><p>Check a trusted Bumbler endpoint and choose its model.</p></div></div>
    <p id="reviewer-store-recovery" class="environment-note" hidden><a href="https://github.com/marroccofella/skills/blob/main/momm/references/getting-started.md#reviewer-settings-recovery" target="_blank" rel="noreferrer">Recover access to private reviewer settings ↗</a></p>
    <details id="bump-panel" class="diagnostics" open><summary>Bumblers in the review pool</summary><p>Add an endpoint you trust to receive review text. The connection check only reads its model list. Saved and enabled Bumblers join default reviews.</p><p id="bump-status" role="status"></p><p id="bump-write-warning" role="alert" hidden>A change may have been saved. Refresh and check the saved Bumblers before repeating it. <button id="bump-write-ack" type="button" disabled>I checked the saved Bumblers</button></p><button id="bump-refresh" type="button">Refresh saved Bumblers</button><div id="bump-list"></div><form id="bump-form"><label>Name<input name="name" required maxlength="32"></label><label>Address<input name="base_url" required maxlength="200" placeholder="http://100.64.0.1:8080/v1"></label><label>Model<input name="model" required maxlength="200"></label><button id="bump-probe" class="button secondary" type="button">Check endpoint and model</button><p id="bump-probe-result" role="status"></p><details class="diagnostics"><summary>Advanced review settings</summary><label>Max tokens<input name="max_tokens" type="number" min="1" max="65536" value="1024"></label><label>Seconds<input name="timeout_seconds" type="number" min="1" max="3600" value="180"></label><label>Rest seconds<input name="rest_seconds" type="number" min="0" max="3600" value="0"></label><label>At once<input name="parallel" type="number" min="1" max="8" value="1"></label><label><input name="enabled" type="checkbox" checked> Joins default reviews (off: used only when named)</label><label>Own guidance<textarea name="guidance" maxlength="4000" rows="3"></textarea></label></details><button class="button primary" type="submit">Save Bumbler</button></form></details>
    <details class="diagnostics"><summary>Experimental reviewer drafts</summary><p class="environment-note">Drafts save connection details for later use. Open the Bumbler review pool above to add a reviewer that can participate today.</p><button id="bee-add" class="button secondary" type="button">Add reviewer draft</button>
    <div class="bee-tools"><label>Search<input id="bee-search" type="search" maxlength="200"></label><label>Show<select id="bee-filter"><option value="visible">Draft and disabled</option><option value="archived">Archived</option><option value="active">Active</option></select></label><button id="bee-refresh" class="button secondary" type="button">Refresh</button></div>
    <p id="bee-status" role="status" aria-live="polite">Waiting for the private dashboard session…</p><p id="bee-write-warning" role="alert" hidden><span id="bee-write-warning-copy"></span> <button id="bee-write-ack" class="button secondary" type="button" disabled>I checked the saved settings</button></p><div id="bee-cards" class="provider-grid"></div><div class="toolbar-actions"><button id="bee-prev" class="button secondary" type="button">Previous</button><button id="bee-next" class="button secondary" type="button">Next</button></div>
    </details>
    <details class="diagnostics"><summary>Built-in CLI reviewers · remove/restore</summary><p>Removal excludes a route; it never uninstalls it or lowers review quorum.</p><div id="bee-clis"></div></details>`;
  const editor=document.createElement('dialog');editor.className='action-confirm bee-editor';editor.setAttribute('aria-label','Add or edit reviewer');
  editor.innerHTML=`<h2 id="bee-editor-title">Add reviewer</h2><form id="bee-form"><label>Name<input name="label" required maxlength="80" value="" placeholder="Reviewer name"></label><label>Type<select name="kind"><option value="bumbler">Bumbler remote model</option><option value="remote_api">Other remote API · adapter required</option><option value="cli">Supported CLI profile</option></select></label><label>Saved connection<select name="connector_id"></select></label><label>New server API URL<input name="base_url" type="url" maxlength="2048" placeholder="https://hostname:port/v1"></label><label>Model ID<input name="model_id" maxlength="160" placeholder="Exact model supplied by operator"></label><label>CLI route<select name="route">${routes.map(r=>`<option>${r}</option>`).join('')}</select></label><label>Authentication<select name="auth_mode"><option value="oauth">OAuth · default</option></select></label><label>Assigned check<input name="task_type" maxlength="120" value="source-grounded-check"></label><details><summary>Advanced connection details</summary><label>Pod/instance label · metadata only<input name="pod_id" maxlength="80"></label><label>Public certificate · never private key<textarea name="certificate" rows="3" maxlength="32768"></textarea></label></details><p>OAuth/account sessions only. Protected sign-in and live connections are still being built. Drafts remain disconnected and unqualified.</p><p>No network request or credential operation happens when saving.</p><p id="bee-editor-error" role="alert"></p><div class="toolbar-actions"><button id="bee-cancel" class="button secondary" type="button">Cancel</button><button class="button primary" type="submit">Save disabled draft</button></div></form>`;
  document.body.append(editor);
  const wording=document.createElement('dialog');wording.className='action-confirm bee-editor';wording.setAttribute('aria-label','Personal reviewer wording');
  wording.innerHTML=`<h2>Personal reviewer wording</h2><p>Safety contract stays immutable. Changes invalidate qualification.</p><textarea id="bee-wording" maxlength="2000" rows="8"></textarea><pre id="bee-preview"></pre><p id="bee-wording-error" role="alert"></p><div class="toolbar-actions"><button id="bee-wording-cancel" type="button" class="button secondary">Cancel</button><button id="bee-wording-save" type="button" class="button primary">Save wording</button><button id="bee-wording-approve" type="button" class="button secondary">Approve exact saved wording</button></div>`;
  document.body.append(wording);
  const confirmation=document.createElement('dialog');confirmation.className='action-confirm';confirmation.setAttribute('aria-label','Confirm reviewer change');
  confirmation.innerHTML='<h2>Confirm reviewer change</h2><p id="bee-confirm-copy"></p><div class="toolbar-actions"><button id="bee-confirm-cancel" type="button" class="button secondary">Cancel</button><button id="bee-confirm-accept" type="button" class="button primary">Confirm change</button></div>';
  document.body.append(confirmation);
  const PAGE_SIZE=25;
  const $=id=>document.getElementById(id);let token=null,snapshot=null,offset=0,editing=null,editingRevision=null,editingAuthMode='oauth',wordingId=null,wordingRevision=null,busy=false,generation=0,sessionEpoch=0,cancelConfirmation=null;
  $('bee-add').disabled=true;
  let reviewerStorageBlocked=false,bumblerStorageBlocked=false;
  function renderRecovery(){
    $('reviewer-store-recovery').hidden=!(reviewerStorageBlocked||bumblerStorageBlocked);
  }
  function blockReviewerSettings(){
    reviewerStorageBlocked=true;
    snapshot=null;
    cancelConfirmation?.();
    editor.close();
    wording.close();
    $('bee-cards').innerHTML='';
    $('bee-clis').innerHTML='';
    for(const id of ['bee-add','bee-prev','bee-next'])$(id).disabled=true;
    $('bee-form').querySelector('[type="submit"]').disabled=true;
    renderRecovery();
  }
  let uncertainWrite=false,requiredReadGeneration=0,completedReadGeneration=0;
  $('bee-write-warning-copy').textContent='A previous save may have committed. After it settles, refresh and check saved settings before repeating a change.';
  const reconciledView=()=>!busy&&Boolean(snapshot)&&Boolean(token)&&completedReadGeneration>=requiredReadGeneration;
  const renderUncertainty=()=>{$('bee-write-warning').hidden=!uncertainWrite;$('bee-write-ack').disabled=!reconciledView();};
  const markUncertain=()=>{uncertainWrite=true;requiredReadGeneration=generation+1;renderUncertainty();};
  const status=message=>{$('bee-status').textContent=message;renderUncertainty();};
  $('bee-write-ack').onclick=()=>{if(!reconciledView())return;uncertainWrite=false;render();};
  function reset(){sampleResults.clear();savedBumblers=[];if(bumblerBusy)markBumblerUncertain();bumblerRequest++;bumblerMutation++;bumblerNeedsRead=bumblerUncertain;$('bump-list').innerHTML='';renderBumblerState();if(busy)markUncertain();generation++;sessionEpoch++;snapshot=null;editing=null;editingRevision=null;wordingId=null;wordingRevision=null;offset=0;cancelConfirmation?.();editor.close();wording.close();confirmation.close();$('bee-cards').innerHTML='';$('bee-clis').innerHTML='';for(const id of ['bee-add','bee-prev','bee-next'])$(id).disabled=true;$('bee-form').querySelector('[type="submit"]').disabled=true;renderUncertainty();}
  const obsoleteSession=()=>Object.assign(Error('Previous session response ignored. Its write may have committed; reopen settings before another change.'),{code:'session_changed'});
  async function api(body){
    if(!token)throw Error('Reopen the private dashboard launch link.');
    const sentToken=token,sentEpoch=sessionEpoch;
    let response;try{response=await fetch('/api/reviewers'+(body?'':`?q=${encodeURIComponent($('bee-search').value)}&state=${encodeURIComponent($('bee-filter').value)}&offset=${offset}`),{method:body?'POST':'GET',headers:{'X-MOMM-Token':sentToken,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{throw Object.assign(Error(body?'Settings write outcome is unknown; do not retry. Refresh and reconcile the saved settings.':'Settings view could not be refreshed.'),{uncertain_write:Boolean(body)});}
    if(sentEpoch!==sessionEpoch||token!==sentToken)throw obsoleteSession();
    if(!response.ok&&[401,403].includes(response.status))window.mommSetupSession?.invalidate?.(sentToken);
    let value;try{value=await response.json();}catch{
      if(sentEpoch!==sessionEpoch||token!==sentToken)throw obsoleteSession();
      throw Object.assign(Error(body&&(response.ok||response.status>=500)?'Settings write outcome is unknown; do not retry. Refresh and reconcile the saved settings.':'Settings request refused.'),{uncertain_write:Boolean(body&&(response.ok||response.status>=500))});
    }
    if(sentEpoch!==sessionEpoch||token!==sentToken)throw obsoleteSession();
    if(!response.ok){
      const error=Error(body&&response.status>=500?'Settings write outcome is unknown; do not retry. Refresh and reconcile the saved settings.':typeof value?.error==='string'?value.error:'Settings request refused.');
      error.code=value?.code;
      error.storageStatus=storageFailure(response,value,Boolean(body));
      error.uncertain_write=Boolean(body&&response.status>=500);
      if(body&&['unavailable','invalid'].includes(error.storageStatus)){
        generation++;
        blockReviewerSettings();
        status(error.message);
      }
      throw error;
    }
    if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(Error(body?'Settings write outcome is unknown; do not retry. Refresh and reconcile the saved settings.':'Settings response is invalid. Reopen the private dashboard.'),{uncertain_write:Boolean(body)});
    const storageStatus=!body&&storageFailure(response,value,false);
    if(storageStatus){
      throw Object.assign(Error(value.error),{storageStatus});
    }
    return value;
  }
  const usableSnapshot=value=>Number.isSafeInteger(value?.revision)&&Number.isSafeInteger(value?.total)&&Array.isArray(value?.profiles)&&Array.isArray(value?.connectors)&&Array.isArray(value?.baseline_excluded)&&Boolean(value?.counts)&&typeof value.counts==='object';
  async function refresh(){const epoch=++generation;try{const next=await api();if(epoch!==generation)return false;if(!usableSnapshot(next))throw Error('Settings response is invalid. Reopen the private dashboard.');const lastOffset=Math.max(0,Math.floor((next.total-1)/PAGE_SIZE)*PAGE_SIZE);if(offset>lastOffset){offset=lastOffset;return refresh();}const previous=snapshot;snapshot=next;try{render();}catch(error){snapshot=previous;throw error;}reviewerStorageBlocked=false;renderRecovery();completedReadGeneration=epoch;renderUncertainty();return true;}catch(error){if(epoch===generation){if(error.storageStatus)blockReviewerSettings();status(error.message);}return false;}}
  function render(){
    $('bee-add').disabled=false;
    $('bee-form').querySelector('[type="submit"]').disabled=busy||!token||!snapshot||uncertainWrite;
    status(`${snapshot.counts.registered} saved · ${snapshot.counts.enabled} enabled · ${snapshot.counts.active_jobs} reserved jobs · no Bumbler quorum votes`);
    $('bee-prev').disabled=offset===0;$('bee-next').disabled=offset+PAGE_SIZE>=snapshot.total;
    $('bee-cards').innerHTML=snapshot.profiles.map(p=>`<article class="health-card bee-card"><div class="provider-title"><h3>${esc(p.label)}</h3><span class="status-chip">${esc(p.state)}</span></div><p>${esc(p.model_id||'Model not configured')} · ${esc(p.kind)}</p><p>Authentication: ${(p.auth_mode??'oauth')==='oauth'?'OAuth':'Unsupported saved authentication'} · credential setup pending</p><p>Not connected · Not qualified · No quorum vote</p><p>${p.overlay_approved?'Personal wording approved':'Personal wording not approved'}</p><div class="toolbar-actions">${p.state==='archived'?`<button data-bee="undo" data-id="${esc(p.id)}" class="button secondary">Undo archive</button><button data-bee="purge" data-id="${esc(p.id)}" class="button secondary">Purge metadata</button>`:`${(p.auth_mode??'oauth')==='oauth'?`<button data-bee="edit" data-id="${esc(p.id)}" class="button secondary">Settings</button><button data-bee="wording" data-id="${esc(p.id)}" class="button secondary">Edit wording</button><button data-bee="duplicate" data-id="${esc(p.id)}" class="button secondary">Duplicate</button><button data-bee="test" data-id="${esc(p.id)}" class="button secondary">Test / qualification status</button>`:''}<button data-bee="archive" data-id="${esc(p.id)}" class="button secondary" aria-label="Remove ${esc(p.label)}"><span aria-hidden="true">🗑</span> Remove</button>`}</div></article>`).join('')||'<p>No saved reviewers in this view. Choose ＋ Add reviewer; save a disabled reviewer draft to begin.</p>';
    $('bee-clis').innerHTML=routes.map(route=>`<p>${esc(route)} <button data-bee="${snapshot.baseline_excluded.includes(route)?'restore_cli':'exclude_cli'}" data-route="${route}" class="button secondary">${snapshot.baseline_excluded.includes(route)?'Restore':'🗑 Remove from selection'}</button></p>`).join('');
  }
  async function mutate(op,values={},revision=snapshot?.revision){if(busy||!snapshot||!token)throw Error('Wait for the current settings operation, or reopen the private launch link.');if(uncertainWrite)throw Error('Refresh, check and acknowledge the saved settings before another change.');if(!Number.isSafeInteger(revision)||revision!==snapshot.revision)throw Error('Settings changed since this view opened. Close and reopen it before saving or confirming.');const operationEpoch=sessionEpoch;busy=true;status('Saving reviewer settings…');const submit=$('bee-form').querySelector('[type="submit"]');submit.disabled=true;try{const reply=await api({op,revision,...values});if(operationEpoch!==sessionEpoch)throw obsoleteSession();const refreshed=await refresh();if(operationEpoch!==sessionEpoch)throw obsoleteSession();if(!refreshed)throw Object.assign(Error('Settings were saved, but their current view could not be refreshed. Check saved settings before another change.'),{uncertain_write:true});return reply;}catch(error){if(error.code==='stale_revision'&&operationEpoch===sessionEpoch)await refresh();if(operationEpoch!==sessionEpoch){markUncertain();status('Reopen settings and reconcile this write.');throw obsoleteSession();}if(error.uncertain_write)markUncertain();throw error;}finally{busy=false;submit.disabled=!snapshot||!token||uncertainWrite;renderUncertainty();}}
  function confirmChange(message){return new Promise(resolve=>{if(confirmation.open)return resolve(false);$('bee-confirm-copy').textContent=message;const finish=value=>{cancelConfirmation=null;confirmation.close();resolve(value);};cancelConfirmation=()=>finish(false);$('bee-confirm-cancel').onclick=()=>finish(false);$('bee-confirm-accept').onclick=()=>finish(true);confirmation.oncancel=event=>{event.preventDefault();finish(false);};confirmation.showModal();});}
  function edit(p=null){if(!snapshot)return;if(p?.connector_id&&!snapshot.connectors.some(c=>c.id===p.connector_id))throw Error('Saved connection is missing from the current settings. Refresh or repair it before editing this reviewer.');editing=p?.id||null;editingRevision=snapshot.revision;editingAuthMode=p?.auth_mode??'oauth';const form=$('bee-form');form.reset();form.elements.connector_id.innerHTML='<option value="">New connection or unconfigured draft</option>'+snapshot.connectors.map(c=>`<option value="${esc(c.id)}">${esc(c.label)} · ${esc(c.base_url)}</option>`).join('');
    if(p)for(const name of ['label','kind','model_id','connector_id','route','task_type','auth_mode'])form.elements[name].value=p[name]||(name==='route'?'codex':name==='auth_mode'?'oauth':'');
    syncAuthChoice();$('bee-editor-title').textContent=p?'Edit reviewer':'Add reviewer';$('bee-editor-error').textContent='';editor.showModal();}
  function syncAuthChoice(){const f=$('bee-form').elements;f.auth_mode.disabled=true;}
  $('bee-form').elements.kind.onchange=syncAuthChoice;
  $('bee-add').onclick=()=>edit();$('bee-cancel').onclick=()=>editor.close();$('bee-wording-cancel').onclick=()=>wording.close();
  $('bee-form').onsubmit=async event=>{event.preventDefault();const f=event.currentTarget.elements;try{const names=f.kind.value==='cli'?['label','kind','route','task_type','auth_mode']:['label','kind','model_id','connector_id','task_type','auth_mode'];if(editingAuthMode!=='oauth'||f.auth_mode.value!=='oauth')throw Error('Only OAuth/account sessions are supported; unsupported saved authentication cannot be converted.');const profile=Object.fromEntries(names.map(n=>[n,f[n].value]));let connector;
    if((f.pod_id.value||f.certificate.value)&&(f.kind.value==='cli'||!f.base_url.value))throw Error('Advanced connection fields require a new server URL; saved connections are not silently changed.');
    if(f.kind.value!=='cli'&&f.connector_id.value&&f.base_url.value)throw Error('Choose either a saved connection or a new server URL, not both.');
    if(f.kind.value!=='cli'&&f.base_url.value)connector={base_url:f.base_url.value,label:f.label.value,pod_id:f.pod_id.value,certificate:f.certificate.value};await mutate('save',{...(editing?{id:editing}:{}),profile,...(connector?{connector}:{})},editingRevision);editor.close();}catch(error){if(error.code!=='session_changed')$('bee-editor-error').textContent=error.message;}};
  const preview=()=>{$('bee-preview').textContent='Immutable MOMM contract: read-only; source-bound; governor verification; no extra permissions or votes.\n\nPersonal overlay:\n'+$('bee-wording').value;};
  $('bee-wording').oninput=preview;
  $('bee-wording-save').onclick=async()=>{try{const reply=await mutate('wording',{id:wordingId,wording:$('bee-wording').value},wordingRevision);if(Number.isSafeInteger(reply.revision))wordingRevision=reply.revision;$('bee-wording-error').textContent='Saved; qualification invalidated. Approve the saved version separately.';}catch(error){if(error.code!=='session_changed')$('bee-wording-error').textContent=error.message;}};
  $('bee-wording-approve').onclick=async()=>{try{const p=snapshot?.profiles.find(p=>p.id===wordingId);if(!p)throw Error('Reviewer left the current view. Close wording and reopen it from the updated list before approving.');if((p.wording??'')!==$('bee-wording').value)throw Error('Save the wording before approving it.');await mutate('approve_wording',{id:p.id,hash:p.overlay_hash},wordingRevision);wording.close();}catch(error){if(error.code!=='session_changed')$('bee-wording-error').textContent=error.message;}};
  root.addEventListener('click',async event=>{const button=event.target.closest('[data-bee]');if(!button)return;const op=button.dataset.bee,p=snapshot?.profiles.find(p=>p.id===button.dataset.id);try{
    if(!token||!snapshot)throw Error('Reopen the private dashboard launch link.');
    if(button.dataset.id&&!p)throw Error('This reviewer is no longer in the current view. Refresh before editing.');
    const viewRevision=snapshot.revision;
    if(op==='edit')return edit(p);if(op==='wording'){wordingId=p.id;wordingRevision=viewRevision;$('bee-wording').value=p.wording??'';preview();$('bee-wording-error').textContent='';return wording.showModal();}
    if(['archive','purge','exclude_cli'].includes(op)&&!await confirmChange(`${op==='archive'?'Archive':op==='purge'?'Permanently purge saved metadata for':'Exclude'} ${p?.label||button.dataset.route}? History and unresolved reservations remain.`))return;
    await mutate(op,p?{id:p.id}:{route:button.dataset.route},viewRevision);
  }catch(error){if(error.code!=='session_changed')status(error.message);}});
  async function bumblerApi(body){
    if(!token)throw Error('Reopen the private dashboard launch link.');
    if(body&&bumblerStorageBlocked)throw Error('Refresh saved Bumblers after recovering access to reviewer settings.');
    if(body&&(bumblerBusy||bumblerUncertain))throw Error(bumblerUncertain?'A previous change may have been saved. Refresh, check saved Bumblers and acknowledge before another change.':'A Bumbler change is still pending.');
    const sentToken=token,sentEpoch=sessionEpoch,readVersion=bumblerMutation;
    if(body){bumblerBusy=true;bumblerMutation++;renderBumblerState();}
    try{
      let response;try{response=await fetch('/api/bumblers',{method:body?'POST':'GET',headers:{'X-MOMM-Token':sentToken,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{if(body)markBumblerUncertain();throw Error(body?'Bumbler change outcome is unknown. Refresh and check saved Bumblers before another change.':'Saved Bumblers could not be refreshed.');}
      let value;try{value=await response.json();}catch{if(body)markBumblerUncertain();throw Error(body?'Bumbler change outcome is unknown. Refresh and check saved Bumblers before another change.':'Saved Bumblers could not be read.');}
      if(sentEpoch!==sessionEpoch||token!==sentToken){if(body)markBumblerUncertain();throw Error('The dashboard session changed. Refresh and check saved Bumblers before repeating a change.');}
      if(!body){if(bumblerBusy||readVersion!==bumblerMutation)throw Error('Saved Bumblers changed while loading. Refresh again.');}
      const storageStatus=storageFailure(response,value,Boolean(body));
      if(storageStatus)throw Object.assign(Error(value.error),{storageStatus});
      if(!response.ok||!Array.isArray(value?.bumblers)){if(body&&(response.ok||response.status>=500||value?.uncertain_write===true))markBumblerUncertain();throw Error(typeof value?.error==='string'?value.error:'Bumbler settings request refused.');}
      return Object.assign(value.bumblers,{fresh:!body,recent_results:value.recent_results});
    }finally{if(body){bumblerMutation++;bumblerBusy=false;renderBumblerState();}}
  }
  const sampleResults = new Map();
  const sampleKey = row => JSON.stringify([row.name, row.base_url, row.model]);
  async function runSavedSample(name) {
    const row = savedBumblers.find(item => item.name === name);
    if (!row || bumblerBusy || bumblerUncertain || !token) return;
    const key = sampleKey(row);
    const epoch = sessionEpoch;
    const current = () => epoch === sessionEpoch && savedBumblers.some(item => sampleKey(item) === key);
    if (sampleResults.get(key)?.running || !await confirmChange(`Send a fixed identity-function example to ${row.model} at ${row.base_url}? This uses one review attempt. Your project files and saved guidance are excluded.`) || !current()) return;
    function display(note, running) {
      if (!current()) return;
      sampleResults.set(key, {note, running});
      const output = $(`bump-sample-result-${name}`);
      if (output) output.textContent = note;
      renderBumblerState();
    }
    display('Waiting for the sample review…', true);
    try {
      const state = await runTest(name, false, {base_url:row.base_url, model:row.model});
      const status = state.result?.route_status || state.status;
      const message = state.status === 'success' ? 'Sample review succeeded.' : `Sample review: ${String(status).replaceAll('_', ' ')}. ${state.result?.detail || state.error || 'Check the private ledger before trying again.'}`;
      display(message + (state.result?.run_id ? ' Run ' + state.result.run_id : ''), false);
    } catch {
      display('The outcome is unknown. Check the private ledger before trying again.', false);
    }
  }
  let savedBumblers=[];
  const showBumblers=list=>{savedBumblers=Array.isArray(list)?list:[];$('bump-list').innerHTML=list.map(b=>`<div class="saved-bumbler"><p>${esc(b.name)} · ${esc(b.model)} · ${esc(b.base_url)} · ${esc(b.max_tokens)} tokens · ${esc(b.timeout_seconds)} s${b.rest_seconds?` · rests ${esc(b.rest_seconds)} s`:''}${b.parallel>1?` · ${esc(b.parallel)} at once`:''}${b.wait_when_busy===false?' · never waits when busy':''}${b.enabled===false?' · off: used only when named':''} <button data-sample="${esc(b.name)}" class="button primary" type="button">Run sample review</button> <button data-bump="${esc(b.name)}" class="button secondary" type="button">Remove</button></p><p id="bump-ready-${esc(b.name)}" role="status">${b.enabled===false ? 'Disabled for default reviews.' : 'Checking endpoint and model…'}</p><p id="bump-sample-result-${esc(b.name)}" role="status">${esc(sampleResults.get(sampleKey(b))?.note)}</p>${list.recent_results?.[b.name] ? `<p>Latest project result: ${esc(list.recent_results[b.name].status.replaceAll('_', ' '))} · ${esc(list.recent_results[b.name].run_id)}</p>` : ''}</div>`).join('')||'<p>No Bumblers saved.</p>';};
  async function checkSavedBumblers(list, request) {
    const enabled = list.filter(row => row.enabled !== false);
    const checkedToken = token;
    let index = 0;
    const worker = async () => {
      while (request === bumblerRequest && token === checkedToken && index < enabled.length) {
        const name = enabled[index++].name;
        let note = 'Could not check the saved endpoint.';
        try {
          const response = await fetch(`/api/bumblers/probe?name=${encodeURIComponent(name)}`, {headers:{'x-momm-token':checkedToken}});
          if (response.ok || response.status === 409) {
            const result=await response.json();
            if(typeof result?.note==='string'&&(response.ok||Object.values(storageCodes).includes(result.code)))note=result.note;
          }
          if (response.status === 403) window.mommSetupSession?.invalidate(checkedToken);
        } catch {}
        if (request === bumblerRequest && token === checkedToken) {
          const node = $(`bump-ready-${name}`);
          if (node) node.textContent = note;
        }
      }
    };
    await Promise.all(Array.from({length:Math.min(3, enabled.length)}, worker));
  }
  let bumblerRequest=0,bumblerMutation=0,bumblerBusy=false,bumblerUncertain=false,bumblerNeedsRead=false;
  function renderBumblerState(){const blocked=!token||bumblerBusy||bumblerUncertain||bumblerStorageBlocked;$('bump-form').querySelector('[type="submit"]').disabled=blocked;$('bump-list').querySelectorAll?.('button').forEach(button=>{button.disabled=blocked || (button.dataset?.sample && savedBumblers.some(row => row.name === button.dataset.sample && sampleResults.get(sampleKey(row))?.running));});$('bump-write-warning').hidden=!bumblerUncertain;$('bump-write-ack').disabled=!token||bumblerBusy||bumblerNeedsRead;}
  function markBumblerUncertain(){bumblerUncertain=true;bumblerNeedsRead=true;renderBumblerState();}
  $('bump-write-ack').onclick=()=>{if(!token||bumblerBusy||bumblerNeedsRead)return;bumblerUncertain=false;renderBumblerState();};
  $('bump-refresh').onclick=()=>{if(!bumblerBusy)bumblerStep(()=>bumblerApi());};
  $('bump-probe').onclick = async () => {
    const form = $('bump-form').elements, button = $('bump-probe'), output = $('bump-probe-result');
    if (!token || button.disabled) return;
    const base_url = form.base_url.value.trim(), model = form.model.value.trim(), checkedToken = token, checkedEpoch = sessionEpoch;
    if (!base_url) { output.textContent = 'Enter the model server address first.'; return; }
    button.disabled = true;
    output.textContent = 'Reading the model list…';
    const current = () => token === checkedToken && sessionEpoch === checkedEpoch && base_url === form.base_url.value.trim() && model === form.model.value.trim();
    try {
      const response = await fetch('/api/bumblers/probe', {method:'POST', headers:{'x-momm-token':checkedToken, 'content-type':'application/json'}, body:JSON.stringify({base_url, model})});
      if (response.status === 403) { window.mommSetupSession?.invalidate(checkedToken); return; }
      const result = await response.json();
      if (!current()) return;
      if (response.ok && !model && result.suggested_model) form.model.value = result.suggested_model;
      output.textContent = response.ok ? result.note : result.error;
    } catch {
      if (current()) output.textContent = 'The local dashboard could not complete the endpoint check.';
    } finally { button.disabled = false; }
  };
  const bumblerStep=async(step,done='')=>{
    const mine=++bumblerRequest;
    try{
      const list=await step();
      if(mine!==bumblerRequest)return false;
      showBumblers(list);
      if(list.fresh){bumblerNeedsRead=false;bumblerStorageBlocked=false;renderRecovery();}
      renderBumblerState();
      $('bump-status').textContent=done;
      checkSavedBumblers(list,mine);
      return true;
    }catch(error){
      if(mine!==bumblerRequest)return false;
      if(error.storageStatus){
        bumblerStorageBlocked=true;
        bumblerNeedsRead=true;
        savedBumblers=[];
        sampleResults.clear();
        $('bump-list').innerHTML='';
        renderBumblerState();
        renderRecovery();
      }
      $('bump-status').textContent=error.message;
      return false;
    }
  };
  $('bump-panel').ontoggle=()=>{if(!bumblerBusy&&$('bump-panel').open)bumblerStep(()=>bumblerApi());};
  $('bump-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,f=form.elements,typed=()=>['name','base_url','model','max_tokens','timeout_seconds','rest_seconds','parallel','guidance'].map(k=>f[k]?.value).concat(String(f.enabled?.checked)).join('\n'),sent=typed();if(await bumblerStep(()=>bumblerApi({op:'save',name:f.name.value.trim(),entry:{base_url:f.base_url.value.trim(),model:f.model.value,max_tokens:Number(f.max_tokens.value),timeout_seconds:Number(f.timeout_seconds.value),...(Number(f.rest_seconds?.value)?{rest_seconds:Number(f.rest_seconds.value)}:{}),...(Number(f.parallel?.value)>1?{parallel:Number(f.parallel.value)}:{}),...(f.enabled&&!f.enabled.checked?{enabled:false}:{}),...(f.guidance?.value?.trim()?{guidance:f.guidance.value}:{})}}),'Saved.')&&typed()===sent)form.reset();};
  // Saving a name replaces its whole entry, so typing a saved name sets the switch from that entry: re-saving a switched-off
  // Bumbler to change its model must not quietly put it back into default reviews.
  $('bump-form').oninput=event=>{if(['base_url','model'].includes(event.target?.name))$('bump-probe-result').textContent='';if(event.target?.name!=='name')return;const box=event.currentTarget?.elements?.enabled,saved=savedBumblers.find(b=>b.name===String(event.target.value).trim());if(box&&saved)box.checked=saved.enabled!==false;};
  $('bump-list').onclick=async event=>{if(event.target?.dataset?.sample)return runSavedSample(event.target.dataset.sample);const name=event.target?.dataset?.bump;if(!name||!await confirmChange(`Remove Bumbler ${name} from the review pool?`))return;await bumblerStep(()=>bumblerApi({op:'remove',name}),'Removed.');};
  $('bee-refresh').onclick=refresh;$('bee-filter').onchange=()=>{offset=0;refresh();};$('bee-search').onchange=()=>{offset=0;refresh();};$('bee-prev').onclick=()=>{offset=Math.max(0,offset-PAGE_SIZE);refresh();};$('bee-next').onclick=()=>{offset+=PAGE_SIZE;refresh();};
  window.mommSetupSession?.subscribe(next=>{if(next!==token)reset();token=next;renderBumblerState();if(token){refresh();bumblerStep(()=>bumblerApi());}else{reset();$('bump-probe-result').textContent='';status('Reopen the private dashboard launch link.');}});
})();
