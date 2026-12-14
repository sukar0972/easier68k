import { validateCloudBinaries } from './cloud-binaries.js';
import { getSessionId, getSessionToken } from './account.js';

async function request(path = '', options = {}, session = getSessionId()) {
  const token = await getSessionToken();
  if (!token) throw new Error('Sign in to access cloud files.');
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Reopen Cloud files.');
  const response = await fetch('/api/files' + path, {
    ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` },
  });
  if (response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error ?? 'Cloud storage is unavailable.');
    error.status = response.status;
    throw error;
  }
  return data;
}

const pathFor = name => '/' + encodeURIComponent(name);
const match = version => ({ 'If-Match': `"${version}"` });

// A cloud link lets one local document write one account file. It records the opaque
// document token from main.js (replaced whenever that file's contents are replaced from
// outside the editor) and belongs to the sign-in session that made it, so a different
// document, project or account can never autosave over the file.
let linkSession;
const links = new Map(); // name -> { doc, version, content } (content as the account has it)
const writtenRevisions = new Map();
const conflicted = new Set(); // links dropped because the account copy changed elsewhere
let linkListener = () => {};

function sessionLinks() {
  const session = getSessionId();
  if (session !== linkSession) {
    links.clear();
    writtenRevisions.clear();
    conflicted.clear();
    linkSession = session;
  }
  return links;
}

/** Called with (name, doc, true) when a document is linked and (name, undefined, false) when its cloud copy is deleted. */
export function setCloudLinkListener(listener) {
  linkListener = listener;
}

function setLink(name, doc, version, content) {
  sessionLinks().set(name, { doc, version, content });
  conflicted.delete(name);
  linkListener(name, doc, true);
}

let pendingCloudOperation = Promise.resolve();

function queueCloudOperation(operation) {
  const write = pendingCloudOperation.then(operation);
  pendingCloudOperation = write.catch(() => {});
  return write;
}

/** Saves `source` ({ name, content, doc, binaries? }); resolves false if the person keeps the account copy. */
export function saveCloudSource(source, files, session = getSessionId()) {
  return queueCloudOperation(() => writeCloudSource(source, files, session, false));
}

// Cloud autosave waits for a pause in typing and writes each file at most once per
// interval, to stay within the free plan's daily database writes. Local autosave is
// unaffected, and pending edits are written at once when the person switches files or
// leaves the tab (flushCloudAutosaves). The interval is per tab: other tabs and devices
// keep their own. A flush while the page is closing is best effort, since the browser
// may stop the request; the local copy is what reloading restores.
const AUTOSAVE_PAUSE_MS = 900;
export const AUTOSAVE_INTERVAL_MS = Number(import.meta.env?.VITE_CLOUD_AUTOSAVE_INTERVAL_MS) || 30_000;
const autosaveTimers = new Map(); // name -> { timer, run }
// Autosaves already queued behind other cloud work; a flush marks them to skip the interval.
const queuedAutosaves = new Set(); // { flush }
const lastCloudWrite = new Map(); // name -> time of this tab's last write

/** Writes every pending cloud autosave now instead of waiting for its interval. */
export function flushCloudAutosaves() {
  for (const queued of queuedAutosaves) queued.flush = true;
  for (const { timer, run } of [...autosaveTimers.values()]) {
    clearTimeout(timer);
    run(true);
  }
}

/**
 * Autosaves document `doc` as `name` once edits pause. `report(result, error)` gets
 * 'saved', 'unlinked' (no link for this document, so nothing was written), 'conflict',
 * 'failed' or 'signed-out'.
 */
export function scheduleCloudAutosave(name, doc, readSource, report) {
  clearTimeout(autosaveTimers.get(name)?.timer);
  autosaveTimers.delete(name);
  const session = getSessionId();
  if (!session) {
    report('signed-out');
    return;
  }
  // The queued write checks for a link after any first save still in flight, and checks
  // the interval again then: a Save that finished while this write waited counts too.
  // `flush` (switching files, hiding the tab) writes without waiting for the interval.
  const run = async (flush = false) => {
    if (autosaveTimers.get(name)?.run !== run) return;
    autosaveTimers.delete(name);
    const queued = { flush };
    queuedAutosaves.add(queued);
    try {
      const result = await queueCloudOperation(() => {
        queuedAutosaves.delete(queued);
        const content = readSource();
        if (content === undefined || session !== getSessionId()) return 'skipped';
        const wait = (lastCloudWrite.get(name) ?? -Infinity) + AUTOSAVE_INTERVAL_MS - Date.now();
        if (!queued.flush && wait > 0) return { wait };
        return writeCloudSource({ name, content, doc }, undefined, session, true);
      });
      if (result?.wait) {
        // Not yet: try again when the interval ends, unless a newer edit rescheduled it.
        if (!autosaveTimers.has(name)) autosaveTimers.set(name, { timer: setTimeout(run, result.wait), run });
        return;
      }
      if (result !== 'skipped') report(result === true ? 'saved' : result);
    } catch (error) {
      report(error.status === 409 ? 'conflict' : 'failed', error);
    } finally {
      queuedAutosaves.delete(queued);
    }
  };
  const wait = Math.max(AUTOSAVE_PAUSE_MS, (lastCloudWrite.get(name) ?? -Infinity) + AUTOSAVE_INTERVAL_MS - Date.now());
  autosaveTimers.set(name, { timer: setTimeout(() => run(), wait), run });
}

async function putCloudSource({ name, content, binaries, doc }, version, session, reviewed = false) {
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Try saving again.');
  try {
    const saved = await request(pathFor(name), {
      method: 'PUT',
      body: binaries === undefined ? content : JSON.stringify({ content, binaries }),
      headers: {
        'Content-Type': binaries === undefined ? 'text/plain; charset=utf-8' : 'application/json',
        ...(version ? match(version) : { 'If-None-Match': '*' }),
        // The server keeps the copy a reviewed replacement overwrites in the file's history.
        ...(reviewed && { 'X-Replace-Reviewed': '1' }),
      },
    }, session);
    lastCloudWrite.set(name, Date.now());
    if (session === getSessionId()) {
      setLink(name, doc, saved.version, content);
      writtenRevisions.set(name, saved.version);
    }
  } catch (error) {
    if (session === getSessionId() && error.status === 409) {
      // Autosave pauses until a Save reviews the newer account copy.
      if (links.get(name)?.doc === doc) conflicted.add(name);
      links.delete(name);
      writtenRevisions.delete(name);
    }
    throw error;
  }
}

function downloadText(filename, text) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const lineCount = text => text.split('\n').length;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The first line where the two texts differ, as { line, cloud, local } (1-based line). */
export function firstDifference(cloudText, localText) {
  const cloud = cloudText.split('\n'), local = localText.split('\n');
  for (let i = 0; i < Math.max(cloud.length, local.length); i++) {
    if (cloud[i] !== local[i]) return { line: i + 1, cloud: cloud[i], local: local[i] };
  }
  return null;
}

/**
 * Shows how the account copy differs from the editor and resolves 'replace' or 'keep'.
 * Keep is focused and is what Escape or closing the dialog chooses.
 */
function reviewReplacement({ name, cloudContent, localContent, updatedAt, changed, keepsHistory }) {
  return new Promise(resolve => {
    const dialog = element('dialog', 'cloud-review');
    dialog.dataset.cloudReview = '';
    dialog.setAttribute('aria-labelledby', 'cloud-review-title');
    const body = element('div', 'cloud-review-body');
    const title = element('h2', 'h6', `Replace your account copy of ${name}?`);
    title.id = 'cloud-review-title';
    const when = new Date(updatedAt).toLocaleString();
    const reason = element('p', '', changed
      ? `Your account copy changed after this tab last saved it, for example in another tab or on another computer. It was last saved ${when}.`
      : `Your account already has a different ${name}, last saved ${when}.`);
    const sizes = element('p', 'small', `Account copy: ${plural(lineCount(cloudContent), 'line')}. This editor: ${plural(lineCount(localContent), 'line')}.`);
    body.append(title, reason, sizes);
    const difference = firstDifference(cloudContent, localContent);
    if (difference) {
      body.append(element('p', 'small mb-1', `First difference, line ${difference.line}:`));
      const table = element('dl', 'cloud-review-diff small');
      table.append(element('dt', '', 'Account copy'), element('dd', '', difference.cloud ?? '(no line)'),
        element('dt', '', 'This editor'), element('dd', '', difference.local ?? '(no line)'));
      body.append(table);
    }
    // The server keeps the replaced copy only while the account has room (worker/index.js).
    body.append(element('p', 'small text-body-secondary', keepsHistory === false
      ? 'Your account is too close to its 10.0 MiB source limit to keep the old account copy in History. Download it first if you might need it.'
      : keepsHistory
        ? 'Replacing keeps the old account copy under Cloud files → History while your account has room (older history is removed first near the 10.0 MiB limit).'
        : 'Replacing usually keeps the old account copy under Cloud files → History, unless your account is near its storage limit. Download it first to be sure.'));
    body.append(element('p', 'small text-body-secondary', 'To use the account copy instead, keep it and open it from Cloud files.'));
    const status = element('p', 'small');
    status.setAttribute('role', 'status');
    const actions = element('div', 'dialog-actions');
    const keep = element('button', 'btn btn-sm btn-primary', 'Keep account copy');
    const download = element('button', 'btn btn-sm btn-outline-secondary', 'Download account copy');
    const replace = element('button', 'btn btn-sm btn-outline-danger', 'Replace account copy');
    for (const [button, choice] of [[keep, 'keep'], [download, 'download'], [replace, 'replace']]) {
      button.type = 'button';
      button.dataset.review = choice;
    }
    actions.append(keep, download, replace);
    body.append(status, actions);
    dialog.append(body);
    let choice = 'keep';
    keep.addEventListener('click', () => dialog.close());
    replace.addEventListener('click', () => { choice = 'replace'; dialog.close(); });
    download.addEventListener('click', () => {
      const filename = name.replace(/(\.[^.]*)?$/, ext => ` (account copy)${ext}`);
      downloadText(filename, cloudContent);
      status.textContent = `Downloaded ${filename}.`;
    });
    dialog.addEventListener('close', () => { dialog.remove(); resolve(choice); });
    document.body.append(dialog);
    dialog.showModal();
    keep.focus();
  });
}

/**
 * Before replacing an account copy this document is not linked to, show how it differs.
 * Resolves { version, reviewed } to write over (version null to create), { adopt } when
 * the account copy already matches, or false when the person keeps the account copy.
 */
async function reviewCloudCopy({ name, content, binaries }, files, session, changed) {
  let usage;
  if (!files) ({ files, usage } = await request('', {}, session));
  const listed = files.find(file => file.name === name);
  if (!listed) return { version: null };
  const cloud = await request(pathFor(name), {}, session);
  if (cloud.content === content) return binaries === undefined ? { adopt: cloud.version } : { version: cloud.version };
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Try saving again.');
  usage ??= (await request('', {}, session).catch(() => null))?.usage;
  // The replaced copy stays in History if current files plus the new text fit the budget.
  const keepsHistory = usage && usage.history !== undefined
    ? usage.source - usage.history + new TextEncoder().encode(content).length <= usage.sourceLimit
    : undefined;
  const choice = await reviewReplacement({ name, cloudContent: cloud.content, localContent: content, updatedAt: cloud.updatedAt ?? listed.updatedAt, changed, keepsHistory });
  return choice === 'replace' ? { version: cloud.version, reviewed: true } : false;
}

async function writeCloudSource(source, files, session, automatic) {
  const { name, binaries, doc } = source;
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Reopen Cloud files.');
  if (binaries !== undefined) {
    const invalid = validateCloudBinaries(binaries);
    if (invalid) throw new Error(invalid.error);
  }
  const link = sessionLinks().get(name);
  const linked = doc !== undefined && link?.doc === doc;
  if (automatic) {
    if (!linked) return 'unlinked';
    // Nothing to write if the account already has this text (saves free-plan writes).
    if (link.content === source.content) return true;
    await putCloudSource(source, link.version, session);
    return true;
  }
  let version = linked ? link.version : undefined, reviewed = false;
  for (let attempt = 0; ; attempt++) {
    if (version === undefined) {
      const review = await reviewCloudCopy(source, attempt ? undefined : files, session, attempt > 0 || conflicted.has(name));
      if (!review) return false;
      if (review.adopt) {
        if (session !== getSessionId()) throw new Error('Your sign-in changed. Try saving again.');
        setLink(name, doc, review.adopt, source.content);
        if (writtenRevisions.get(name) !== review.adopt) writtenRevisions.delete(name);
        return true;
      }
      version = review.version;
      reviewed = !!review.reviewed;
    }
    try {
      await putCloudSource(source, version, session, reviewed);
      return true;
    } catch (error) {
      // Someone else changed the account copy: review it again before replacing it.
      if (error.status !== 409 || attempt) throw error;
      version = undefined;
    }
  }
}

/** `onSaved(source)` runs after a successful Save from this dialog. */
export function openCloudFiles(dialog, activeSource, openSource, onSaved = () => {}) {
  const body = dialog.querySelector('[data-cloud-panel]');
  const status = body.querySelector('[role="status"]');
  const list = body.querySelector('ul');
  const save = body.querySelector('[data-cloud-save]');
  const includeBinaries = body.querySelector('[data-cloud-binaries]');
  const search = body.querySelector('input[type=search]');
  const { name } = activeSource;
  const session = getSessionId();
  let files = [];

  function action(label, callback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm btn-outline-secondary';
    button.textContent = label;
    button.addEventListener('click', () => perform(callback));
    return button;
  }

  const usageLine = body.querySelector('[data-cloud-usage]');
  const mib = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  async function refresh() {
    let usage;
    ({ files, usage } = await request('', {}, session));
    if (usage && usageLine) {
      usageLine.textContent = `Account storage: ${mib(usage.source)} of ${mib(usage.sourceLimit)} source text (including history), ${mib(usage.attachments)} of ${mib(usage.attachmentLimit)} attachments.`
        + (usage.attachmentsIncomplete ? ' Some older attachments could not be measured yet and are not counted.' : '');
    }
    files.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
    renderFiles();
  }

  function renderFiles() {
    const query = search.value.trim().toLowerCase();
    const matches = files.filter(file => file.name.toLowerCase().includes(query));
    list.replaceChildren();
    for (const file of matches) {
      const row = document.createElement('li');
      row.className = 'd-flex align-items-center gap-2 py-1 flex-wrap';
      const label = document.createElement('span');
      label.textContent = file.name;
      label.className = 'me-auto text-break';
      const updated = document.createElement('time');
      const date = new Date(file.updatedAt);
      updated.dateTime = date.toISOString();
      updated.textContent = date.toLocaleString();
      updated.className = 'small text-body-secondary';
      row.append(label, updated, action('Open', () => queueCloudOperation(async () => {
        const source = await request(pathFor(file.name), {}, session);
        if (session !== getSessionId() || !dialog.open || !status.isConnected) return;
        const doc = openSource(source);
        if (doc !== false && doc !== undefined) {
          setLink(source.name, doc, source.version, source.content);
          if (writtenRevisions.get(source.name) !== source.version) writtenRevisions.delete(source.name);
        }
      })), action('History', () => showHistory(file, row)), action('Delete', async () => {
        if (!confirm(`Delete the cloud copy of ${file.name}?`)) return;
        await queueCloudOperation(async () => {
          if (session !== getSessionId()) throw new Error('Your sign-in changed. Reopen Cloud files.');
          const known = sessionLinks();
          const ours = writtenRevisions.get(file.name);
          try {
            await request(pathFor(file.name), { method: 'DELETE', headers: match(file.version) }, session);
          } catch (error) {
            // Only retry with a revision written by this tab.
            if (error.status !== 409 || !ours || ours === file.version) throw error;
            await request(pathFor(file.name), { method: 'DELETE', headers: match(ours) }, session);
          }
          if (session === getSessionId()) {
            known.delete(file.name);
            writtenRevisions.delete(file.name);
            linkListener(file.name, undefined, false);
          }
        });
        await refresh();
        status.textContent = 'Cloud copy deleted.';
      }));
      list.append(row);
    }
    status.textContent = !files.length ? 'No source files saved to your account yet.'
      : matches.length ? '' : 'No matching source files.';
  }

  // Earlier versions the server kept; opening one replaces the local document without
  // linking it, so the account copy changes only when the person saves (and reviews).
  async function showHistory(file, row) {
    row.querySelector('[data-cloud-history]')?.remove();
    const { versions } = await request(pathFor(file.name) + '?history', {}, session);
    const history = document.createElement('ul');
    history.dataset.cloudHistory = '';
    history.className = 'list-unstyled w-100 ms-3 mb-1 small';
    history.setAttribute('aria-label', `Earlier versions of ${file.name}`);
    if (!versions.length) history.append(Object.assign(document.createElement('li'), { textContent: 'No earlier versions are kept for this file.' }));
    for (const earlier of versions) {
      const item = document.createElement('li');
      item.className = 'd-flex align-items-center gap-2 py-1';
      const when = new Date(earlier.updatedAt).toLocaleString();
      const label = document.createElement('span');
      label.className = 'me-auto';
      label.textContent = `Saved ${when}`;
      const open = action('Open version', () => queueCloudOperation(async () => {
        const source = await request(`${pathFor(file.name)}?version=${encodeURIComponent(earlier.version)}`, {}, session);
        if (session !== getSessionId() || !dialog.open || !status.isConnected) return;
        openSource({ name: source.name, content: source.content }, { earlier: source.updatedAt });
      }));
      open.setAttribute('aria-label', `Open ${file.name} as saved ${when}`);
      item.append(label, open);
      history.append(item);
    }
    row.append(history);
  }

  async function perform(operation) {
    const previousFocus = document.activeElement;
    body.setAttribute('aria-busy', 'true');
    search.disabled = true;
    for (const button of body.querySelectorAll('button')) button.disabled = true;
    try {
      await operation();
    } catch (err) {
      status.textContent = err.message;
    } finally {
      body.removeAttribute('aria-busy');
      search.disabled = false;
      for (const button of body.querySelectorAll('button')) button.disabled = false;
      save.disabled = !/\.(?:x68|asm)$/i.test(name);
      includeBinaries.disabled = !Object.keys(activeSource.binaries ?? {}).length;
      if (dialog.open && body.isConnected && document.activeElement === document.body && previousFocus !== document.body) {
        (body.contains(previousFocus) && !previousFocus.disabled ? previousFocus : search).focus();
      }
    }
  }

  search.addEventListener('input', renderFiles);
  save.addEventListener('click', () => perform(async () => {
    const { binaries, ...source } = activeSource;
    if (includeBinaries.checked && !includeBinaries.disabled) source.binaries = binaries;
    if (!await saveCloudSource(source, files, session)) return;
    onSaved(source);
    await refresh();
    status.textContent = `Saved ${name} to your account.`;
  }));
  perform(refresh);
}
