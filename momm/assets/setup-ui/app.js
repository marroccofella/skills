// Theme: system preference by default; an explicit choice is remembered per
// browser in localStorage (a per-viewer convenience, never sent anywhere).
(() => {
  const root = document.documentElement, key = "momm-setup-theme";
  let saved = null; try { saved = localStorage.getItem(key); } catch {}
  if (saved === "light" || saved === "dark") root.setAttribute("data-theme", saved);
  const button = document.querySelector("#theme-toggle");
  if (!button || !root || typeof root.getAttribute !== "function") return;
  const isDark = () => { const explicit = root.getAttribute("data-theme"); return explicit ? explicit === "dark" : (typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches); };
  const label = () => { const el = document.querySelector("#theme-label"); if (el) el.textContent = isDark() ? "Light" : "Dark"; button.setAttribute("aria-pressed", isDark() ? "true" : "false"); };
  label();
  button.addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    // One beat of eased colour transitions, then the class goes so hover/focus stay snappy.
    root.classList?.add?.("theme-switching");
    root.setAttribute("data-theme", next);
    try { localStorage.setItem(key, next); } catch {}
    label();
    setTimeout(() => root.classList?.remove?.("theme-switching"), 450);
  });
})();

const grid = document.querySelector("#provider-grid");
const summary = document.querySelector("#summary");
const statusTitle = document.querySelector("#status-title");
const setupPercent = document.querySelector("#setup-percent");
const progress = document.querySelector("#progress");
const governorSelect = document.querySelector("#governor");
const quickSetupButton = document.querySelector("#quick-setup");
const quickSetupNote = document.querySelector("#quick-setup-note");
const refreshButton = document.querySelector("#refresh");
const maintenanceRefreshButton = document.querySelector("#maintenance-refresh");
const maintenanceSummary = document.querySelector("#maintenance-summary");
const maintenanceGrid = document.querySelector("#maintenance-grid");
const closeButton = document.querySelector("#close-server");
const toast = document.querySelector("#toast");
const usageTable = document.querySelector("#usage-table");
const usageSummary = document.querySelector("#usage-summary");
const usageRefreshButton = document.querySelector("#usage-refresh");
const guidanceEditor = document.querySelector("#guidance-editor");
const guidanceSummary = document.querySelector("#guidance-summary");
const guidanceError = document.querySelector("#guidance-error");
const guidanceSaveButton = document.querySelector("#guidance-save");
const guidanceReloadButton = document.querySelector("#guidance-reload");
const guidanceUser = document.querySelector("#guidance-user");
const guidanceUserCount = document.querySelector("#guidance-user-count");
const guidancePreview = document.querySelector("#guidance-preview");
const guidancePreviewRoute = document.querySelector("#guidance-preview-route");
const guidancePreviewNote = document.querySelector("#guidance-preview-note");
const capabilitiesGrid = document.querySelector("#capabilities-grid");
const capabilitiesSummary = document.querySelector("#capabilities-summary");
const capabilitiesPipelines = document.querySelector("#capabilities-pipelines");
const capabilitiesRefreshButton = document.querySelector("#capabilities-refresh");
const planForm = document.querySelector("#plan-form");
const planIn = document.querySelector("#plan-in");
const planOut = document.querySelector("#plan-out");
const planResult = document.querySelector("#plan-result");
const staleNotice = document.querySelector("#stale-notice");

let session = null;
let reviewerSessionValidated=false;
let reviewerSessionState='pending';
const reviewerSessionSubscribers=new Set();
function publishReviewerSession(value){reviewerSessionState=value?'valid':'invalid';for(const subscriber of reviewerSessionSubscribers){try{subscriber(value);}catch{}}}
window.mommSetupSession={subscribe(fn){reviewerSessionSubscribers.add(fn);if(reviewerSessionState!=='pending'){try{fn(reviewerSessionValidated?session?.token??null:null);}catch{}}return()=>reviewerSessionSubscribers.delete(fn);},invalidate(value){if(session?.token===value){reviewerSessionValidated=false;publishReviewerSession(null);}}};
let capabilities = null;
// route -> the modality probe job that owns the route's buttons until it settles.
const capabilityJobs = new Map();
let report = null;
let maintenance = null;
let refreshing = false;
let quickSetupRunning = false;
let usage = null;
let guidance = null;
let guidanceSaving = false;
let clockState = null;
let clockError = null;
let clockPoll = null;
let batchRunning = false;
let batchProgress = null;
let quickProgress = null;
let confirmationPending = false;
// Batch ticks live here, not in the DOM: renderMaintenance replaces the table
// on every refresh (and between batch steps), and the checkbox is re-emitted
// from this Set so a selection survives the re-render.
const batchSelected = new Set();
const liveResults = new Map();
const updateAttempts = new Map();
// Tab-local, fixed-field receipts. A detached terminal's exit/login outcome is not observable here.
const actionReceipts = new Map();
const LOGIN_COMMANDS = Object.freeze({codex:'codex login',claude:'claude auth login',gemini:'gemini',antigravity:'agy',copilot:'copilot login',grok:'grok login'});
const ACTION_LABELS = Object.freeze({launching:'Launching terminal…',launch_requested:'Launch request accepted. Terminal and login completion are not observed.',launch_failed:'Terminal was not launched.',launch_unconfirmed:'Launch could not be confirmed. Check for an open terminal before trying again.',blocked:'Action blocked. Refresh discovery and confirm the command again.'});
const ACTION_REASONS = Object.freeze({discovery_changed:'Refresh discovery. The CLI is present or its version check was inconclusive.',dirty_checkout:'Action blocked: handle local skill changes before updating. Nothing was launched.',git_check_failed:'Action blocked: Git could not verify the checkout. Inspect its state before updating.',no_git_checkout:'Action blocked: this is not a Git checkout. Follow the bootstrap guide.',update_prerequisites:'Action blocked: Check update prerequisites and the installation receipt. Follow the bootstrap guide.',command_mismatch:'Action blocked: refresh versions and confirm the exact command again.',private_session:'Action blocked: reopen the private Setup Center launch link.',unsupported_action:'Unsupported provider action. Nothing was launched.'});

function manualLoginCommand(provider) {
  if (provider === 'antigravity' && session?.platform === 'win32' && session.native_antigravity === true) {
    return '& "$env:LOCALAPPDATA/agy/bin/agy.exe"';
  }
  return LOGIN_COMMANDS[provider];
}
function receiptCopy(provider) {
  const receipt = actionReceipts.get(provider);
  return receipt ? JSON.stringify({provider:receipt.provider,action:receipt.action,status:receipt.status,completion:receipt.completion}, null, 2) : null;
}
function receiptHtml(provider, state) {
  const receipt = actionReceipts.get(provider);
  if (!receipt) return '';
  if (receipt.action === "install" && receipt.completion === "version_detected") return `<p class="card-copy card-hint" role="status">CLI version detected after installation. ${state === "ready" ? "The sample review passed." : "Connect your account if prompted, then verify with a sample review."}</p>`;
  if (provider === 'antigravity' && receipt.action === 'login' && receipt.status === 'launch_requested' && receipt.watch && state !== 'ready' && state !== 'testing') {
    const message = receipt.watch === 'checking' ? 'Waiting for Antigravity to recognize your sign-in…'
      : receipt.watch === 'found' ? 'Antigravity recognized your sign-in.'
      : 'Automatic sign-in checks have ended. Choose Check sign-in when you finish in the terminal.';
    return `<p class="card-copy card-hint" role="status">${escapeHtml(message)}</p><button class="inline-action" data-copy-receipt="antigravity">Copy action receipt</button>`;
  }
  const next = receipt.status !== 'launch_requested' || state === 'ready' || state === 'testing' ? '' : receipt.action === 'login' ? ' Finish the provider login yourself, then choose Verify after login (one synthetic provider request).' : ' Finish in the terminal, then check again.';
  return `<p class="card-copy card-hint" role="status">Last terminal action: ${escapeHtml(ACTION_REASONS[receipt.reason] || ACTION_LABELS[receipt.status])}${next}${state === 'ready' ? ' A separate live check has passed; this does not observe terminal completion.' : ''}</p><button class="inline-action" data-copy-receipt="${escapeHtml(provider)}">Copy action receipt</button>`;
}
function renderActionViews() {
  try { render(); if (maintenance) renderMaintenance(); return true; }
  catch { return false; }
}
function commandButton(command, destination, loginAgent = '') {
  const label = 'Copy ' + command + ' to the clipboard';
  const attribute = loginAgent ? 'data-copy-login="' + escapeHtml(loginAgent) + '"' : 'data-copy-command';
  return `<button type="button" class="command-button" ${attribute} title="${escapeHtml(label + ' for ' + destination)}" aria-label="${escapeHtml(label)}"><code>${escapeHtml(command)}</code><span class="copy-label">Copy</span></button>`;
}

async function copySetupText(text, kind, button) {
  if (!text) return;
  const label = button?.querySelector?.('.copy-label');
  const oldFallback = button?.nextElementSibling;
  if (oldFallback?.classList.contains('manual-copy')) oldFallback.remove();
  try {
    await navigator.clipboard.writeText(text);
    if (label) {
      label.textContent = 'Copied';
      clearTimeout(label.copyTimer);
      label.copyTimer = setTimeout(() => { label.textContent = 'Copy'; }, 3000);
    }
    const name = kind === 'receipt' ? 'Action receipt' : kind === 'login' ? 'Login command' : 'Command';
    showToast(name + ' copied to clipboard.');
  } catch {
    if (label) { clearTimeout(label.copyTimer); label.textContent = 'Copy'; }
    const instruction = 'Clipboard access is blocked. Use Ctrl+C (⌘C on Mac) to copy the selected text.';
    if (button?.isConnected) {
      const fallback = document.createElement('label');
      fallback.className = 'manual-copy';
      fallback.textContent = instruction;
      const field = document.createElement('textarea');
      field.readOnly = true;
      field.rows = kind === 'receipt' ? 4 : 1;
      field.value = text;
      fallback.append(field);
      button.after(fallback);
      field.focus(); field.select();
    }
    showToast(instruction);
  }
}
// Governor transitions: the epoch is bumped on every change, so a status poll
// or verification job started under the previous governor is recognised as
// stale when it answers and dropped instead of populating the new view.
let governorEpoch = 0;
let refreshEpoch = 0;
let refreshAgain = false;
// One verification per provider at a time: provider -> the job entry that owns
// the card until it settles or is superseded.
const runningTests = new Map();
const TEST_POLL_MS = 1800;
// The server's connectivity budget is 300 s (CONNECTIVITY_TIMEOUT_MS) plus a
// report flush; a job still "running" after this is shown as timed out rather
// than polled forever.
const TEST_DEADLINE_MS = 360_000;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 4200);
}

// In-page confirmation keeps the command preview visible without a blocking browser dialog.
// The fallback serves older browsers and the DOM-only regression fixture, never skips consent.
async function confirmSetupAction(message, installCommands = null) {
  if (confirmationPending) return false;
  const dialog = document.querySelector('#action-confirm');
  if (typeof dialog?.showModal !== 'function') return window.confirm(installCommands ? message + "\n\n" + installCommands : message);
  confirmationPending = true;
  const previous = document.activeElement;
  document.querySelector("#action-confirm-title").textContent = installCommands ? "Install standard reviewers?" : "Confirm terminal action";
  document.querySelector("#action-confirm-accept").textContent = installCommands ? "Install" : "Confirm and open terminal";
  document.querySelector("#confirm-terminal-note").hidden = Boolean(installCommands);
  const details = document.querySelector("#confirm-install-details");
  details.hidden = !installCommands; details.open = false;
  document.querySelector("#confirm-install-commands").textContent = installCommands || "";
  document.querySelector('#action-confirm-copy').textContent = message;
  return new Promise(resolve => {
    const finish = accepted => {
      dialog.close(); confirmationPending = false;
      dialog.oncancel = null;
      document.querySelector('#action-confirm-accept').onclick = null;
      document.querySelector('#action-confirm-cancel').onclick = null;
      previous?.focus?.(); resolve(accepted);
    };
    dialog.oncancel = event => { event.preventDefault(); finish(false); };
    document.querySelector('#action-confirm-accept').onclick = () => finish(true);
    document.querySelector('#action-confirm-cancel').onclick = () => finish(false);
    try { dialog.showModal(); document.querySelector('#action-confirm-cancel').focus?.(); }
    catch { finish(false); }
  });
}

function renderOperation() {
  const testing = [...runningTests.keys()];
  const batchText = batchProgress ? `${batchProgress.phase} ${batchProgress.confirmed} of ${batchProgress.total} version changes confirmed.` : '';
  const text = standardSnapshot?.status === "running" ? standardProgressText(standardSnapshot) : batchRunning ? batchText
    : quickSetupRunning ? quickProgress ? `Connection checks: ${quickProgress.completed} of ${quickProgress.total} finished. ${quickProgress.current || ''}` : 'Quick Setup: checking discovery and CLI compatibility.'
    : testing.length ? `Verifying ${testing.length} reviewer connection${testing.length===1?'':'s'}: ${testing.map(providerLabel).join(', ')}. Waiting for a final synthetic check result.`
    : refreshing ? 'Checking reviewer discovery. No model call.' : 'No operation running.';
  const node = document.querySelector('#operation-status');
  if (node && node.textContent !== text) node.textContent = text;
  const batchNode = document.querySelector('#batch-progress');
  if (batchNode && batchNode.textContent !== batchText) batchNode.textContent = batchText;
  const activity = document.querySelector('#batch-activity');
  const activityHtml = batchProgress?.rows?.map(row => '<li><strong>' + escapeHtml(providerLabel(row.agent)) + '</strong> ' + escapeHtml(row.detail) + '</li>').join('') ?? '';
  if (activity && activityHtml !== undefined && activity.innerHTML !== activityHtml) activity.innerHTML = activityHtml;
  const elapsed = document.querySelector('#batch-elapsed');
  const elapsedText = batchProgress ? 'Elapsed ' + Math.floor(((batchProgress.finished || Date.now()) - batchProgress.started) / 1000) + 's' : '';
  if (elapsed && batchProgress) elapsed.textContent = elapsedText;
  if (batchProgress && batchProgress === standardBatchProgress) {
    const status = document.querySelector('#standard-update-status');
    const rows = document.querySelector('#standard-update-activity');
    const guidedElapsed = document.querySelector('#standard-update-elapsed');
    if (status && status.textContent !== batchText) status.textContent = batchText;
    if (guidedElapsed && guidedElapsed.textContent !== elapsedText) guidedElapsed.textContent = elapsedText;
    if (rows && rows.innerHTML !== activityHtml) rows.innerHTML = activityHtml;
  }
}

