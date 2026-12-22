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

let revisionSession;
const revisions = new Map();
const writtenRevisions = new Map();

function sourceRevisions() {
  const session = getSessionId();
  if (session !== revisionSession) {
    revisions.clear();
    writtenRevisions.clear();
    revisionSession = session;
  }
  return revisions;
}

// Known revisions are kept per local file, not per name: replacing the text under a name starts a new
// link with no revision, while saves already queued for the old file still use the old link's revision.
const detachments = new Map();
let allDetachments = 0;
const linkFor = name => `${allDetachments}:${detachments.get(name) ?? 0}:${name}`;

/**
 * Call when local text under a name (every name, if omitted) is replaced by something other than
 * its cloud copy. Autosave then leaves that copy alone, and Save asks before replacing it.
 */
export function forgetCloudRevisions(name) {
  if (name === undefined) allDetachments++;
  else detachments.set(name, (detachments.get(name) ?? 0) + 1);
}

let pendingCloudOperation = Promise.resolve();

function queueCloudOperation(operation) {
  const write = pendingCloudOperation.then(operation);
  pendingCloudOperation = write.catch(() => {});
  return write;
}

export function saveCloudSource(source, files, session = getSessionId()) {
  const link = linkFor(source.name);
  return queueCloudOperation(() => writeCloudSource(source, files, session, false, link));
}

const autosaveTimers = new Map();

export function scheduleCloudAutosave(name, readSource, report) {
  clearTimeout(autosaveTimers.get(name));
  const session = getSessionId();
  // The queued write checks for a revision after any first save still in flight.
  if (!session) return;
  autosaveTimers.set(name, setTimeout(async () => {
    autosaveTimers.delete(name);
    try {
      const saved = await queueCloudOperation(() => {
        const content = readSource();
        if (content === undefined || session !== getSessionId()) return false;
        return writeCloudSource({ name, content }, undefined, session, true);
      });
      if (saved) report('Saved to your account');
    } catch (error) {
      report(error.status === 409
        ? 'Cloud copy changed. Your edit is local. Use Save to review replacing it.'
        : `Cloud autosave failed: ${error.message}`);
    }
  }, 900));
}

async function writeCloudSource({ name, content, binaries }, files, session, automatic, link = linkFor(name)) {
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Reopen Cloud files.');
  if (binaries !== undefined) {
    const invalid = validateCloudBinaries(binaries);
    if (invalid) throw new Error(invalid.error);
  }
  const known = sourceRevisions();
  let version = known.get(link);
  if (!version && automatic) return false;
  if (!version) {
    const existing = (files ?? (await request('', {}, session)).files).find(file => file.name === name);
    if (existing && !confirm(`Replace the cloud copy of ${name} with this file?`)) return false;
    version = existing?.version;
  }
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Try saving again.');
  try {
    const saved = await request(pathFor(name), {
      method: 'PUT',
      body: binaries === undefined ? content : JSON.stringify({ content, binaries }),
      headers: { 'Content-Type': binaries === undefined ? 'text/plain; charset=utf-8' : 'application/json', ...(version ? match(version) : { 'If-None-Match': '*' }) },
    }, session);
    if (session === getSessionId()) {
      known.set(link, saved.version);
      writtenRevisions.set(name, saved.version);
    }
    return true;
  } catch (error) {
    if (session === getSessionId() && error.status === 409) {
      known.delete(link);
      writtenRevisions.delete(name);
    }
    throw error;
  }
}

export function openCloudFiles(dialog, activeSource, openSource) {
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

  async function refresh() {
    ({ files } = await request('', {}, session));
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
        if (session === getSessionId() && dialog.open && status.isConnected && openSource(source)) {
          sourceRevisions().set(linkFor(source.name), source.version);
          if (writtenRevisions.get(source.name) !== source.version) writtenRevisions.delete(source.name);
        }
      })), action('Delete', async () => {
        if (!confirm(`Delete the cloud copy of ${file.name}?`)) return;
        await queueCloudOperation(async () => {
          if (session !== getSessionId()) throw new Error('Your sign-in changed. Reopen Cloud files.');
          const known = sourceRevisions();
          const ours = writtenRevisions.get(file.name);
          try {
            await request(pathFor(file.name), { method: 'DELETE', headers: match(file.version) }, session);
          } catch (error) {
            // Only retry with a revision written by this tab.
            if (error.status !== 409 || !ours || ours === file.version) throw error;
            await request(pathFor(file.name), { method: 'DELETE', headers: match(ours) }, session);
          }
          if (session === getSessionId()) {
            known.delete(linkFor(file.name));
            writtenRevisions.delete(file.name);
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
      if (dialog.open && body.isConnected && document.activeElement === document.body && previousFocus !== document.body) {
        (body.contains(previousFocus) && !previousFocus.disabled ? previousFocus : search).focus();
      }
    }
  }

  search.addEventListener('input', renderFiles);
  save.addEventListener('click', () => perform(async () => {
    const { binaries, ...source } = activeSource;
    if (includeBinaries.checked) source.binaries = binaries;
    if (!await saveCloudSource(source, files, session)) return;
    await refresh();
    status.textContent = `Saved ${name} to your account.`;
  }));
  perform(refresh);
}