// The server is long-running: after an update it still serves the code it started
// with. Status and maintenance answers, failed ones included, carry the version it
// started on and the one now installed. Closing this window does not stop the server,
// so the notice names the control that does (the footer button's label).
// Only two plain version numbers and the literal flag make a notice;
// a successful answer without the field leaves its sentence as it is. The region is a live region,
// so an unchanged notice is not written again.
// Status and maintenance refreshes overlap, so each is numbered when it is asked for. An answer that
// carries the version check always counts: the server makes the check as it answers. An outcome without
// it counts only if it was asked for after everything already heard, so a request that fails late does
// not mark a notice that a newer answer has verified since (closing review of 1.17.1).
const plainVersion = (value) => typeof value === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value);
const STALE_UNCHECKED = " The last refresh failed, so this was not checked again; it is what the last successful check found.";
let staleNoticeShown = "", staleNoticeVerified = "", staleNoticeAsked = 0, staleNoticeHeard = 0;
function writeStaleNotice(unchecked) {
  const html = staleNoticeVerified ? `<p class="stale-notice">${staleNoticeVerified}${unchecked ? STALE_UNCHECKED : ""}</p>` : "";
  if (html === staleNoticeShown) return;
  staleNoticeShown = html;
  staleNotice.innerHTML = html;
}
function renderStaleNotice(check, asked) {
  if (!staleNotice) return;
  if (!check || typeof check !== "object") {
    // Nothing was verified, so the sentence stays; this refresh did not fail, so the mark does not.
    if (asked > staleNoticeHeard) { staleNoticeHeard = asked; writeStaleNotice(false); }
    return;
  }
  const running = check.running_version, installed = check.installed_version;
  const stale = check.stale === true && plainVersion(running) && plainVersion(installed) && running !== installed;
  staleNoticeVerified = stale ? `Setup Center is running ${escapeHtml(running)}; ${escapeHtml(installed)} is now installed. Choose Close Setup Center, then start it again.` : "";
  staleNoticeHeard = staleNoticeAsked;
  writeStaleNotice(false);
}
// A failed refresh whose answer carries the version check verified the notice again. One without it
// (or no answer at all) verified nothing: a notice already shown stays and says so; none is invented.
function staleNoticeAfterFailure(error, asked) {
  if (!staleNotice) return;
  if (error?.setup_center && typeof error.setup_center === "object") return renderStaleNotice(error.setup_center);
  if (asked > staleNoticeHeard) { staleNoticeHeard = asked; writeStaleNotice(true); }
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (session?.token) headers["X-MOMM-Token"] = session.token;
  if (options.method === "POST") {
    // Every mutation carries the private launch capability. Refuse until
    // bootstrap establishes it; the public shell cannot mint authority.
    if (!session?.token) throw new Error("The local session is not ready yet. Reload the page and try again.");
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(path, { ...options, headers });
  if (!response.ok) {
    const value = (await response.json().catch(() => null)) || {};
    const error = new Error(value.error || "Setup Center could not complete that action.");
    error.status = response.status;
    error.action_receipt = value.receipt;
    error.action_reason = value.reason;
    error.setup_center = value.setup_center; // a failed refresh still says when the server is stale
    throw error;
  }
  return response.json();
}

function reviewerRoutes() {
  return report?.routes.filter((route) => route.role !== "governor" && session.providers[route.agent]) || [];
}

function routeState(route) {
  const live = liveResults.get(route.agent);
  if (live?.status === "running") return "testing";
  // A cached success must not survive an expired session: only honor it while
  // the latest readiness poll still reports the route ready. No mutation during
  // render — the guard alone stops it showing "Verified" and counting toward
  // completion once readiness falls.
  if (live?.status === "success" && route.ready === true) return "ready";
  // 1.17.1 R1: preflight remembered that this CLI version and its configured model did not work
  // together. That is an update, never a sign-in, and it explains a failed check on the same card.
  if (route.compatibility && route.installed !== false) return "update";
  if (route.installed === false) return "install";
  if (live?.status === "failed") return "failed";
  if (route.agent === "antigravity" && route.auth === "unknown" && !route.ready) return "unknown";
  if (route.ready) return "detected";
  if (route.status === "unsupported" || route.installed === null || route.version_status === "timeout" || route.version_status === "error") return "unknown";
  return "login";
}

function stateLabel(state) {
  return ({ detected: "Session found", ready: "Verified", login: "Sign in", install: "Launcher not found", testing: "Verifying", failed: "Needs attention", unknown: "Check inconclusive", update: "CLI update needed" })[state] || "Check";
}

function routeCopy(route, state) {
  if (state === "update") {
    const record = route.compatibility || {};
    const version = typeof record.cli_version === "string" && record.cli_version ? ` (${record.cli_version.slice(0, 40)})` : "";
    const model = typeof record.model === "string" && record.model ? `the configured model ${record.model.slice(0, 80)}` : "its configured model";
    return `The installed CLI${version} needs an update to work with ${model}.`;
  }
  if (state === "unknown" && route.agent === "antigravity" && route.installed === true && route.auth === "unknown") return "Antigravity could not confirm model access. Retry discovery or verify with a sample review.";
  if (state === "unknown" && route.status === "unsupported") return "The launcher was found but cannot be used by MOMM. Check this provider’s supported CLI and retry discovery.";
  if (state === "unknown") return `${route.version_status === 'error' ? 'The version check failed or its result was unreadable' : 'The version check did not complete'}; installation and account readiness are unknown. Retry discovery (no model call), or run the version command below in a fresh terminal so PATH changes are loaded. This is not proof that login or an update is needed.`;
  if (state === "ready") return "Connection verified with a harmless synthetic example. Ready for peer review.";
  if (state === "detected") return route.agent === 'antigravity'
    ? (route.auth === 'ok' ? "Antigravity can list models. Verify that it can return a sample review." : "Only shared Google setup files were found. Antigravity is not yet verified.")
    : "Sign-in found. Verify the connection with a sample review.";
  if (state === "testing") {
    const check = liveResults.get(route.agent);
    const seconds = Math.floor((Date.now() - check.startedAt) / 1000);
    const stage = check.phase === 'recording' ? 'Saving the review result'
      : check.phase === 'waiting' ? (check.received_output ? 'Reviewer produced output. Waiting for the final review' : 'Waiting for the reviewer to respond')
      : 'Starting the sample check';
    return stage + ' · ' + seconds + 's elapsed.' + (route.agent === 'antigravity' && check.phase === 'waiting' ? ' If Google asks for a code, complete sign-in in the interactive Antigravity terminal before trying again.' : '');
  }
  if (state === "failed") {
    const result = liveResults.get(route.agent)?.result;
    if (result?.route_status === 'authentication_required') return result.detail || 'Sign in using this provider’s browser login, then verify again.';
    return result?.detail || 'The check did not complete. Inspect the error; an update, quota limit, timeout or service outage is not an expired login.';
  }
  if (state === "install") return "MOMM could not find this reviewer's command-line program on this computer. If you already installed it, open a new terminal or restart the app to refresh its search path. The desktop app may be a separate install.";
  return "MOMM found the CLI and could not confirm a signed-in session. If you already signed in, choose Verify connection.";
}

function providerMaintenance(agent) {
  return {
    cli: maintenance?.cli_updates.find((item) => item.agent === agent),
    models: maintenance?.models.find((item) => item.agent === agent),
  };
}

function modelFact(route, state, modelReport) {
  if (state === "ready") return "Verified";
  if (state === "update") return "Needs CLI update";
  if (modelReport?.models?.length) return `${modelReport.models.length} available`;
  if (modelReport?.status === "interactive_selector" && route.ready) return "Available in selector";
  if (state === "login") return "Access unverified";
  if (modelReport?.status === "login_required" || (state === 'failed' && liveResults.get(route.agent)?.result?.route_status === 'authentication_required')) return "Needs sign-in";
  if (state === 'failed') return 'Check failed';
  if (route.ready) return "Ready to verify";
  return "Not checked";
}

function recentResultLine(agent) {
  const recent = report?.recent_results?.[agent];
  if (!recent) return '';
  const descriptions = {
    success: 'Valid review', timeout: 'Review timed out', invalid_output: 'Review output was rejected',
    authentication_required: 'Provider sign-in required', quota: 'Provider quota reached',
    provider_unavailable: 'Provider unreachable', cancelled: 'Review cancelled', error: 'Review ended with an error'
  };
  const outcome = recent.diagnostic === 'copilot_event_format'
    ? 'Copilot ran, but MOMM rejected the CLI event format. Check adapter compatibility in the ledger.'
    : descriptions[recent.status] ?? recent.status.replaceAll('_', ' ');
  const when = new Date(recent.recorded_at).toLocaleString();
  const version = recent.dispatcher_version ? ` · MOMM ${recent.dispatcher_version}` : '';
  return `<p class="card-copy card-hint">Latest project result: ${escapeHtml(outcome)} · ${escapeHtml(when)} · ${escapeHtml(recent.run_id + version)}</p>`;
}

function providerCard(route) {
  const state = routeState(route);
  const provider = session.providers[route.agent];
  const { cli, models } = providerMaintenance(route.agent);
  const detectedVersion = String(cli?.current || route.version || (route.installed === false ? "Not detected" : "Version unknown")).split("\n")[0];
  const cliText = cli?.status === "update_available" ? `${detectedVersion} → ${cli.latest}` : detectedVersion;
  const authText = state === "ready" ? "Live verified" : state === 'testing' ? 'Live check running' : state === 'failed' ? "Not verified" : state === 'detected' ? "Local evidence only" : state === "unknown" || state === "update" ? "Not checked" : route.installed === false ? "Unavailable" : "Sign-in unconfirmed";
  const receipt = actionReceipts.get(route.agent);
  const verifyLabel = receipt?.action === 'login' ? 'Verify after login' : 'Verify connection';
  const live = liveResults.get(route.agent);
  const finished = live?.result;
  const runReference = finished?.run_id && /^rev_[a-zA-Z0-9_]+$/.test(finished.run_id) ? finished.run_id : '';
  const timing = Number.isFinite(finished?.duration_ms) ? Math.round(finished.duration_ms / 1000) + 's' : '';
  const loginCommand = manualLoginCommand(route.agent);
  const name = route.agent === 'claude' ? 'Claude' : provider.label;
  const offersLogin = state === 'login' || (state === 'failed' && liveResults.get(route.agent)?.result?.route_status === 'authentication_required');
  const loginRequested = receipt?.action === 'login' && receipt.status === 'launch_requested' && !receipt.needsSignIn;
  const loginButton = `<button class="button primary" data-action="login" data-provider="${route.agent}" title="Start ${escapeHtml(name)} sign-in on this computer" ${receipt?.status === 'launching' ? 'disabled' : ''}>Sign in with ${escapeHtml(name)}</button>`;
  const verifyButton = `<button class="button ${loginRequested ? 'primary' : 'ghost'}" title="Send a small sample review to check this account" data-test="${route.agent}">${verifyLabel}</button>`;
  const loginCopy = loginCommand && (offersLogin || state === 'detected')
    ? `<details class="signin-guide" data-card-detail="signin"><summary>Sign-in help</summary>
        ${!offersLogin || loginRequested ? loginButton : ''}
        <p>${escapeHtml(provider.loginNote || 'Follow the instructions in the provider window.')}</p>
        ${route.agent === 'antigravity' ? '<p>If the terminal closed before you pasted the code, start sign-in again and use the new Google page. If the terminal shows a theme or data-use screen, return here and choose Check sign-in. You can decide about sharing interaction data separately.</p>' : ''}
        <p>To start sign-in yourself, paste this command into ${session.platform === 'win32' ? 'PowerShell' : 'your terminal'} and press Enter.</p>
        ${commandButton(loginCommand,'your terminal',route.agent)}
        ${route.agent === 'gemini' ? commandButton('/auth',provider.label) : ''}
        <a class="docs-link" href="${escapeHtml(provider.docs)}" target="_blank" rel="noreferrer">${escapeHtml(name)} sign-in guide ↗</a></details>`
    : '';
  let instruction = routeCopy(route, state);
  if (offersLogin || (state === 'detected' && loginRequested)) {
    instruction = offersLogin && receipt?.needsSignIn ? 'The check still needs a signed-in account. Sign in again.'
      : loginRequested ? 'Look for the provider’s sign-in window. If nothing opened, use Sign-in help below. Once signed in, choose Verify after login.'
      : route.agent === 'claude' ? 'Claude opens its sign-in page in your browser.' : 'Follow the sign-in prompts, then return here.';
  }
  if (route.agent === 'antigravity' && (offersLogin || (state === 'detected' && loginRequested))) {
    instruction = state === 'failed' && !loginRequested ? routeCopy(route, state)
      : provider.loginNote || 'Complete sign-in in the Antigravity terminal, then verify here.';
  }
  const agySignedOut = route.agent === 'antigravity' && route.auth === 'absent' && offersLogin;
  if (agySignedOut) {
    instruction = loginRequested
      ? 'In the Antigravity window, select 1. Google OAuth and press Enter. If Google shows a code, choose Copy to Clipboard. Return to the same terminal, paste at the code prompt and press Enter.'
      : 'Open Antigravity to connect your Google account. Already finished in the terminal? Choose Check sign-in.';
  } else if (route.agent === 'antigravity' && state === 'detected' && route.auth === 'ok') {
    instruction = routeCopy(route, state);
  }
  let mainAction = "";
  // The update state offers the existing update action, with the command this Setup Center verified
  // for the installation. Without one, the official command from preflight is shown as text only.
  const canUpdate = state === "update" && cli?.installed === true && Boolean(cli.update_command);
  const hint = typeof route.update_hint === "string" && /^[^\r\n]{1,200}$/.test(route.update_hint) ? route.update_hint : null;
  const updateCopy = state !== "update" || canUpdate ? "" : `<p class="card-copy card-hint">${hint ? `Run this in a terminal, then choose Check again. ${commandButton(hint,'your terminal')}` : "Use the provider’s official update command (see Help), then choose Check again."}</p>`;
  if (state === "install") mainAction = `<button class="button primary" data-action="install" data-provider="${route.agent}">Install CLI</button><button class="button ghost" data-discovery="${route.agent}">Retry discovery</button>`;
  else if (state === "update") mainAction = canUpdate ? `<button class="button primary" data-action="update" data-provider="${route.agent}">Update CLI…</button>` : "";
  else if (state === "unknown") mainAction = `<button class="button ghost" data-discovery="${route.agent}">Retry discovery</button><button class="button ghost" title="Send a sample review to check this provider’s connection" data-test="${route.agent}">${verifyLabel}</button>`;
  else if (agySignedOut) mainAction = (loginRequested ? '' : loginButton) + '<button class="button ghost" data-discovery="antigravity" title="Check sign-in without sending a review">Check sign-in</button>';
  else if (offersLogin) mainAction = loginRequested ? verifyButton : loginButton + verifyButton;
  else if (state === 'failed') mainAction = `<button class="button ghost" title="Send a sample review to check this provider’s connection" data-test="${route.agent}">Retry check</button>`;
  else if (state === "detected") mainAction = `<button class="button primary" title="Send a sample review to check this provider’s connection" data-test="${route.agent}">${verifyLabel}</button>`;
  else if (state === "ready") mainAction = `<button class="button ghost" title="Send a sample review to check this provider’s connection" data-test="${route.agent}">Verify again</button>`;
  else mainAction = '<button class="button primary" disabled>Verifying…</button>';
  const updateAction = !canUpdate && cli?.status === "update_available" && cli.update_command ? `<button class="inline-action" data-action="update" data-provider="${route.agent}">Update</button>` : "";
  return `
    <article class="provider-card ${state === "ready" ? "ready" : state === "failed" ? "failed" : ""}" data-card="${route.agent}">
      <div class="card-top">
        <div class="provider-name"><span class="provider-icon">${escapeHtml(provider.label.slice(0, 1).toUpperCase())}</span><div><h3>${escapeHtml(provider.label)}</h3><small class="version">Peer reviewer</small></div></div>
        <span class="chip status ${({ ready: "chip-good", login: "chip-warn", detected: "chip-warn", install: "chip-warn", update: "chip-warn", failed: "chip-bad" })[state] || "chip-neutral"}">${stateLabel(state)}</span>
      </div>
      <p class="card-copy" data-check-progress="${route.agent}">${escapeHtml(instruction)}</p>${updateCopy}${route.agent === "gemini" ? '<p class="card-copy card-hint">Legacy Gemini requires an eligible Code Assist organization account. For an individual Google account, choose Antigravity.</p>' : ''}${['unknown', 'install'].includes(state) && loginCommand ? `<p class="card-copy card-hint">Check the version in your terminal. ${commandButton((route.agent === 'antigravity' ? loginCommand : route.agent) + ' --version','your terminal')}</p>` : ''}
      <div class="card-actions">${mainAction}${!loginCopy ? `<a class="docs-link" href="${escapeHtml(provider.docs)}" target="_blank" rel="noreferrer">Help ↗</a>` : ''}</div>
      ${loginCopy}
      <details class="reviewer-details" data-card-detail="status"><summary>Reviewer details</summary><div class="provider-facts">
        <div class="provider-fact"><span>CLI</span><div class="provider-fact-line"><strong title="${escapeHtml(cliText)}">${escapeHtml(cliText)}</strong>${updateAction}</div></div>
        <div class="provider-fact"><span>Account</span><strong>${escapeHtml(authText)}</strong></div>
        <div class="provider-fact"><span>Models</span><strong>${escapeHtml(modelFact(route, state, models))}</strong></div>
        <div class="provider-fact"><span>Modalities</span><strong title="What this reviewer can consume via --attach; text-only routes sit out media reviews as unsupported">${escapeHtml((provider.modalities || ["text"]).join(" · "))}</strong></div>
      </div>
      ${receiptHtml(route.agent, state)}</details>
      ${runReference ? `<p class="card-copy card-hint">This check · ${escapeHtml([timing,runReference].filter(Boolean).join(' · '))}</p>` : !live ? recentResultLine(route.agent) : ''}
      ${receipt && !(receipt.action === 'login' && receipt.status === 'launch_requested') ? `<p class="card-copy" role="status">${escapeHtml(ACTION_REASONS[receipt.reason] || ACTION_LABELS[receipt.status])}</p>` : ''}
      ${cli?.status === 'update_available' ? '<p class="card-copy card-hint">CLI updates and account recovery are separate. Updating does not fix missing authentication, quota, a retired tier or a provider outage.</p>' : ''}
    </article>`;
}

let lastCardMarkup;
function render() {
  if (!report) return;
  const routes = reviewerRoutes();
  const verified = routes.filter((route) => routeState(route) === "ready").length;
  const percent = routes.length ? Math.round(100 * verified / routes.length) : null;
  const signIns = routes.filter((route) => routeState(route) === 'login' || (routeState(route) === 'failed' && liveResults.get(route.agent)?.result?.route_status === 'authentication_required')).length;
  const failedChecks = routes.filter(route => routeState(route) === 'failed' && liveResults.get(route.agent)?.result?.route_status !== 'authentication_required').length;
  const installs = routes.filter((route) => routeState(route) === "install").length;
  const verifications = routes.filter((route) => routeState(route) === "detected").length;
  const remaining = [];
  const unknownChecks = routes.filter((route) => routeState(route) === 'unknown').length;
  if (unknownChecks) remaining.push(`${unknownChecks} inconclusive version check${unknownChecks === 1 ? '' : 's'}`);
  const outdated = routes.filter((route) => routeState(route) === "update").length;
  if (installs) remaining.push(`${installs} reviewer launcher${installs === 1 ? "" : "s"} not found here`);
  if (outdated) remaining.push(`${outdated} CLI${outdated === 1 ? " to update for its configured model" : "s to update for their configured models"}`);
  if (signIns) remaining.push(`${signIns} account${signIns === 1 ? "" : "s"} to check for sign-in`);
  if (failedChecks) remaining.push(`${failedChecks} failed check${failedChecks === 1 ? '' : 's'} to investigate`);
  if (verifications) remaining.push(`${verifications} detected session${verifications === 1 ? "" : "s"} to verify`);
  setupPercent.textContent = percent === null ? '—' : `${percent}%`;
  const compact = document.querySelector('#setup-percent-compact');
  if (compact) compact.textContent = setupPercent.textContent;
  const detail = document.querySelector('#setup-progress-detail');
  if (detail) detail.textContent = `${verified} of ${routes.length} built-in CLI reviewers live-verified. Saved Bumblers have individual results below.`;
  progress.style.width = `${percent ?? 0}%`;
  const meter = document.querySelector('#readiness-progress');
  meter?.setAttribute?.('aria-valuenow', String(percent ?? 0));
  meter?.setAttribute?.('aria-valuetext', `${verified} of ${routes.length} built-in CLI reviewers live-verified`);
  document.querySelector(".status-meter")?.style?.setProperty?.("--pct", String(percent ?? 0));
  const anyTesting = routes.some((route) => routeState(route) === "testing");
  Array.from(document.querySelectorAll?.(".progress-track") ?? []).forEach((track) => track.classList?.toggle?.("running", anyTesting));
  statusTitle.textContent = percent === null ? 'No built-in CLI reviewers selected' : percent === 100 ? 'All built-in CLI reviewer connections verified' : `${percent}% of built-in CLI reviewer connections verified`;
  summary.textContent = !routes.length ? 'No reviewer CLIs are selected. Use a saved Bumbler’s card to check its sample result.' : remaining.length ? remaining.join(" · ") : "Every selected CLI reviewer is verified.";
  quickSetupButton.textContent = quickSetupRunning ? "Running checks…" : verifications ? `Verify ${verifications} detected session${verifications === 1 ? "" : "s"}` : "Verify detected sessions";
  quickSetupButton.disabled = quickSetupRunning || !routes.some(route => route.ready && !['ready', 'testing', 'update'].includes(routeState(route)));
  quickSetupNote.textContent = signIns ? "Verifies detected CLI sessions. Complete sign-in yourself. Check saved Bumblers on their own cards." : "For a saved Bumbler, choose Run sample review on its card.";
  const nextCards = routes.map(providerCard).join("");
  if (nextCards !== lastCardMarkup) {
    const expanded = Array.from(grid.querySelectorAll?.('details[open][data-card-detail]') || [],
      detail => [detail.closest('[data-card]').dataset.card, detail.dataset.cardDetail]);
    grid.innerHTML = nextCards;
    lastCardMarkup = nextCards;
    for (const [agent, detail] of expanded) {
      const control = grid.querySelector(`[data-card="${agent}"] [data-card-detail="${detail}"]`);
      if (control) control.open = true;
    }
  }
  // Stagger the entrance animation in render order (motion layer reads --i).
  Array.from(grid.children ?? []).forEach((card, index) => card.style?.setProperty?.("--i", String(index)));
  renderOperation();
  updateBatchButton();
}

function statusPresentation(status) {
  return ({ current: ["good", "Current"], available: ["good", "Available"], local_newer: ["neutral", "Local newer"], auto_managed: ["neutral", "Auto-managed"], interactive_selector: ["neutral", "In selector"], update_available: ["warn", "Update"], login_required: ["warn", "Sign in"], missing: ["bad", "Missing"], timeout: ["warn", "Retry"], unknown: ["neutral", "Unknown"] })[status] || ["neutral", escapeHtml(status)];
}

function miniStatus(status) {
  const [kind, label] = statusPresentation(status);
  return `<span class="chip chip-${kind} mini-status">${escapeHtml(label)}</span>`;
}

function skillRow(item) {
  return `<div class="skill-row"><span class="skill-row-name" title="Local ${escapeHtml(item.current)}${item.latest ? ` · Published ${escapeHtml(item.latest)}` : ""}">${escapeHtml(item.name)} · ${escapeHtml(item.current)}</span>${miniStatus(item.status)}</div>`;
}

function skillGroup(title, items, emptyText) {
  return `<section class="skill-group"><h4>${escapeHtml(title)}<span>${items.length}</span></h4>${items.length ? items.map(skillRow).join("") : `<p class="environment-note">${escapeHtml(emptyText)}</p>`}</section>`;
}

function cliRow(item) {
  const provider = session.providers[item.agent];
  const controller = item.agent === governorSelect.value ? ' · Controller (not a reviewer)' : '';
  const attempt = updateAttempts.get(item.agent);
  const nativeManual = item.agent === 'antigravity';
  const canUpdateIndividually = item.installed === true && Boolean(item.update_command)
    && (nativeManual || ['update_available','unknown'].includes(item.status));
  const action = item.installed === false ? 'install' : canUpdateIndividually ? 'update' : null;
  const label = action === 'install' ? 'Install…' : nativeManual ? 'Run native updater…' : item.status === 'unknown' ? 'Run updater…' : 'Update…';
  const batchable = isBatchable(item);
  return `<tr><td class="batch-cell">${batchable ? `<input type="checkbox" data-batch="${item.agent}" aria-label="Select ${escapeHtml(provider.label)} for batch update" ${batchSelected.has(item.agent) ? 'checked' : ''} ${batchRunning ? 'disabled' : ''}>` : ''}</td><th scope="row">${escapeHtml(provider.label)}<small>${escapeHtml(controller || 'Reviewer CLI')}</small></th>
    <td>${escapeHtml(item.current || (item.installed === false ? 'Not detected' : 'Version unknown'))}<small>${escapeHtml(item.installation?.kind || 'unknown')} install</small></td>
    <td>${escapeHtml(item.latest || 'Unavailable')}<small>${escapeHtml(item.source)}</small></td>
    <td>${miniStatus(item.status)}${attempt ? `<small role="status">${escapeHtml(attempt.message)}${attempt.observed === false ? ' This earlier update is excluded from Update all until version evidence changes. Check the terminal; retry only with explicit confirmation through the individual action.' : ''}</small>` : ''}</td>
    <td>${action ? `<button class="mini-button" data-maint-provider="${item.agent}" data-maint-action="${action}" ${batchRunning || actionReceipts.get(item.agent)?.status === 'launching' ? 'disabled' : ''}>${label}</button>` : item.status === 'current' ? '—' : `<a href="${escapeHtml(provider.docs)}" target="_blank" rel="noreferrer">Update guide ↗</a>`}${['install','update'].includes(actionReceipts.get(item.agent)?.action) ? receiptHtml(item.agent, routeState(report?.routes?.find(route=>route.agent===item.agent) || {agent:item.agent})) : ''}</td></tr>`;
}

function renderMaintenance() {
  if (!maintenance) return;
  pruneBatchSelection();
  const skillUpdates = maintenance.skills.versions.filter((item) => item.status === "update_available");
  const modifiedSkills = maintenance.skills.versions.filter((item) => item.status === "local_newer");
  const currentSkills = maintenance.skills.versions.filter((item) => item.status === 'current');
  const unknownSkills = maintenance.skills.versions.filter(item => !['update_available','local_newer','current'].includes(item.status));
  const cliUpdates = maintenance.cli_updates.filter((item) => item.status === "update_available");
  const environmentWarnings = Object.entries(maintenance.environment).filter(([, names]) => names.length);
  const runtimeIssues = [!maintenance.runtime.node_ready, !maintenance.runtime.git, maintenance.runtime.platform.startsWith("win32") && !maintenance.runtime.powershell].filter(Boolean).length;
  const totalUpdates = skillUpdates.length + cliUpdates.length;
  const updateSummary = [skillUpdates.length ? `${skillUpdates.length} skill update${skillUpdates.length === 1 ? "" : "s"}` : "", cliUpdates.length ? `${cliUpdates.length} provider CLI update${cliUpdates.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
  maintenanceSummary.textContent = `${runtimeIssues ? `${runtimeIssues} runtime issue${runtimeIssues === 1 ? "" : "s"}` : `Runtime dependencies healthy (Node ${maintenance.runtime.node}, Git${maintenance.runtime.powershell ? ", PowerShell" : ""})`}${totalUpdates ? ` · ${updateSummary} available` : ""}. Checked ${new Date(maintenance.checked_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;

  const repoDirty = maintenance.skills.repository_dirty === true;
  const bootstrap = maintenance.skills.update_readiness;
  const updateReady = bootstrap?.status === 'ready_to_verify' && bootstrap?.installation?.route === 'updater_preview';
  const skillActions = [
    repoDirty ? '<button class="mini-button" data-maint-provider="skills" data-maint-action="diff">Review diff</button>' : "",
    repoDirty ? '<button class="mini-button" data-maint-provider="skills" data-maint-action="commit">Commit…</button>' : "",
    skillUpdates.length && maintenance.skills.repository_present && !repoDirty && updateReady ? '<button class="mini-button" data-maint-provider="skills" data-maint-action="update">Preview MOMM update</button>' : "",
  ].join("");
  const dirtyNote = repoDirty ? "This repository has local changes. Review and handle them before applying an update. Commit opens a guided terminal; it never stages or commits without you." : updateReady ? "The repository is clean. Preview a signed MOMM update, inspect its policy diff, then choose explicitly whether to apply it. Other skill updates remain separate decisions." : "The repository is clean, but update prerequisites or the installation receipt still need attention. Follow the bootstrap guidance below; no update was launched.";

  const environmentLabels = {
    api_key_names_present: "API-key variable names are present; MOMM strips them and remains OAuth-only.",
    update_controls_present: "Update-control variables may disable automatic update checks.",
    model_overrides_present: "Model override variables may change a CLI's selected model.",
    endpoint_overrides_present: "Endpoint override variables may reroute provider traffic.",
    proxy_names_present: "Proxy variables may affect sign-in and update connectivity.",
  };
  const environmentDetails = environmentWarnings.length ? environmentWarnings.map(([key, names]) => `<p><strong>${escapeHtml(names.join(", "))}</strong> — ${escapeHtml(environmentLabels[key])}</p>`).join("") : "<p>No active environment conflicts detected. Variable values were not read.</p>";
  const runtimeDetails = [
    `<p><strong>Node.js</strong> ${escapeHtml(maintenance.runtime.node)}${maintenance.runtime.node_ready ? "" : " — version 22+ recommended"}</p>`,
    `<p><strong>Git</strong> ${escapeHtml(maintenance.runtime.git || "Not detected")}</p>`,
    maintenance.runtime.platform.startsWith("win32") ? `<p><strong>PowerShell</strong> ${escapeHtml(maintenance.runtime.powershell || "Not detected")}</p>` : "",
    `<p><strong>System</strong> ${escapeHtml(maintenance.runtime.platform)}</p>`,
  ].join("");

  maintenanceGrid.innerHTML = `
    <article class="health-card wide">
      <div class="health-card-head"><div><h3>CLI versions & updates</h3><span class="health-count">All six installations, including your controller</span></div><div class="skill-actions"><button id="update-all" class="mini-button" type="button" disabled>Update all available CLIs…</button><button id="batch-update" class="mini-button" type="button" disabled>Update selected…</button></div></div>
      <p id="batch-progress" class="batch-progress" aria-live="off"></p>
      <small id="batch-elapsed"></small>
      <ol id="batch-activity" aria-label="CLI update activity"></ol>
      <p id="batch-availability" class="environment-note"></p>
      <div class="cli-table-scroll"><table class="momm-table cli-table"><thead><tr><th><span class="sr-only">Select for batch update</span></th><th>Provider</th><th>Installed</th><th>Latest checked</th><th>Status</th><th>Action</th></tr></thead><tbody>${maintenance.cli_updates.map(cliRow).join('')}</tbody></table></div>
      <p class="environment-note">Check everything reads the CLI versions and compares them with the listed sources. Batch updates require a detected version, a confirmed newer release and a supported updater. Preview the commands before starting a batch. The batch pauses if it cannot confirm a launch or version change. Verify your reviewer connections separately after updating.</p>
    </article>
    <article id="update-clock-card" class="health-card wide"></article>
    <article class="health-card wide">
      <div class="health-card-head"><div><h3>MOMM upgrade &amp; skills</h3></div><div class="skill-actions">${skillActions}</div></div>
      <div class="skill-groups">
        ${skillGroup("Update available", skillUpdates, "No published updates")}
        ${skillGroup("Modified locally", modifiedSkills, repoDirty ? "Repository changes detected — use Review diff" : "No local changes")}
        ${skillGroup("Up to date", currentSkills, "Nothing checked")}
        ${unknownSkills.length ? skillGroup('Not verified',unknownSkills,'') : ''}
      </div>
      <p class="environment-note">${escapeHtml(dirtyNote)}</p>
      <h4>Signed-update readiness</h4>
      <p>${updateReady ? 'Ready to attempt verification — no release has been verified by this check.' : 'Action needed before an update preview. Your current installation has not been changed.'}</p>
      <p>Installation route: ${escapeHtml(bootstrap?.installation?.route || 'inspection_required')}. GitHub’s bad_cert / Unverified label is not a gitsign verification result.</p>
      ${(bootstrap?.tools || []).map(tool => `<p><strong>${escapeHtml(tool.name)}</strong>: ${escapeHtml(tool.status)}${tool.next_step ? ` — ${escapeHtml(tool.next_step)}` : ''}</p>`).join('')}
      <a href="https://marroccofella.github.io/skills/momm/releases/bootstrap.html" target="_blank" rel="noopener noreferrer">${bootstrap?.status === 'prerequisites_missing' ? 'Set up the signature verifier or other missing tools' : 'New installation and upgrade guide'} ↗</a>
    </article>
    <details class="diagnostics" ${runtimeIssues || environmentWarnings.length ? "open" : ""}>
      <summary><span>System & diagnostic info</span><span class="health-count">${runtimeIssues || environmentWarnings.length ? `${runtimeIssues + environmentWarnings.length} item${runtimeIssues + environmentWarnings.length === 1 ? "" : "s"} need attention` : "Healthy · expand for details"}</span></summary>
      <div class="diagnostics-body">
        <section class="diagnostic-block"><h4>Runtime</h4>${runtimeDetails}</section>
        <section class="diagnostic-block"><h4>Environment signals</h4>${environmentDetails}</section>
      </div>
    </details>`;
  renderUpdateClock();
  updateBatchButton();
  renderOperation();
}

async function loadMaintenance(force = false, { checkOnly = false } = {}) {
  maintenanceRefreshButton.disabled = true;
  maintenanceSummary.textContent = "Checking published skills, reviewer CLIs, models, runtimes, and environment names…";
  const asked = ++staleNoticeAsked;
  try {
    const fresh = await api("/api/maintenance", { method: "POST", body: JSON.stringify({ governor: governorSelect.value, force, ...(checkOnly ? {check_only:true} : {}) }),
      ...(checkOnly ? {signal:AbortSignal.timeout(90_000)} : {}) });
    // Refuse incomplete server responses before touching the last good display
    // or invalidating live checks. Presence evidence never clears failed checks.
    const records = value => Array.isArray(value) && value.every(item => item && typeof item === 'object' && !Array.isArray(item));
    if (!records(fresh?.cli_updates) || !records(fresh?.models) || !records(fresh?.skills?.versions)
      || !fresh.environment || typeof fresh.environment !== 'object' || Array.isArray(fresh.environment)
      || !Object.values(fresh.environment).every(names => Array.isArray(names) && names.every(name => typeof name === 'string'))
      || typeof fresh.runtime?.platform !== 'string'
      || !fresh.cli_updates.every(item => typeof item.agent === 'string' && session?.providers?.[item.agent])) throw new Error('Invalid maintenance response; previous results retained.');
    // Validation is proven by rendering: the new state is committed only once
    // the maintenance card was built from it, and rolled back to the last good
    // state otherwise, so the update controls never consult a record that
    // could not be displayed.
    const previous = maintenance;
    maintenance = fresh;
    try { renderMaintenance(); }
    catch (error) {
      maintenance = previous;
      if (previous) renderMaintenance();
      throw new Error(`Invalid maintenance response (${error.message}); previous results retained.`);
    }
    for (const item of fresh.cli_updates) {
      const before = previous?.cli_updates.find(x => x.agent === item.agent)?.current;
      if (before && before !== item.current) liveResults.delete(item.agent);
      const attempt = updateAttempts.get(item.agent);
      if (attempt && item.current && item.current !== attempt.before) {
        attempt.observed = true;
        attempt.message = `Detected ${attempt.before || 'unknown'} → ${item.current}. Verify connection again.`;
      }
    }
    renderMaintenance();
    render();
    renderStaleNotice(fresh.setup_center, asked); // this is the refresh that follows an applied update
    loadUpdateClock(); // the server fed installed versions to the clock; Check everything also triggered setup.check
    return true;
  } catch (error) {
    staleNoticeAfterFailure(error, asked);
    maintenanceSummary.textContent = "The maintenance check could not finish. Your reviewer setup is unaffected.";
    showToast(error.message);
    return false;
  } finally { maintenanceRefreshButton.disabled = false; }
}

async function refresh() {
  // A poll already in flight for the current governor is enough; one for a
  // previous governor is stale, so a fresh poll is queued behind it.
  if (refreshing) { if (refreshEpoch !== governorEpoch) refreshAgain = true; return; }
  refreshing = true;
  refreshEpoch = governorEpoch;
  refreshButton.disabled = true;
  summary.textContent = "Checking this computer…";
  renderOperation();
  const asked = ++staleNoticeAsked;
  try {
    const fresh = await api(`/api/status?governor=${encodeURIComponent(governorSelect.value)}`);
    if (refreshEpoch !== governorEpoch) return; // answered for a governor that is no longer selected
    const previousAntigravityAuth = report?.routes?.find(route => route.agent === 'antigravity')?.auth;
    report = fresh;
    for (const route of fresh.routes || []) {
      const receipt = actionReceipts.get(route.agent);
      if (route.agent === 'antigravity' && route.auth === 'ok' && route.ready) {
        if ((previousAntigravityAuth === 'absent' || receipt?.watch === 'checking') &&
            liveResults.get(route.agent)?.result?.route_status === 'authentication_required') liveResults.delete(route.agent);
        if (receipt?.action === 'login' && receipt.status === 'launch_requested' && !receipt.needsSignIn) {
          receipt.watch = 'found';
          receipt.completion = 'session_detected';
          receipt.needsSignIn = false;
        }
      } else if (route.agent === 'antigravity' && receipt?.watch === 'found' && route.auth === 'absent') {
        receipt.watch = 'ended';
        receipt.completion = 'unobserved';
        receipt.needsSignIn = true;
      }
      if (receipt?.action === "install" && receipt.status === "launch_requested") {
        receipt.completion = route.installed === true && route.version ? "version_detected" : "unobserved";
      }
    }
    const setupContext = document.querySelector('#setup-context');
    if (setupContext && fresh.context) setupContext.textContent = `This computer: ${fresh.context.machine} · Project: ${fresh.context.project}`;
    renderStaleNotice(fresh.setup_center, asked);
    // The topbar pill links to /ledger on this origin; its tooltip names the
    // file on disk once the ledger exists, so the page can also be opened directly.
    const ledgerLink = document.querySelector("#ledger-link");
    if (ledgerLink) ledgerLink.title = report.ledger_url ? `Also on disk: ${report.ledger_url}` : "Built here after your first review";
    // A verification belongs to the session it ran against: once readiness
    // falls, the cached success goes with it, so a returning session must be
    // verified again instead of resurrecting the old result.
    for (const route of report.routes || []) if (route.ready !== true && liveResults.get(route.agent)?.status === "success") liveResults.delete(route.agent);
    render();
  } catch (error) {
    staleNoticeAfterFailure(error, asked); // about the server, not the governor: shown whichever is selected
    if (refreshEpoch === governorEpoch) {
      summary.textContent = "We could not check the local reviewers.";
      showToast(error.message);
    }
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
    renderOperation();
    if (refreshAgain) { refreshAgain = false; refresh(); }
  }
}

function watchAntigravitySignIn(receipt) {
  const epoch = governorEpoch;
  const deadline = Date.now() + 5 * 60_000;
  receipt.watch = 'checking';
  renderActionViews();
  const active = () => actionReceipts.get('antigravity') === receipt && receipt.watch === 'checking' && governorEpoch === epoch;
  async function observe() {
    if (!active()) return;
    try {
      const result = await api('/api/antigravity-signin', {signal: AbortSignal.timeout(25_000)});
      if (!active()) return;
      if (result.auth === 'ok') await refresh();
    } catch { /* A single missed check can recover during the observation window. */ }
    if (!active()) return;
    if (Date.now() < deadline) setTimeout(observe, 5000);
    else { receipt.watch = 'ended'; renderActionViews(); }
  }
  setTimeout(observe, 5000);
}

async function launchAction(provider, action, options = {}) {
  if (!['login','install','update','models','diff','commit'].includes(action) || (provider !== 'skills' && !Object.hasOwn(LOGIN_COMMANDS, provider))) { showToast(ACTION_REASONS.unsupported_action); return; }
  if (actionReceipts.get(provider)?.status === 'launching' || (batchRunning && !options.batch)) return;
  if (runningTests.has(provider)) { showToast('Wait for this provider’s live connection check to finish before opening a terminal action.'); return; }
  // An observation timeout cannot cancel or disprove the server's terminal launch.
  // A retry is a new explicit owner decision, not an automatic reconciliation or resend.
  const previousAction = actionReceipts.get(provider);
  if (provider === 'antigravity' && action === 'login' && previousAction?.action === 'login' &&
      previousAction.status === 'launch_requested' && previousAction.watch !== 'found' &&
      !await confirmSetupAction('A sign-in window was already requested. Starting again requires using the code from the new Google page. Start a new sign-in?')) return;
  if ((previousAction?.status === 'launch_unconfirmed' || previousAction?.status === 'launch_requested' && (previousAction.action === 'update' && updateAttempts.get(provider)?.observed !== true || previousAction.action === 'install' && previousAction.completion !== 'version_detected')) && !await confirmSetupAction('The previous terminal launch is unconfirmed or its completion is still unobserved. Check for an existing terminal first. Do you explicitly want to try this action again?')) return;
  const cli = maintenance?.cli_updates.find(item => item.agent === provider);
  const command = action === 'update' ? cli?.update_command : action === 'install' ? (cli?.install_command || session.providers[provider]?.install?.[session.platform]) : null;
  if (['install','update'].includes(action) && provider !== 'skills' && !command) { showToast('No verified update command for this installation. Use its update guide.'); return; }
  if (options.batch && command !== options.expectedCommand) return {provider,action,status:'blocked',reason:'command_mismatch',completion:'unobserved'};
  if (["install", "update"].includes(action) && !options.batch && !await confirmSetupAction(`Open a visible terminal and run this ${action === "install" ? "official installer" : provider === 'skills' ? 'MOMM update preview (no installation)' : "provider update"}?\n\n${command || 'Preview the signed MOMM update and policy diff.'}`)) return;
  // Consent is asynchronous: a sibling click may have been admitted while this preview was open.
  if (actionReceipts.get(provider)?.status === 'launching') return;
  if (runningTests.has(provider)) { showToast('The provider started a live check while confirmation was open. Wait for it to finish and confirm again.'); return; }
  const receipt = {provider,action,status:'launching',completion:'unobserved'};
  actionReceipts.set(provider, receipt);
  if (!renderActionViews()) { receipt.status='blocked'; renderActionViews(); showToast('The action could not be displayed. No terminal request was sent. Reload this page.'); return receipt; }
  let deadline;
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const result = await Promise.race([
      api("/api/action", { method: "POST", body: JSON.stringify({ provider, action, expected_command: command }), ...(controller ? {signal:controller.signal} : {}) }),
      new Promise((_, reject) => { deadline = setTimeout(() => { controller?.abort(); reject(new Error('Launch observation timed out.')); }, provider === 'skills' ? 120_000 : 15_000); })
    ]);
    clearTimeout(deadline);
    receipt.status = result.launched === true ? 'launch_requested' : 'launch_failed';
    // Keep known authentication failures and confirmed checks when no terminal was admitted.
    // A confirmed new login invalidates only a prior success, never the evidence that login is needed.
    if (result.launched === true && ['login','update'].includes(action) && liveResults.get(provider)?.status === 'success') liveResults.delete(provider);
    if (!renderActionViews()) { showToast(result.launched === true ? 'Launch request accepted, but this page could not refresh. Check the terminal, then reload this page before another action.' : 'Terminal was not launched, and this page could not refresh. Reload this page before another action.'); return receipt; }
    showToast(action === 'login' && result.launched === true ? 'Sign-in requested. Follow the provider’s prompts.' : ACTION_LABELS[receipt.status]);
    if (result.launched !== true) return receipt;
    if (provider === 'antigravity' && action === 'login') watchAntigravitySignIn(receipt);
    else if (["login", "install"].includes(action)) {
      let attempts = 0;
      const poll = setInterval(async () => {
        attempts += 1;
        await refresh();
        if (attempts >= 75 || actionReceipts.get(provider) !== receipt || receipt.completion === "version_detected") clearInterval(poll);
      }, 4000);
    }
    if (action === 'update' && provider !== 'skills') {
      const attempt = {before:cli?.current,observed:false,message:'Updater opened. Completion not yet verified.'};
      updateAttempts.set(provider,attempt);
      liveResults.delete(provider);
      renderMaintenance(); render();
      const poll = async (remaining) => {
        if (updateAttempts.get(provider) !== attempt) return;
        await loadMaintenance(true);
        if (attempt.observed) { await refresh(); return; }
        if (remaining > 0) setTimeout(() => poll(remaining-1), 10_000);
        else { attempt.message = 'No version change observed. Finish in the terminal, then Check everything.'; renderMaintenance(); }
      };
      if (!options.batch) setTimeout(() => poll(11),10_000);
    }
  } catch (error) {
    clearTimeout(deadline);
    if (receipt.status === 'launch_requested') { showToast('Launch request accepted, but this page could not refresh. Check the terminal, then refresh the page.'); return receipt; }
    // A lost response does not prove no terminal was launched; do not invite blind retries.
    const refused = error.action_receipt?.provider === provider && error.action_receipt?.action === action && error.action_receipt?.status === 'launch_failed';
    receipt.status = error.status === 409 || error.status === 400 || error.status === 403 ? 'blocked' : refused ? 'launch_failed' : 'launch_unconfirmed';
    const reason = error.action_receipt?.provider === provider && error.action_receipt?.action === action ? error.action_receipt.reason : null;
    if (Object.hasOwn(ACTION_REASONS, reason)) receipt.reason = reason;
    else if (error.action_reason === 'private_session') receipt.reason = 'private_session';
    if (['login','update'].includes(action) && receipt.status === 'launch_unconfirmed' && liveResults.get(provider)?.status === 'success') liveResults.delete(provider);
    const refreshed = renderActionViews();
    showToast((ACTION_REASONS[receipt.reason] || ACTION_LABELS[receipt.status]) + (refreshed ? '' : ' This page could not refresh. Reload it before another action.'));
  }
  return receipt;
}

// One verification per provider at a time. The entry in runningTests is the
// job's identity: a second click reuses it, a governor change clears it, and
// an answer arriving for an entry that is no longer current is dropped rather
// than written over whatever owns the card now.
async function runTest(provider, notify = true, destination = {}) {
  const signInReceipt = actionReceipts.get(provider);
  const inFlight = runningTests.get(provider);
  if (inFlight) return inFlight.promise;
  const entry = { startedAt: Date.now() };
  runningTests.set(provider, entry);
  const current = () => runningTests.get(provider) === entry;
  const settle = (value, message) => {
    if (!current()) return { status: "cancelled" };
    runningTests.delete(provider);
    liveResults.set(provider, value);
    if (signInReceipt?.action === 'login' && actionReceipts.get(provider) === signInReceipt &&
        value.result?.route_status === 'authentication_required') signInReceipt.needsSignIn = true;
    render();
    if (notify && message) showToast(message);
    return value;
  };
  entry.promise = verify();
  return entry.promise;

  async function verify() {
    liveResults.set(provider, { status: "running", startedAt: entry.startedAt });
    render();
    try {
      const job = await api("/api/test", { method: "POST", signal: AbortSignal.timeout(20000), body: JSON.stringify({ provider, governor: governorSelect.value, ...destination }) });
      const waitMs = Number.isSafeInteger(job.timeout_ms) && job.timeout_ms <= 3_660_000
        ? Math.max(TEST_DEADLINE_MS, job.timeout_ms + 60_000) : TEST_DEADLINE_MS;
      const deadline = Date.now() + waitMs;
      // Sequential polling: the next request goes out only after the previous
      // one answered, so a slow answer can neither overlap the next poll nor
      // land after the job settled. The deadline ends a job the server never
      // reports on in a visible failed state.
      while (current()) {
        await sleep(TEST_POLL_MS);
        if (!current()) break;
        const state = await api(`/api/job/${job.id}`, {signal: AbortSignal.timeout(20000)});
        if (!current()) break;
        if (state.status === 'running') {
          liveResults.set(provider, {status:'running', startedAt:entry.startedAt, phase:state.phase, received_output:state.received_output});
          const line = document.querySelector(`[data-check-progress="${provider}"]`);
          if (line) line.textContent = routeCopy({agent:provider}, 'testing');
        }
        if (state.status !== "running") {
          const live = current();
          const value = settle(state, state.status === "success" ? `${providerLabel(provider)} passed the synthetic check.` : `${providerLabel(provider)}: ${state.result?.route_status || "check failed"}. See the card for details.`);
          if (live) loadUsage(); // every verification is a sealed report; show what its CLI reported
          return value;
        }
        if (Date.now() >= deadline) {
          return settle({ status: "failed", error: "timeout", result: { route_status: "timeout", detail: `No result after ${Math.round(waitMs / 60_000)} minutes. The check may still be finishing on this computer; retry once it has settled.` } }, `${providerLabel(provider)}: the check timed out.`);
        }
      }
      return { status: "cancelled" };
    } catch (error) {
      const detail = error.name === 'TimeoutError' || error.name === 'AbortError'
        ? 'The local dashboard stopped answering. The review may still finish. Check the private ledger before starting another check.'
        : error.status === 403 ? 'The dashboard session expired. Reopen Setup Center from the shortcut.'
        : error.status === 404 ? 'This dashboard no longer has the running check. Check the private ledger for its result.'
        : error.status === 409 ? 'Another check is running or the saved reviewer changed. Refresh the dashboard before verifying again.'
        : error.status === 429 ? 'Setup Center is busy. Wait for the current checks to finish.'
        : 'Could not get the verification result from the local dashboard. Check the private ledger before trying again.';
      return settle({ status:'failed', result:{route_status:'unconfirmed', detail} }, detail);
    }
  }
}

async function runQuickSetup() {
  if (quickSetupRunning) return;
  quickSetupRunning = true;
  quickSetupButton.disabled = true;
  render();
  try {
    await refresh();
    await loadMaintenance(false);
    // A card already being verified is not eligible: its running job owns it. Nor is a CLI known not
    // to work with its configured model (1.17.1 R1): the card says so, and a verification would spend
    // allowance on that failure. The state the card shows decides, whatever the readiness flag says.
    const eligible = reviewerRoutes().filter((route) => route.ready && !["ready", "testing", "update"].includes(routeState(route)));
    if (!eligible.length) {
      showToast("No additional reviewer sessions are ready to verify. Check the provider cards for the next step.");
      return;
    }
    let passed = 0;
    quickProgress = {total:eligible.length,completed:0,current:''};
    for (const route of eligible) {
      quickProgress.current = `Verifying ${providerLabel(route.agent)}…`; renderOperation();
      const result = await runTest(route.agent, false);
      quickProgress.completed += 1; renderOperation();
      if (result.status === "success") passed += 1;
    }
    showToast(`Quick Setup finished: ${passed} of ${eligible.length} connection${eligible.length === 1 ? "" : "s"} verified.`);
  } finally {
    quickSetupRunning = false;
    quickProgress = null;
    quickSetupButton.disabled = false;
    render();
  }
}

// --- Usage panel (1.16 E1) --------------------------------------------------------
// Renders rollupUsage rows from the server. A route that reported nothing shows
// "0 of n reported", never a zero: absence of data is not a measurement.
function providerLabel(agent) {
  return session?.providers?.[agent]?.label || agent;
}

function reportedCell(count, total, value) {
  if (!count) return `<span class="not-reported">not reported</span><small>0 of ${escapeHtml(total)} reported</small>`;
  return `${escapeHtml(value)}<small>${escapeHtml(count)} of ${escapeHtml(total)} reported</small>`;
}

function renderUsage() {
  if (!usage) return;
  const rows = Array.isArray(usage.rows) ? usage.rows : [];
  const coverage = usage.coverage || {};
  if (!rows.length) {
    usageSummary.textContent = usage.note || "No usage recorded yet.";
    usageTable.innerHTML = `<p class="environment-note">${escapeHtml(usage.note || "No usage recorded yet.")}</p>`;
    return;
  }
  const scope = coverage.reports_available > coverage.reports_scanned ? ` (newest ${coverage.limit} of ${coverage.reports_available} reports)` : "";
  usageSummary.textContent = `${coverage.reviews} completed review${coverage.reviews === 1 ? "" : "s"} across ${coverage.reports_scanned} report${coverage.reports_scanned === 1 ? "" : "s"}${scope}; ${coverage.reports_with_usage} report${coverage.reports_with_usage === 1 ? "" : "s"} carr${coverage.reports_with_usage === 1 ? "ies" : "y"} CLI-reported usage.`;
  const costPerFinding = (row) => {
    if (row.cost_per_accepted_finding === null || row.cost_per_accepted_finding === undefined) return '<span class="not-reported">not reported</span>';
    if (typeof row.cost_per_accepted_finding === "string") return `${escapeHtml(row.cost_per_accepted_finding)}<small>total $${Number(row.total_cost_usd).toFixed(4)} beside it</small>`;
    return `$${Number(row.cost_per_accepted_finding).toFixed(4)}<small>as reported by the CLI</small>`;
  };
  usageTable.innerHTML = `<table class="momm-table cli-table usage-rows"><thead><tr><th>Route</th><th>Reviews</th><th>Median total tokens</th><th>Total cost (USD, as reported)</th><th>Cost per accepted finding</th></tr></thead><tbody>${rows.map((row) => `<tr>
    <th scope="row">${escapeHtml(providerLabel(row.agent))}</th>
    <td>${escapeHtml(row.reviews)}</td>
    <td>${reportedCell(row.tokens_reported, row.reviews, row.median_total_tokens === null ? "—" : Number(row.median_total_tokens).toLocaleString())}</td>
    <td>${reportedCell(row.cost_reported, row.reviews, row.total_cost_usd === null ? "—" : `$${Number(row.total_cost_usd).toFixed(4)}`)}</td>
    <td>${costPerFinding(row)}</td></tr>`).join("")}</tbody></table>${usage.note ? `<p class="environment-note">${escapeHtml(usage.note)}</p>` : ""}`;
}

async function loadUsage() {
  try {
    usage = await api("/api/usage");
    renderUsage();
  } catch (error) {
    usageSummary.textContent = "Usage could not be read from the local reports.";
    showToast(error.message);
  }
}

// --- Standing guidance editor (1.16 E3/E4) -------------------------------------------
// Edits the project file only. The save carries the sha256 the editor loaded so
// a concurrent change on disk is refused (409) instead of overwritten; the
// server validates block and route budgets before any byte is written.
const GUIDANCE_PER_BLOCK = 2000;
const GUIDANCE_PER_ROUTE = 6000;

function guidanceBlocks() {
  const routes = guidance?.routes || ["codex", "claude", "gemini", "antigravity", "copilot", "grok"];
  return [
    { key: "governor", label: "Governor", hint: "Standing instructions for the agent driving the review. Shown at the top of --pretty output and kept in the private sidecar; never written to the report." },
    { key: "*", label: "All reviewers", hint: "Appended to every reviewer prompt for this project, after any user-level guidance." },
    ...routes.map((route) => ({ key: route, label: providerLabel(route), hint: `Appended after the shared block, for ${providerLabel(route)} only.`, route })),
  ];
}

function loadedBlock(source, key) {
  if (!source) return "";
  const value = key === "governor" ? source.governor : source.reviewers?.[key];
  return typeof value === "string" ? value : "";
}

// Layers that stay fixed while editing here: user-level "*" and route blocks and
// the project's .reviewrules. Project blocks are replaced by the draft.
function fixedLayers(route) {
  return (guidance?.effective?.[route]?.layers || []).filter((layer) => layer.name !== "persona" && (!layer.name.startsWith("project:") || layer.name === "project:.reviewrules"));
}

function routeTotal(route, draft) {
  const blocks = [...fixedLayers(route).map((layer) => layer.chars), ...["*", route].map((key) => draft[key]).filter((text) => typeof text === "string" && text.trim()).map((text) => text.length)];
  return blocks.reduce((sum, chars) => sum + chars, 0) + Math.max(0, blocks.length - 1) * 2;
}

function draftValues() {
  const values = {};
  for (const area of guidanceEditor.querySelectorAll?.("[data-guidance]") || []) values[area.dataset.guidance] = area.value;
  return values;
}

// Empty blocks are omitted so the file only holds what the user wrote.
function draftGuidance() {
  const values = draftValues();
  const out = {};
  if (values.governor?.trim()) out.governor = values.governor;
  const reviewers = Object.fromEntries(Object.entries(values).filter(([key, text]) => key !== "governor" && text.trim()));
  if (Object.keys(reviewers).length) out.reviewers = reviewers;
  return out;
}

function updateGuidanceCounters() {
  if (!guidance) return;
  const values = draftValues();
  let over = false;
  for (const block of guidanceBlocks()) {
    const length = (values[block.key] || "").length;
    const counter = guidanceEditor.querySelector?.(`[data-count="${block.key}"]`);
    if (counter) { counter.textContent = `${length.toLocaleString()} / ${GUIDANCE_PER_BLOCK}`; counter.classList.toggle("over", length > GUIDANCE_PER_BLOCK); }
    if (length > GUIDANCE_PER_BLOCK) over = true;
    if (block.route) {
      const total = routeTotal(block.route, values);
      const totalNode = guidanceEditor.querySelector?.(`[data-total="${block.key}"]`);
      if (totalNode) { totalNode.textContent = `route total ${total.toLocaleString()} / ${GUIDANCE_PER_ROUTE}`; totalNode.classList.toggle("over", total > GUIDANCE_PER_ROUTE); }
      if (total > GUIDANCE_PER_ROUTE) over = true;
    }
  }
  guidanceSaveButton.disabled = over || guidanceSaving;
  guidanceSaveButton.title = over ? "A block or a route stack is over its cap; trim it to save." : "";
}

function renderGuidancePreview() {
  if (!guidance) return;
  const routes = guidance.routes || [];
  if (guidancePreviewRoute.options && guidancePreviewRoute.options.length !== routes.length) {
    guidancePreviewRoute.innerHTML = routes.map((route) => `<option value="${escapeHtml(route)}">${escapeHtml(providerLabel(route))}</option>`).join("");
  }
  const route = routes.includes(guidancePreviewRoute.value) ? guidancePreviewRoute.value : routes[0];
  // A guidance preview, not the effective prompt: the server builds it with a
  // contract stub and no persona, and says so in guidance_preview_note.
  guidancePreview.textContent = guidance.resolve_error ? `Preview unavailable: ${guidance.resolve_error}` : guidance.guidance_preview?.[route] || "";
  if (guidancePreviewNote) guidancePreviewNote.textContent = `This preview ${guidance.guidance_preview_note || "shows the resolved guidance layers in position; the built-in contract and persona text are not rendered here"}. The artifact is a placeholder, never source.`;
}

// `keep` holds the editor's current text when it moved on while a save was in
// flight: the blocks are rebuilt from the loaded state, then that text is put
// back so nothing typed during the save is lost.
function renderGuidance({ keep = null } = {}) {
  if (!guidance) return;
  const project = guidance.project, user = guidance.user;
  const state = guidance.project_error ? `Project file unreadable: ${guidance.project_error}`
    : !project ? "No project guidance yet. Blocks you save here are written to .momm/guidance.json and trusted."
    : guidance.trusted ? "Project guidance loaded and trusted for this project."
    : "Project guidance is on disk but NOT trusted: runs ignore it until you save it here or trust its hash with the CLI.";
  guidanceSummary.textContent = `${state}${guidance.notices?.length ? ` · ${guidance.notices.length} notice${guidance.notices.length === 1 ? "" : "s"} from the resolver.` : ""}${keep ? " · Text typed during the save is still here, unsaved." : ""}`;
  guidanceEditor.innerHTML = guidanceBlocks().map((block) => `
    <article class="guidance-block" data-block="${escapeHtml(block.key)}">
      <label>
        <span class="guidance-label">${escapeHtml(block.label)}<small>${escapeHtml(block.hint)}</small></span>
        <textarea data-guidance="${escapeHtml(block.key)}" rows="4" spellcheck="false" aria-label="${escapeHtml(block.label)} guidance">${escapeHtml(loadedBlock(project, block.key))}</textarea>
      </label>
      <div class="guidance-meter"><small data-count="${escapeHtml(block.key)}"></small>${block.route ? `<small data-total="${escapeHtml(block.key)}" title="Includes the user-level layers and .reviewrules below plus the shared block"></small>` : ""}</div>
    </article>`).join("");
  if (keep) for (const area of guidanceEditor.querySelectorAll?.("[data-guidance]") || []) if (typeof keep[area.dataset.guidance] === "string") area.value = keep[area.dataset.guidance];
  const userBlocks = guidanceBlocks().map((block) => [block, loadedBlock(user, block.key)]).filter(([, text]) => text);
  guidanceUserCount.textContent = guidance.user_error ? "unreadable" : userBlocks.length ? `${userBlocks.length} block${userBlocks.length === 1 ? "" : "s"}` : "none";
  guidanceUser.innerHTML = guidance.user_error ? `<p class="environment-note">${escapeHtml(guidance.user_error)}</p>`
    : userBlocks.length ? userBlocks.map(([block, text]) => `<section class="diagnostic-block"><h4>${escapeHtml(block.label)}</h4><pre class="guidance-readonly">${escapeHtml(text)}</pre></section>`).join("")
    : `<p class="environment-note">No user-level guidance file. Create ${escapeHtml(guidance.user_file)} by hand to apply text to every project; this page never writes outside the project.</p>`;
  const problems = [guidance.project_error, guidance.resolve_error, ...(guidance.notices || [])].filter(Boolean);
  guidanceError.hidden = !problems.length;
  guidanceError.textContent = problems.join(" · ");
  renderGuidancePreview();
  updateGuidanceCounters();
}

async function loadGuidance() {
  try {
    guidance = await api("/api/guidance");
    renderGuidance();
  } catch (error) {
    guidanceSummary.textContent = "Guidance could not be loaded.";
    showToast(error.message);
  }
}

async function saveGuidanceDraft() {
  if (!guidance || guidanceSaving) return;
  const submitted = draftValues();
  const draft = draftGuidance();
  const blocks = [...(draft.governor ? ["governor"] : []), ...Object.keys(draft.reviewers || {})];
  const summary = blocks.length ? blocks.map((key) => `${key === "governor" ? "Governor" : key === "*" ? "All reviewers" : providerLabel(key)} (${(key === "governor" ? draft.governor : draft.reviewers[key]).length} chars)`).join("\n") : "(no blocks: the file becomes an empty object)";
  if (!window.confirm(`Write this project's guidance file and trust exactly those bytes?\n\n${guidance.file}\n\n${summary}\n\nReviewer blocks are sent to the reviewer CLIs you select for a run in this project.`)) return;
  guidanceSaving = true;
  updateGuidanceCounters();
  try {
    guidance = await api("/api/guidance", { method: "POST", body: JSON.stringify({ expected_sha256: guidance.project_sha256, guidance: draft }) });
    // Text typed while the POST was in flight stays in the editor as an unsaved
    // change; the response refreshes the loaded sha, trust and preview only.
    const typed = draftValues();
    const edited = JSON.stringify(typed) !== JSON.stringify(submitted);
    renderGuidance(edited ? { keep: typed } : {});
    showToast(edited ? "Guidance saved and trusted. Text typed during the save is still in the editor, unsaved." : "Guidance saved and trusted for this project.");
  } catch (error) {
    guidanceError.textContent = error.message;
    guidanceError.hidden = false;
    showToast(error.message);
  } finally {
    guidanceSaving = false;
    updateGuidanceCounters();
  }
}

// --- Automatic updates card (1.16 E6) --------------------------------------------------
// Off by default. Every mutation goes to /api/update-clock; the timer buttons
// echo the exact OS command back so the server can refuse a stale page.
function sourceLabel(name) {
  if (name === "skill") return "MOMM skill";
  if (name === "models") return "Model lists";
  return name.startsWith("cli:") ? `${providerLabel(name.slice(4))} CLI` : name;
}

function formatWhen(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString([], { dateStyle: "short", timeStyle: "short" });
}

function formatInterval(ms) {
  if (!Number.isFinite(ms)) return "—";
  return ms >= 3_600_000 ? `${Math.round(ms / 360_000) / 10} h` : `${Math.round(ms / 60_000)} min`;
}

function updateCell(row) {
  if (row.kind === "models") return row.new_models && Object.values(row.new_models).some((list) => list.length) ? miniStatus("update_available") : miniStatus("current");
  if (row.update_available === true) return `${miniStatus("update_available")}${row.needs_protocol_acceptance ? '<small>Protocol changed: needs acceptance</small>' : ""}`;
  if (row.update_available === false) return miniStatus("current");
  return miniStatus("unknown");
}

// The outcome of the last apply pass, event-driven or from Apply now: counts,
// then one line per applied CLI with the re-read version and the containment
// probe verdict. Only a passing probe reads "ready"; fail, unavailable and a
// probe that could not run read "updated, containment not verified". While the
// switch is off the note says the event checked and applied nothing.
function applyOutcome(activity, enabled) {
  const last = activity.last_apply;
  if (!last) return `<p class="environment-note">No update has been applied from this Setup Center yet${enabled ? "; the next check event (opening this page, Check everything, Check now, the timer) applies what it finds" : ""}.</p>`;
  const when = `Last event ${escapeHtml(last.event || "—")} ${escapeHtml(formatWhen(last.at))}`;
  if (!last.enabled) return `<p class="environment-note">${when}: ${escapeHtml(last.note || "automatic updates are off: checked only, nothing applied")}.</p>`;
  const rows = (last.rows || []).map((row) => `<li data-apply-row="${escapeHtml(row.name)}"><strong>${escapeHtml(sourceLabel(row.name))}</strong> ${escapeHtml(row.from || "?")} → ${escapeHtml(row.version || row.to || "version unknown")}${row.probe_verdict ? ` · probe ${escapeHtml(row.probe_verdict)}` : ""} · ${escapeHtml(row.verification || "")}${row.ready === true ? " · ready" : ""}</li>`);
  const failures = (last.failures || []).map((item) => `<li data-apply-row="${escapeHtml(item.name)}"><strong>${escapeHtml(sourceLabel(item.name))}</strong> failed: ${escapeHtml(item.reason || "unknown")}</li>`);
  return `<p class="environment-note">${when}: applied ${Number(last.applied) || 0} / skipped ${Number(last.skipped) || 0} / failed ${Number(last.failed) || 0}${last.skipped_reason ? ` (${escapeHtml(last.skipped_reason)})` : ""}.</p>${rows.length || failures.length ? `<ul class="environment-note">${rows.join("")}${failures.join("")}</ul>` : ""}`;
}

function renderUpdateClock() {
  const card = document.querySelector("#update-clock-card");
  if (!card) return;
  if (!clockState) {
    card.innerHTML = `<div class="health-card-head"><div><h3>Automatic updates</h3><span class="health-count">Off by default</span></div></div><p class="environment-note">${escapeHtml(clockError || "Loading the update clock…")}</p>`;
    return;
  }
  const auto = clockState.auto_update || {};
  const toggle = (key, label, hint) => `<label class="switch${!auto.enabled && key !== "enabled" ? " dim" : ""}"><input type="checkbox" data-clock-setting="${key}" ${auto[key] ? "checked" : ""} ${key !== "enabled" && !auto.enabled ? "disabled" : ""}><span>${escapeHtml(label)}<small>${escapeHtml(hint)}</small></span></label>`;
  const rows = (clockState.sources || []).map((row) => `<tr>
    <th scope="row">${escapeHtml(sourceLabel(row.name))}${row.status === "unknown" ? "<small>No check-only command</small>" : ""}</th>
    <td>${escapeHtml(row.installed || "—")}</td>
    <td>${escapeHtml(row.latest || "—")}</td>
    <td>${updateCell(row)}</td>
    <td>${escapeHtml(formatWhen(row.last_checked_at))}</td>
    <td>${escapeHtml(formatWhen(row.next_due_at))}</td>
    <td>${escapeHtml(formatInterval(row.interval_ms))}</td>
    <td class="clock-error">${escapeHtml(row.last_error || "—")}</td></tr>`).join("");
  const timer = clockState.timer || {};
  const activity = clockState.activity || {};
  card.innerHTML = `
    <div class="health-card-head"><div><h3>Automatic updates</h3><span class="health-count">${auto.enabled ? "On: signed skill updater and official CLI commands only" : "Off by default; nothing is installed without you"}</span></div>
      <div class="skill-actions"><button class="mini-button" data-clock-action="check" ${activity.running ? "disabled" : ""}>${activity.running ? "Checking…" : "Check now"}</button>${auto.enabled ? '<button class="mini-button" data-clock-action="apply">Apply now…</button>' : ""}</div></div>
    <div class="switch-row">
      ${toggle("enabled", "Automatic updates", "Master switch. Applies only through the signed updater and each CLI's official command.")}
      ${toggle("skill", "Skill", "MOMM itself, after a successful signed dry run.")}
      ${toggle("clis", "CLIs", "Reviewer CLIs with a fixed official command; package-manager installs are skipped.")}
      ${toggle("models", "Models", "Record new model names only; configured models never change.")}
      ${toggle("accept_protocol", "Accept protocol changes", "Let a skill update that changes the review protocol apply without you.")}
    </div>
    ${clockError ? `<p class="environment-note clock-error" role="status">The update clock could not be refreshed: ${escapeHtml(clockError)}. The table below is the last state this page read.</p>` : ""}
    <div class="cli-table-scroll"><table class="momm-table cli-table clock-table"><thead><tr><th>Source</th><th>Installed</th><th>Latest</th><th>Update</th><th>Last checked</th><th>Next due</th><th>Interval</th><th>Last error</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="environment-note">Estimated ${escapeHtml(clockState.overhead_estimate_per_day ?? "—")} conditional request${clockState.overhead_estimate_per_day === 1 ? "" : "s"} per day at the current intervals. Checks run only on events (review start or finish, opening this page, Check everything, the timer below); nothing polls.${activity.last_finished_at ? ` Last check ${escapeHtml(formatWhen(activity.last_finished_at))} (${escapeHtml(activity.last_event || "—")}${activity.last_result?.skipped_reason ? `, ${escapeHtml(activity.last_result.skipped_reason)}` : ""}).` : ""}${activity.last_error ? ` Last error: ${escapeHtml(activity.last_error)}.` : ""}</p>
    <p class="environment-note">When this switch is on, every check event also applies what it found, and each updated CLI is then probed for containment: MOMM sends one synthetic sentence and one synthetic 20-line diff per updated CLI to that CLI's provider, never project content. The re-read version and the probe verdict are shown below; a route whose probe failed or could not run is listed as updated, containment not verified, and is not ready.</p>
    ${activity.last_error && !activity.running ? `<p class="environment-note clock-error" role="status">Last check or apply failed: ${escapeHtml(activity.last_error)}</p>` : ""}
    ${applyOutcome(activity, auto.enabled)}
    <div class="timer-row">
      <div><strong>Timer</strong><small>Runs the clock every 6 hours when no MOMM process is open. Registered only with your confirmation of the exact command.</small><code>${escapeHtml(timer.install || "")}</code></div>
      <div class="skill-actions"><button class="mini-button" data-timer-action="install">Install…</button><button class="mini-button" data-timer-action="remove">Remove…</button></div>
    </div>`;
  if (activity.running && !clockPoll) clockPoll = setTimeout(() => { clockPoll = null; loadUpdateClock(); }, 4000);
}

// A GET snapshot is as old as its request; a POST answer is as new as its
// arrival (an apply can run for minutes while polls come and go). A poll takes
// its ticket when it leaves, a POST when it lands, and a poll older than what
// the card already shows (overtaken by a POST or a later poll) is dropped.
let clockTicket = 0, clockShown = 0;
async function loadUpdateClock() {
  const ticket = ++clockTicket;
  try {
    const value = await api("/api/update-clock");
    if (ticket < clockShown) return;
    clockShown = ticket;
    clockState = value;
    clockError = null;
  } catch (error) { if (ticket < clockShown) return; clockError = error.message; }
  renderUpdateClock();
}

async function clockPost(body) {
  const value = await api("/api/update-clock", { method: "POST", body: JSON.stringify(body) });
  clockShown = ++clockTicket;
  clockState = value;
  clockError = null;
  renderUpdateClock();
  return value;
}

async function setClockSetting(key, checked) {
  if (key === "enabled" && checked && !window.confirm("Turn on automatic updates?\n\nMOMM will apply only through its signed updater (after a successful dry run) and each reviewer CLI's official update command, and only for the sources ticked below. Updates apply on the next check event (opening this page, Check everything, Check now, the timer).\n\nAfter each CLI update, a containment probe sends one synthetic sentence and one synthetic 20-line diff to that CLI's provider (never project content) and records the verdict; a CLI whose probe fails is shown as updated but not verified.\n\nYou can turn this off at any time.")) { renderUpdateClock(); return; }
  try {
    await clockPost({ op: "set", patch: { auto_update: { [key]: checked } } });
    showToast(key === "enabled" ? (checked ? "Automatic updates on." : "Automatic updates off.") : "Setting saved.");
  } catch (error) { showToast(error.message); renderUpdateClock(); }
}

async function clockAction(action) {
  try {
    if (action === "check") {
      const value = await clockPost({ op: "trigger", event: "setup.check" });
      const applied = value.result?.apply?.applied?.length || 0;
      // A failed check answers with result:null and the reason in activity.last_error;
      // only a result that says so was skipped.
      if (!value.result) { showToast(`Check failed: ${value.activity?.last_error || "the update clock reported no result"}.`); return; }
      showToast(`${value.result?.ran ? `Checked ${value.result.results.length} source${value.result.results.length === 1 ? "" : "s"}.` : `Check skipped: ${value.result?.skipped_reason || "another check is running"}.`}${applied ? ` Applied ${applied} update${applied === 1 ? "" : "s"}; see the card for each probe verdict.` : ""}`);
      if (applied) loadMaintenance(true);
    } else if (action === "apply") {
      if (!window.confirm("Apply available updates now through the signed updater and the official CLI commands, for the sources ticked above?")) return;
      const value = await clockPost({ op: "apply" });
      const unverified = (value.applied || []).filter((row) => row.ready === false).length;
      showToast(value.applied?.length ? `Applied ${value.applied.length} update${value.applied.length === 1 ? "" : "s"}${unverified ? `; ${unverified} updated, containment not verified` : ""}.` : value.notices?.length ? value.notices.join(" · ") : `Nothing applied: ${value.skipped?.[0]?.reason || "nothing due"}.`);
      loadMaintenance(true);
    }
  } catch (error) { showToast(error.message); }
}

async function timerAction(action) {
  const command = clockState?.timer?.[action];
  if (!command) { showToast("The timer command is not available yet. Refresh the update clock first."); return; }
  if (!window.confirm(`${action === "install" ? "Register" : "Remove"} the MOMM update timer with this exact command?\n\n${command}`)) return;
  try {
    await clockPost({ op: "timer", action, confirm: true, expected_command: command });
    showToast(action === "install" ? "Timer registered." : "Timer removed.");
  } catch (error) { showToast(error.message); }
}

// --- Batch CLI update (1.16 E6) -----------------------------------------------------------
// Same server path and same exact-command confirmation as the single buttons,
// Batch selection is a UI rule. The server checks each individual provider,
// action and exact command. Native updates remain available separately.
function isBatchable(item) {
  return Boolean(item?.installed === true && item.status === 'update_available' && item.current && item.latest && item.update_command && item.agent !== 'antigravity');
}

// Drop ticks when a refreshed row no longer has both versions and a confirmed,
// supported update eligible for batch execution.
function pruneBatchSelection() {
  for (const agent of [...batchSelected]) {
    if (!isBatchable(maintenance?.cli_updates?.find?.((item) => item.agent === agent))) batchSelected.delete(agent);
  }
}

function selectedBatch() {
  pruneBatchSelection();
  return [...batchSelected];
}

function toggleBatch(agent, checked) {
  if (checked && isBatchable(maintenance?.cli_updates?.find?.((item) => item.agent === agent))) batchSelected.add(agent);
  else batchSelected.delete(agent);
  updateBatchButton();
}

function updateBatchButton() {
  const button = document.querySelector("#batch-update");
  const count = selectedBatch().length;
  if (button) {
    button.disabled = batchRunning || !count;
    button.textContent = batchRunning ? "Updating…" : count ? `Update ${count} selected…` : "Update selected…";
  }
  if (standardSnapshot && !standardNeedsCheck) renderStandardInstall();
  const available = availableUpdates().length;
  const availability = document.querySelector('#batch-availability');
  if (availability) availability.textContent = !available && !batchRunning ? 'No confirmed updates can be started together. Check the Installed, Latest checked and Status columns for each CLI.' : '';
  for (const selector of ['#update-all','#update-all-top']) {
    const all = document.querySelector(selector);
    if (!all) continue;
    all.disabled = batchRunning || !available;
    all.textContent = batchRunning ? 'Update in progress…' : available ? `Update all available CLIs (${available})…` : 'Update all available CLIs…';
  }
}

function availableUpdates() {
  return (maintenance?.cli_updates || []).filter(item=>isBatchable(item)
    && !runningTests.has(item.agent)
    && !['launching','launch_unconfirmed'].includes(actionReceipts.get(item.agent)?.status)
    && !(actionReceipts.get(item.agent)?.status==='launch_requested' && actionReceipts.get(item.agent)?.action==='update' && updateAttempts.get(item.agent)?.observed!==true)
    && !(updateAttempts.get(item.agent)?.observed === false));
}

async function runAllUpdates() {
  return runBatchUpdate(availableUpdates().map(item=>item.agent));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForVersionChange(provider, before, row) {
  const deadline = Date.now() + 120_000;
  for (let number = 1; Date.now() < deadline; number++) {
    await sleep(Math.min(number === 1 ? 5000 : 10000, deadline - Date.now()));
    if (Date.now() >= deadline) break;
    row.detail = 'Checking the installed version (check ' + number + ')…';
    renderOperation();
    const controller = new AbortController();
    // Leave room for the server's 30-second Windows Gemini check to return.
    const versionCheckBudget = session.platform === 'win32' && provider === 'gemini' ? 35_000 : 20_000;
    const timer = setTimeout(() => controller.abort(), Math.min(versionCheckBudget, deadline - Date.now()));
    try {
      const result = await api('/api/cli-version?provider=' + encodeURIComponent(provider), {signal:controller.signal});
      if (result.provider !== provider || !result.version) {
        row.detail = 'Check ' + number + ' could not read the version. Check the updater terminal for a prompt.';
      } else if (before && result.version !== before) {
        return result.version;
      } else {
        row.detail = 'Check ' + number + ' detected ' + result.version + '. Waiting to check again. See the updater terminal for output.';
      }
    } catch (error) {
      if (error.status === 403) { row.detail = 'The dashboard session expired. Reopen Setup Center before checking the version.'; return null; }
      row.detail = 'Check ' + number + ' could not reach the version checker. Check the updater terminal while MOMM retries discovery.';
    } finally { clearTimeout(timer); }
    renderOperation();
  }
  return null;
}

async function runBatchUpdate(agents = null, { guided = false } = {}) {
  if (standardPending || standardSnapshot?.status === "running") { showToast("Wait for reviewer installation to finish."); return 'busy'; }
  if (batchRunning) return 'busy';
  if (!maintenance) return 'empty';
  const selected = (agents || selectedBatch()).map((agent) => maintenance.cli_updates.find((item) => item.agent === agent)).filter(Boolean);
  const runnable = selected.filter(isBatchable).map(item=>({...item}));
  const refused = selected.filter(item=>!isBatchable(item));
  if (!runnable.length) { showToast("No selected CLI has a confirmed update available for batch installation. Check the CLI versions and update guides."); return 'empty'; }
  const list = runnable.map((item) => `${providerLabel(item.agent)}: ${item.update_command}`).join("\n");
  if (confirmationPending) return 'busy';
  if (!await confirmSetupAction(`Open a visible terminal for each of these ${runnable.length} update command${runnable.length === 1 ? "" : "s"}, one after another, re-checking the detected version after each?\n\n${list}${refused.length ? `\n\nSkipped (no confirmed batch update): ${refused.map((item) => providerLabel(item.agent)).join(", ")}` : ""}`)) return 'cancelled';
  if (batchRunning || standardPending || standardSnapshot?.status === 'running') return 'busy';
  batchRunning = true;
  batchProgress = {total:runnable.length, processed:0, confirmed:0, started:Date.now(), phase:'Starting confirmed commands.',
    rows:runnable.map(item=>({agent:item.agent,detail:'Queued'}))};
  if (guided) standardBatchProgress = batchProgress;
  const ticker = setInterval(renderOperation, 1000);
  updateBatchButton();
  renderOperation();
  const outcomes = [], completedAgents = [];
  try {
    for (const item of runnable) {
      const before = item.current;
      const row = batchProgress.rows[batchProgress.processed];
      if (!before) {
        row.detail = 'Starting version unavailable. Choose Check everything before updating this CLI.';
        batchProgress.phase = 'Stopped: the starting version could not be verified.';
        break;
      }
      row.detail = 'Requesting the updater terminal…';
      batchProgress.phase = `Requesting ${providerLabel(item.agent)} update…`; renderOperation();
      const receipt = await launchAction(item.agent,'update',{batch:true,expectedCommand:item.update_command});
      if (receipt?.status === 'launch_requested') {
        const attempt = updateAttempts.get(item.agent);
        if (!attempt) { row.detail='Launch accepted. Check the updater terminal and recheck the installed version.'; batchProgress.processed += 1; batchProgress.phase='Stopped: launch accepted but version tracking is unavailable. Remaining commands were not launched.'; outcomes.push(`${providerLabel(item.agent)}: accepted, tracking unavailable`); break; }
        row.detail = `Launch accepted. Waiting for the first version check (installed: ${before || "unknown"}).`;
        batchProgress.phase = `Watching ${providerLabel(item.agent)} for a version change.`;
        renderMaintenance(); renderOperation();
        const after = await waitForVersionChange(item.agent, before, row);
        attempt.observed = Boolean(after); if (after) completedAgents.push(item.agent);
        attempt.message = after ? `Detected ${before || "unknown"} → ${after}. Verify connection again.` : "No version change observed. Finish in the terminal, then Check everything.";
        row.detail = after ? before + ' → ' + after + '. Version change verified.' : row.detail + ' Version change unconfirmed. Finish or inspect the updater terminal, then choose Check everything.';
        if (after) {
          batchProgress.confirmed++;
          const current = maintenance.cli_updates.find(entry => entry.agent === item.agent);
          if (current) { current.current = after; current.status = after === current.latest ? 'current' : 'unknown'; }
          liveResults.delete(item.agent);
        }
        outcomes.push(`${providerLabel(item.agent)} ${after ? `${before || "?"} → ${after}` : "not verified"}`);
        batchProgress.processed += 1;
        if (!after) { batchProgress.phase = 'Stopped: version change unconfirmed; remaining commands were not launched.'; break; }
      } else {
        row.detail = ACTION_REASONS[receipt?.reason] || ACTION_LABELS[receipt?.status] || 'Action not launched. Check the provider card.';
        outcomes.push(`${providerLabel(item.agent)}: ${ACTION_REASONS[receipt?.reason] || ACTION_LABELS[receipt?.status] || 'not launched'}`);
        batchProgress.processed += 1;
        if (!receipt) { batchProgress.phase='Stopped: action not launched; remaining commands were not launched.'; break; }
        if (['launch_unconfirmed','launching'].includes(receipt.status)) { batchProgress.phase='Stopped: launch unconfirmed; remaining commands were not launched.'; break; }
        if (receipt.status !== 'launch_requested') { batchProgress.phase='Stopped: action was not confirmed; remaining commands were not launched.'; break; }
      }
      renderMaintenance();
    }
    if (batchProgress.processed === batchProgress.total && !batchProgress.phase.startsWith('Stopped')) batchProgress.phase = 'Batch finished. Verify reviewer connections from their cards.';
  } catch {
    batchProgress.phase = 'Stopped: update tracking was interrupted. Check the updater terminal and recheck versions.';
    const row = batchProgress.rows[batchProgress.processed];
    if (row) row.detail = 'Tracking interrupted. Inspect the terminal before retrying.';
  } finally {
    clearInterval(ticker);
    batchProgress.finished = Date.now();
    for (const row of batchProgress.rows) if (row.detail === 'Queued') row.detail = 'Skipped after the batch stopped.';
    batchRunning = false;
    for (const agent of completedAgents) batchSelected.delete(agent);
    renderMaintenance(); render();
  }
  showToast(`Batch action results. ${outcomes.join(" · ")}`);
  return 'ran';
}

// --- Modalities panel (1.16 E7) ----------------------------------------------------------
// Rows are routes, columns are modalities, cells are chips at the four levels with a
// blocker badge; the invocation and evidence sit in the chip's title, the clearing action
// in the badge's. "Probe inputs" sends synthetic files; "Probe generation" confirms with the
// exact disclosure the server will demand back and never sends a blocked cell. The planner
// is pure: it shows the chain the runner WOULD take and the cells that block it.
const CAP_LEVEL_LABEL = { verified: "verified", documented: "documented", "model-only": "model-only", no: "no" };

function capBlockerInfo(route, direction, modality) {
  return (capabilities?.blockers || []).find((b) => b.route === route && b.direction === direction && b.modality === modality) || null;
}

function capCell(route, direction, modality) {
  const cell = capabilities?.routes?.[route]?.[direction]?.[modality];
  if (!cell) return '<td><span class="chip cap-chip cap-no" title="No cell in the registry">—</span></td>';
  const evidence = cell.evidence ? [cell.evidence.help_capture ? `help capture ${cell.evidence.help_capture}` : "", ...(cell.evidence.docs || []).slice(0, 1)].filter(Boolean).join(" · ") : "";
  const title = [
    cell.how ? `Invocation: ${cell.how}` : `Level ${cell.level}: ${capabilities.level_actions?.[cell.level] || "no path"}`,
    cell.requires?.length ? `Requires: ${cell.requires.join(", ")}` : "",
    evidence ? `Evidence: ${evidence}` : "",
    cell.harvest ? `Harvest: ${cell.harvest}` : "",
    cell.source === "overlay" ? `Set by this machine's probe${cell.overlay?.at ? ` on ${formatWhen(cell.overlay.at)}` : ""}${cell.overlay?.expires_at ? `, until ${formatWhen(cell.overlay.expires_at)}` : ""}` : "",
  ].filter(Boolean).join("\n");
  const info = capBlockerInfo(route, direction, modality);
  const badge = cell.blocker ? `<span class="cap-blocker cap-blocker-${escapeHtml(cell.blocker)}" title="${escapeHtml(`${cell.reason ? `${cell.reason}\n` : ""}To clear: ${info?.clearing_action || "see the registry"}`)}">${escapeHtml(cell.blocker)}</span>` : "";
  return `<td><span class="chip cap-chip cap-${escapeHtml(cell.level)}${cell.source === "overlay" ? " cap-probed" : ""}" title="${escapeHtml(title)}">${escapeHtml(CAP_LEVEL_LABEL[cell.level] || cell.level)}</span>${badge}</td>`;
}

function capActions(route) {
  const running = capabilityJobs.has(route) || (capabilities.probes?.running || []).includes(route);
  const gen = capabilities.generation?.[route];
  const blockedGen = (gen?.cells || []).filter((c) => c.blocked);
  const genTitle = !gen?.cells?.length ? "No generative cell at documented or verified on this route" : !gen.open ? `Every generative cell is blocked: ${blockedGen.map((c) => `${c.cell} (${c.blocker})`).join(", ")}` : `Sends ${gen.open} generation request${gen.open === 1 ? "" : "s"} after your consent${blockedGen.length ? `; skips ${blockedGen.map((c) => `${c.cell} (${c.blocker})`).join(", ")}` : ""}`;
  const last = capabilities.probes?.last?.[route];
  const lastText = running ? "Probing… synthetic files only." : last?.at ? `Last probe ${formatWhen(last.at)}: ${last.verdict}${last.summary ? ` (${last.summary.verified} verified, ${last.summary.failed} failed, ${last.summary.blocked} blocked)` : ""}` : "Not probed on this machine yet.";
  return `<td class="cap-actions">
    <button class="mini-button" data-cap-probe="inputs" data-route="${escapeHtml(route)}" ${running ? "disabled" : ""} title="Sends one synthetic PNG, PDF and tone per documented input cell; never project content">Probe inputs</button>
    <button class="mini-button" data-cap-probe="generation" data-route="${escapeHtml(route)}" ${running || !gen?.open ? "disabled" : ""} title="${escapeHtml(genTitle)}">Probe generation…</button>
    <small>${escapeHtml(lastText)}</small></td>`;
}

function pipelinesText() {
  const p = capabilities?.pipelines || {};
  const names = { image_critique: "Image critique", pdf_critique: "PDF critique", audio_critique: "Audio critique", video_critique: "Video critique", image_generation: "Image generation", video_generation: "Video generation" };
  return Object.entries(names).map(([key, label]) => {
    const entry = p[key] || { routes: [], blocked: [] };
    const blocked = (entry.blocked || []).map((b) => `${providerLabel(b.route)} blocked by ${b.blocker}`).join(", ");
    return `${label}: ${entry.routes.length ? entry.routes.map(providerLabel).join(", ") : "none"}${blocked ? ` (${blocked})` : ""}`;
  }).join(" · ");
}

function renderCapabilities() {
  if (!capabilities) return;
  const routes = Object.keys(capabilities.routes || {});
  const inputs = capabilities.input_modalities || ["image", "pdf", "audio", "video", "speech"];
  const outputs = capabilities.output_modalities || ["image_gen", "video_gen", "speech", "code_exec", "web"];
  const blockers = capabilities.blockers || [];
  const overlay = capabilities.overlay || {};
  capabilitiesSummary.textContent = `${routes.length} routes · ${blockers.length} blocker${blockers.length === 1 ? "" : "s"} on this machine${overlay.reprobe ? ` (${overlay.reprobe} to re-probe)` : ""} · baseline captured ${capabilities.captured_at || "—"}${overlay.applied ? ` · ${overlay.applied} cell${overlay.applied === 1 ? "" : "s"} set by this machine's probes` : ""}.`;
  capabilitiesGrid.innerHTML = `<table class="momm-table cli-table cap-table"><thead>
    <tr><th></th><th class="cap-group" colspan="${inputs.length}">Takes in</th><th class="cap-group" colspan="${outputs.length}">Produces</th><th class="cap-group">Probes</th></tr>
    <tr><th>Route</th>${inputs.map((m) => `<th>${escapeHtml(m)}</th>`).join("")}${outputs.map((m) => `<th>${escapeHtml(m.replace("_gen", " gen").replace("_", " "))}</th>`).join("")}<th></th></tr></thead>
    <tbody>${routes.map((route) => `<tr><th scope="row">${escapeHtml(providerLabel(route))}<small>${escapeHtml(capabilities.routes[route].installed_version ? `installed ${capabilities.routes[route].installed_version}` : "not detected")}</small></th>${inputs.map((m) => capCell(route, "input", m)).join("")}${outputs.map((m) => capCell(route, "output", m)).join("")}${capActions(route)}</tr>`).join("")}</tbody></table>`;
  capabilitiesPipelines.textContent = `Potential pipelines (adapter capability, not a readiness check): ${pipelinesText()}. Using a route requires its CLI installation, account login and any required probes; a documented cell is not a successful live test. Chips marked * were set by this machine's probes; a reprobe badge means a recorded result expired or its CLI version or login changed.`;
}

async function loadCapabilities() {
  capabilitiesRefreshButton.disabled = true;
  try {
    capabilities = await api("/api/capabilities");
    renderCapabilities();
  } catch (error) {
    capabilitiesSummary.textContent = `The capability registry could not be read: ${error.message}`;
    capabilitiesGrid.innerHTML = "";
    capabilitiesPipelines.textContent = "";
  } finally { capabilitiesRefreshButton.disabled = false; }
}

// Polls one modality probe job. The route's buttons follow capabilityJobs OR the server's
// probes.running, so every exit here — result, deadline, failed poll — releases this page's
// handle (only if it still owns the route) and then re-reads the matrix: a job the server
// still reports as running keeps the route locked, and a failed poll never leaves the
// buttons disabled for the rest of the session.
async function pollCapabilityJob(route, id) {
  const deadline = Date.now() + 15 * 60_000;
  const owns = () => capabilityJobs.get(route)?.id === id;
  const release = () => { if (owns()) capabilityJobs.delete(route); };
  try {
    for (;;) {
      await sleep(TEST_POLL_MS);
      if (!owns()) return null;
      const state = await api(`/api/job/${id}`);
      if (!owns()) return null;
      if (state.status !== "running") {
        release();
        const s = state.result?.summary;
        showToast(`${providerLabel(route)} modality probe: ${state.result?.verdict || state.status}${s ? ` — ${s.verified} verified, ${s.failed} failed, ${s.blocked} blocked, ${s.skipped} skipped` : ""}${state.result?.detail ? `. ${state.result.detail}` : ""}.`);
        await loadCapabilities();
        return state;
      }
      if (Date.now() > deadline) {
        release();
        showToast(`${providerLabel(route)} modality probe: no result after 15 minutes. The matrix shows whether the server is still running it.`);
        await loadCapabilities();
        return null;
      }
    }
  } catch (error) {
    release();
    showToast(`${providerLabel(route)} modality probe: ${error.message}`);
    await loadCapabilities();
    return null;
  }
}

async function probeRoute(route, kind) {
  if (!capabilities || capabilityJobs.has(route)) return null;
  const body = { op: "probe", cli: route };
  if (kind === "generation") {
    const gen = capabilities.generation?.[route];
    if (!gen?.open || !gen.disclosure) { showToast("Nothing to generate: every generative cell of this route is blocked or absent."); return null; }
    const skipped = (gen.cells || []).filter((c) => c.blocked).map((c) => `${c.cell}: blocked by ${c.blocker} — ${c.clearing_action}`).join("\n");
    if (!window.confirm(`Send this generation probe? It spends the provider's quota.\n\n${gen.disclosure}${skipped ? `\n\nSkipped (blocked, never sent):\n${skipped}` : ""}`)) return null;
    Object.assign(body, { generate: true, consent: true, disclosure: gen.disclosure });
  } else body.inputs = true;
  // Own the route before the POST leaves so a second click cannot send a second probe while
  // the first is still in flight; the placeholder is replaced by the job the server returns.
  const pending = { id: null, pending: true };
  capabilityJobs.set(route, pending);
  renderCapabilities();
  try {
    const job = await api("/api/capabilities", { method: "POST", body: JSON.stringify(body) });
    if (capabilityJobs.get(route) !== pending) return null;
    capabilityJobs.set(route, job);
    renderCapabilities();
    return await pollCapabilityJob(route, job.id);
  } catch (error) {
    if (capabilityJobs.get(route) === pending) capabilityJobs.delete(route);
    showToast(error.message);
    renderCapabilities();
    return null;
  }
}

// A candidate's `how` is one invocation string for a single cell or an object keyed per
// cell; both render as text (Object.values on a string would split it per character).
function invocationText(how) {
  if (typeof how === "string") return how;
  if (how && typeof how === "object") return Object.values(how).filter((v) => typeof v === "string" && v).join("; ");
  return "";
}
const PLAN_RUN_COMMAND = "node momm/scripts/modality.mjs run --plan <file> --consent";

function renderPlan(planned) {
  if (!planned) { planResult.innerHTML = ""; return; }
  const steps = (planned.steps || []).map((step, i) => {
    const chosen = (step.candidates || []).find((c) => c.route === step.chosen);
    const candidates = (step.candidates || []).map((c) => `${providerLabel(c.route)}: ${c.routable ? `routable (${c.level})` : c.blocker ? `blocked by ${c.blocker}` : `level ${c.level}`}`).join(" · ");
    const how = invocationText(chosen?.how);
    return `<li><strong>Step ${i + 1}</strong> ${escapeHtml((step.from || []).join(" + "))} → ${escapeHtml((step.to || []).join(" + "))}: ${step.chosen ? `<span class="chip chip-good">${escapeHtml(providerLabel(step.chosen))}</span> <small>${escapeHtml(chosen?.level || "")}${how ? ` · ${escapeHtml(how)}` : ""}</small>` : '<span class="chip chip-bad">no route</span>'}<small class="plan-candidates">${escapeHtml(candidates || "no candidates")}</small></li>`;
  }).join("");
  const blocked = (planned.blocked_by || []).map((b) => `<li><span class="cap-blocker${b.blocker ? ` cap-blocker-${escapeHtml(b.blocker)}` : ""}">${escapeHtml(b.blocker || b.level || "no route")}</span> step ${(b.step ?? 0) + 1}${b.route ? ` · ${escapeHtml(providerLabel(b.route))}` : ""}: ${escapeHtml(b.reason || "")}${b.clearing_action ? ` — <em>${escapeHtml(b.clearing_action)}</em>` : ""}</li>`).join("");
  // The command is text inside innerHTML: its <file> placeholder is escaped so the parser cannot swallow it as a tag.
  planResult.innerHTML = `<p class="environment-note">${planned.possible ? `Possible: ${escapeHtml((planned.routes_used || []).map(providerLabel).join(" → "))}. Nothing was executed; running a chain is a separate command with its own consent (${escapeHtml(PLAN_RUN_COMMAND)}).` : "Not possible on this machine right now; the blockers below name what would clear each one."}</p><ol class="plan-steps">${steps}</ol>${blocked ? `<p class="environment-note">Blocked by:</p><ul class="plan-blocked">${blocked}</ul>` : ""}`;
}

async function runPlan(event) {
  event?.preventDefault?.();
  const list = (value) => String(value || "").split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const need = { input: list(planIn.value), output: list(planOut.value) };
  try {
    const result = await api("/api/capabilities", { method: "POST", body: JSON.stringify({ op: "plan", need }) });
    renderPlan(result.plan);
  } catch (error) { planResult.innerHTML = `<p class="guidance-error">${escapeHtml(error.message)}</p>`; }
}

capabilitiesGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-cap-probe]");
  if (button && !button.disabled) probeRoute(button.dataset.route, button.dataset.capProbe);
});
capabilitiesRefreshButton.addEventListener("click", loadCapabilities);
planForm.addEventListener("submit", runPlan);

let standardSnapshot = null;
let standardPending = false;
let standardTimer = null;
let standardNeedsCheck = false;
let standardReadFailures = 0;
let standardReading = false;
let standardUnavailable = false;
let unconfirmedInstallId = null;
let standardUpdateJob = null;
let standardUpdateChecking = false;
let standardBatchProgress = null;
const standardButton = document.querySelector('#install-standard');
const standardUpdateButton = document.querySelector('#standard-review-updates');
const standardNativeButton = document.querySelector('#standard-native-update');
const standardLabels = {
  queued:'Waiting', checking_or_installing:'Checking and installing if missing…',
  already_installed:'Already installed', installed_verified:'Installed and checked',
  install_failed:'Installer reported a failure.',
  deferred:'Waiting until the interrupted setup has been checked.',
  timed_out:'Setup exceeded its time limit. Retry after checking for a running vendor installer.',
  worker_failed:'Setup ended without a valid result. Retry to check the installed version first.',
  installer_busy:'Another MOMM installation is active. Wait for it to finish, then retry.',
  lock_unavailable:'Setup could not lock the user settings folder. Check write access and retry.',
  version_unverified:'Version unconfirmed. Check again from the provider card.',
  discovery_inconclusive:'Could not check this program. Retry discovery on its card.'
};
const standardPhaseLabels = {checking:'Checking the installed version',installing:'Installing from the provider',verifying:'Verifying the installed version'};
const standardReady = row => ['already_installed','installed_verified'].includes(row.status);
function standardProgressText(state) {
  const rows = Array.isArray(state?.rows) ? state.rows : [];
  const ready = rows.filter(standardReady).length;
  const active = rows.find(row=>row.status==='checking_or_installing');
  const phase = active ? ' ' + providerLabel(active.agent) + ' · ' + (Object.hasOwn(standardPhaseLabels,active.phase) ? standardPhaseLabels[active.phase] : 'Checking or installing') + '…' : '';
  return ready + ' of ' + rows.length + ' reviewer programs ready.' + phase;
}
async function previewStandardUpdates() {
  if (standardSnapshot?.status!=='complete' || standardUpdateChecking || standardPending || batchRunning) return;
  standardUpdateChecking = true;
  standardBatchProgress = null;
  const status = document.querySelector('#standard-update-status');
  if (standardNativeButton) standardNativeButton.hidden = true;
  document.querySelector('#standard-update-activity').innerHTML = '';
  document.querySelector('#standard-update-elapsed').textContent = '';
  status.textContent = 'Checking installed versions and published CLI updates…';
  renderStandardInstall();
  try {
    if (!await loadMaintenance(true,{checkOnly:true})) {
      status.textContent = 'Updates could not be checked. Choose Check and preview CLI updates to retry.';
      return;
    }
    const agents = availableUpdates().map(item=>item.agent);
    const native = maintenance.cli_updates.find(item=>item.agent==='antigravity' && item.installed && item.update_command);
    if (standardNativeButton) standardNativeButton.hidden = !native;
    if (!agents.length) {
      status.textContent = native ? 'No confirmed batch updates. Use the Antigravity updater below if you want it to check for and install an update.' : 'No confirmed CLI updates are available for a batch. See All CLI versions for individual options.';
      return;
    }
    status.textContent = agents.length + ' confirmed CLI update' + (agents.length===1?'':'s') + ' ready to preview.';
    const outcome = await runBatchUpdate(agents,{guided:true});
    if (outcome === 'cancelled') status.textContent = 'Update preview closed. Choose Check and preview CLI updates to reopen it.';
    if (outcome === 'busy') status.textContent = 'Another setup action is active. Check and preview CLI updates again after it finishes.';
    if (outcome === 'empty') status.textContent = 'No confirmed batch updates remain. Check all CLI versions to see current options.';
  } finally {
    standardUpdateChecking = false;
    renderStandardInstall();
  }
}
function offerStandardUpdates() {
  if (!standardPending && standardUpdateJob === standardSnapshot?.id && standardSnapshot.status !== 'running') {
    standardUpdateJob = null;
    if (standardSnapshot.status === 'complete') void previewStandardUpdates();
  }
}
standardUpdateButton?.addEventListener('click', previewStandardUpdates);
standardNativeButton?.addEventListener('click', async () => {
  const status = document.querySelector('#standard-update-status');
  const receipt = await launchAction('antigravity','update');
  if (!receipt) return;
  standardBatchProgress = null;
  document.querySelector('#standard-update-activity').innerHTML = '';
  document.querySelector('#standard-update-elapsed').textContent = '';
  if (receipt?.status === 'launch_requested') {
    status.textContent = 'Antigravity updater opened. Follow its terminal, then check all CLI versions.';
  } else {
    status.textContent = ACTION_REASONS[receipt.reason] || ACTION_LABELS[receipt.status] || 'Check the Antigravity provider card before retrying.';
  }
});
function standardRowDetail(row) {
  const hints = {
    timeout:'The installer timed out. Check for a running installer before retrying.',
    cleanup_unconfirmed:'Setup timed out and could not confirm that the vendor installer stopped. Close or finish it before retrying.',
    architecture:'The vendor installer could not select a download for this processor. Check its supported Windows architectures in Help.',
    disk_full:'Free disk space, then retry.',
    permission:'Check write access to the install location, then retry.',
    network:'Check the network or proxy connection, then retry.'
  };
  if (row.reason) return hints[row.reason] || (/^exit [0-9]{1,3}$/.test(row.reason) ? 'Installer ' + row.reason + '. See the provider card before retrying.' : 'See the provider card before retrying.');
  if (row.status === 'checking_or_installing' && Number.isFinite(row.started_at)) {
    return Math.max(0, Math.floor((Date.now() - row.started_at) / 1000)) + ' s elapsed';
  }
  return '';
}
function renderStandardInstall(message) {
  const state = standardSnapshot;
  const running = state?.status === 'running';
  if (standardUnavailable) {
    standardButton.disabled = true;
    standardButton.textContent = 'Bulk installation unavailable';
    document.querySelector('#standard-install-result').hidden = false;
    document.querySelector('#standard-install-summary').textContent = 'This Setup Center server cannot install missing CLIs together. Open the latest Setup Center or use Install CLI on an individual provider card here.';
    document.querySelector('#standard-install-rows').textContent = '';
    return;
  }
  standardButton.disabled = standardPending || standardUpdateChecking || batchRunning || (!standardNeedsCheck && (!state || running));
  standardButton.textContent = standardNeedsCheck ? 'Check installation' : running ? 'Installing reviewers…' : state?.status === 'needs_attention' && state.selective_retry ? 'Retry unfinished reviewers' : 'Set up & update CLIs';
  if (standardUpdateButton) {
    standardUpdateButton.hidden = state?.status !== 'complete';
    standardUpdateButton.disabled = standardPending || standardUpdateChecking || batchRunning;
  }
  if (standardNativeButton) standardNativeButton.disabled = standardPending || standardUpdateChecking || batchRunning;
  const panel = document.querySelector('#standard-install-result');
  panel.hidden = !message && (!state || state.status === 'idle');
  if (panel.hidden) return;
  const rows = state?.rows || [];
  const verified = rows.filter(standardReady).length;
  const summaryNode = document.querySelector('#standard-install-summary');
  const summary = message || (running
    ? standardProgressText(state)
    : state?.status === 'complete' ? verified + ' of ' + rows.length + ' standard programs ready. Review CLI updates, then verify reviewer connections.'
    : verified + ' of ' + rows.length + ' standard programs installed and version-checked. See each unfinished program below.');
  if (summaryNode.textContent !== summary) summaryNode.textContent = summary;
  document.querySelector('#standard-install-rows').innerHTML = rows.map(row =>
    '<li><strong>' + escapeHtml(providerLabel(row.agent)) + '</strong> · ' + escapeHtml((row.status==='checking_or_installing' && standardPhaseLabels[row.phase]) || standardLabels[row.status] || 'Check status') + (row.version ? ' · ' + escapeHtml(row.version) : '') + ' ' + escapeHtml(standardRowDetail(row)) + '</li>').join('');
}
function missingStandardInstall(error) {
  if (![404, 405, 410].includes(error?.status)) return false;
  clearTimeout(standardTimer);
  standardUnavailable = true;
  standardSnapshot = null;
  standardNeedsCheck = false;
  renderOperation();
  renderStandardInstall();
  return true;
}
async function syncStandardInstall() {
  if (standardReading || standardUnavailable) return;
  standardReading = true;
  clearTimeout(standardTimer);
  const wasRunning = standardSnapshot?.status === 'running';
  try {
    standardSnapshot = await api('/api/install-standard',{signal:AbortSignal.timeout(10000)});
    standardReadFailures = 0;
    standardNeedsCheck = false;
    renderOperation();
    if (unconfirmedInstallId === standardSnapshot.id && standardSnapshot.status !== 'running') {
      renderStandardInstall('No new installation is recorded. Choose the install or retry button when ready.');
    } else {
      unconfirmedInstallId = null;
      renderStandardInstall();
    }
    if (standardSnapshot.status === 'running') standardTimer = setTimeout(syncStandardInstall,2000);
    else if (wasRunning) void refresh(); // A slow dashboard scan must never block a new job from polling.
  } catch (error) {
    if (missingStandardInstall(error)) return;
    standardNeedsCheck = true;
    const transient = !error?.status || [408, 429].includes(error.status) || error.status >= 500;
    if (++standardReadFailures <= 3 && transient) {
      renderStandardInstall('Connection interrupted. Reconnecting to check installation progress…');
      standardTimer = setTimeout(syncStandardInstall, 1000 * 2 ** standardReadFailures);
    } else {
      renderStandardInstall('Could not read installation progress. Choose Check installation or reopen Setup Center.');
    }
  } finally { standardReading = false; offerStandardUpdates(); }
}
standardButton?.addEventListener('click', async () => {
  if (standardUnavailable) return;
  if (standardNeedsCheck) return syncStandardInstall();
  if (standardPending || standardUpdateChecking || batchRunning || !standardSnapshot || standardSnapshot.status === 'running') return;
  const {id,rows} = standardSnapshot;
  const retry = standardSnapshot.status === 'needs_attention' && standardSnapshot.selective_retry === true;
  const plan = retry ? standardSnapshot.plan.filter(item => rows.some(row => row.agent === item.agent &&
    !['installed_verified','already_installed'].includes(row.status))) : standardSnapshot.plan;
  const labels = plan.map(item => item.label).join(', ');
  const commands = plan.map(item => item.label + ': ' + item.command).join('\n');
  if (!await confirmSetupAction((retry ? 'Retry ' : 'Set up ') + labels + '? When the standard programs are ready, MOMM checks detected CLIs for updates. You can review and confirm the update commands before they run.', commands)) return;
  if (standardPending || standardUpdateChecking || batchRunning || standardSnapshot?.id !== id) return;
  unconfirmedInstallId = null;
  standardBatchProgress = null;
  if (standardNativeButton) standardNativeButton.hidden = true;
  document.querySelector('#standard-update-status').textContent = '';
  document.querySelector('#standard-update-activity').innerHTML = '';
  document.querySelector('#standard-update-elapsed').textContent = '';
  standardPending = true; renderStandardInstall('Starting reviewer setup…');
  document.querySelector('#standard-install-result').scrollIntoView?.({block:'nearest'});
  try {
    standardSnapshot = await api('/api/install-standard',{method:'POST',signal:AbortSignal.timeout(10000),body:JSON.stringify({previous_id:id,retry_failed:retry,commands:plan.map(item=>item.command)})});
    if (standardSnapshot.started === true) standardUpdateJob = standardSnapshot.id;
    else if (standardSnapshot.status !== 'running') unconfirmedInstallId = standardSnapshot.id;
    await syncStandardInstall();
  } catch (error) {
    if (missingStandardInstall(error)) return;
    standardNeedsCheck = true;
    unconfirmedInstallId = id;
    renderStandardInstall('Checking whether setup started…');
    await syncStandardInstall();
  } finally {
    standardPending = false;
    if (standardUnavailable || (!standardNeedsCheck && unconfirmedInstallId === null)) renderStandardInstall();
    else standardButton.disabled = false;
    offerStandardUpdates();
  }
});

grid.addEventListener("click", async (event) => {
  const loginCopy = event.target.closest('[data-copy-login]');
  const receiptButton = event.target.closest('[data-copy-receipt]');
  if (loginCopy) return copySetupText(manualLoginCommand(loginCopy.dataset.copyLogin), 'login',loginCopy);
  const command = event.target.closest('[data-copy-command]');
  if (command) return copySetupText(command.querySelector('code').textContent,'command',command);
  if (receiptButton) return copySetupText(receiptCopy(receiptButton.dataset.copyReceipt), 'receipt',receiptButton);
  if (event.target.closest('[data-discovery]')) return refresh();
  const actionButton = event.target.closest("[data-action]");
  const testButton = event.target.closest("[data-test]");
  if (actionButton) launchAction(actionButton.dataset.provider, actionButton.dataset.action);
  if (testButton) runTest(testButton.dataset.test);
});
maintenanceGrid.addEventListener("click", (event) => {
  const receiptButton = event.target.closest('[data-copy-receipt]');
  if (receiptButton) return copySetupText(receiptCopy(receiptButton.dataset.copyReceipt), 'receipt',receiptButton);
  const button = event.target.closest("[data-maint-action]");
  if (button) launchAction(button.dataset.maintProvider, button.dataset.maintAction);
  const clockButton = event.target.closest("[data-clock-action]");
  if (clockButton) clockAction(clockButton.dataset.clockAction);
  const timerButton = event.target.closest("[data-timer-action]");
  if (timerButton) timerAction(timerButton.dataset.timerAction);
  if (event.target.closest("#batch-update")) runBatchUpdate();
  if (event.target.closest("#update-all")) runAllUpdates();
});
maintenanceGrid.addEventListener("change", (event) => {
  if (event.target.matches("[data-clock-setting]")) setClockSetting(event.target.dataset.clockSetting, event.target.checked);
  if (event.target.matches("[data-batch]")) toggleBatch(event.target.dataset.batch, event.target.checked);
});
guidanceEditor.addEventListener("input", (event) => { if (event.target.matches("[data-guidance]")) updateGuidanceCounters(); });
guidanceSaveButton.addEventListener("click", saveGuidanceDraft);
guidanceReloadButton.addEventListener("click", loadGuidance);
guidancePreviewRoute.addEventListener("change", renderGuidancePreview);
usageRefreshButton.addEventListener("click", loadUsage);
quickSetupButton.addEventListener("click", runQuickSetup);
refreshButton.addEventListener("click", refresh);
maintenanceRefreshButton.addEventListener("click", () => loadMaintenance(true));
document.querySelector('#update-all-top')?.addEventListener('click', runAllUpdates);
document.querySelector('#walkthrough-open')?.addEventListener('click', () => { const details = document.querySelector('#setup-walkthrough'); if (details) details.open = true; });
// Every in-flight status poll and verification job belongs to the previous
// governor from here on: refresh() drops a stale answer, runTest() drops a
// stale job, and a fresh poll is queued for the new selection.
function changeGovernor() {
  governorEpoch += 1;
  const signIn = actionReceipts.get('antigravity');
  if (signIn?.watch === 'checking') signIn.watch = 'ended';
  liveResults.clear();
  runningTests.clear();
  refresh();
  loadMaintenance(true);
}

// The closed page appears only after the server confirmed it is closing; a
// refused shutdown leaves the controls in place so the user can retry.
async function closeSetupCenter() {
  closeButton.disabled = true;
  try {
    await api("/api/shutdown", { method: "POST", body: "{}" });
    document.body.innerHTML = '<main style="max-width:680px;margin:18vh auto;padding:30px;font-family:system-ui"><h1>Setup Center closed</h1><p>You can close this tab safely.</p></main>';
  } catch (error) {
    closeButton.disabled = false;
    showToast(`Setup Center is still running: ${error.message}`);
  }
}

governorSelect.addEventListener("change", changeGovernor);
closeButton.addEventListener("click", closeSetupCenter);
document.querySelector("#ledger-link")?.addEventListener("click", async event => {
  event.preventDefault();
  try {
    const ticket = await api("/api/ledger-ticket", { method: "POST", body: "{}" });
    if (!/^\/ledger\?ticket=[a-f0-9]{48}$/.test(ticket.url)) throw new Error("Invalid ledger navigation response.");
    location.assign(ticket.url);
  } catch (error) { showToast(error.message); }
});

function launchToken() {
  const key = "momm-local-session";
  const supplied = new URLSearchParams(location.hash.slice(1)).get("momm-token");
  let token = supplied;
  if (!token) { try { token = sessionStorage.getItem(key); } catch {} }
  if (!/^[a-f0-9]{48}$/.test(token ?? "")) throw new Error("Open the private Setup Center launch link printed in your terminal.");
  try { sessionStorage.setItem(key, token); } catch {}
  if (supplied) history.replaceState(null, "", location.pathname + location.search);
  return token;
}

// Each launch mints a new capability, so one the server has rejected can never
// become valid again: do not keep it in tab storage to be re-sent on every
// reload. Only that exact value is removed (a newer link's token is kept).
function forgetLaunchToken(token) {
  const key = "momm-local-session";
  try { if (token && sessionStorage.getItem(key) === token) sessionStorage.removeItem(key); } catch {}
  if(typeof window!=='undefined')window.mommSetupSession?.invalidate?.(token);
}

(async () => {
  try {
    session = { token: launchToken() };
    // The launch capability stays the one read from the private fragment or
    // tab storage: header authority never depends on the reply repeating it.
    session = { ...(await api("/api/session")), token: session.token };
    reviewerSessionValidated=true;publishReviewerSession(session.token);
    syncStandardInstall();
    await refresh();
    loadMaintenance(false);
    loadGuidance();
    loadUsage();
    loadUpdateClock();
    loadCapabilities();
  } catch (error) {
    // An explicit rejection retires the stored capability; an unreachable or
    // busy server does not. Recovery is the new launch link from the terminal.
    if (error?.status === 403) { forgetLaunchToken(session?.token); session = null; }
    if (!reviewerSessionValidated && reviewerSessionState !== 'invalid') publishReviewerSession(null);
    summary.textContent = "Setup Center could not start.";
    if (!session?.token) {
      const guidance = 'Open Setup Center from the MOMM launcher to enable installation in a private tab. A bookmarked dashboard address can open without install access.';
      summary.textContent = guidance;
      document.querySelector('#standard-install-result').hidden = false;
      document.querySelector('#standard-install-summary').textContent = guidance;
      const button = document.querySelector('#install-standard');
      button.disabled = true;
      button.textContent = 'Open Setup Center to install';
    }
    showToast(error.message);
  }
})();

// A private launch link pasted into an already-open bare/expired tab changes
// only the fragment. Restart the ordinary bootstrap, rather than minting a
// session here or racing existing requests. The server still validates it.
window.addEventListener("hashchange", () => {
  const supplied = new URLSearchParams(location.hash.slice(1)).get("momm-token");
  if (/^[a-f0-9]{48}$/.test(supplied ?? "")) location.reload();
});
