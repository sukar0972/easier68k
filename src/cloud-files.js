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

function sourceRevisions() {
  const session = getSessionId();
  if (session !== revisionSession) {
    revisions.clear();
    revisionSession = session;
  }
  return revisions;
}

let pendingWrite = Promise.resolve();

export function saveCloudSource(source, files, session = getSessionId(), automatic = false) {
  const write = pendingWrite.then(() => writeCloudSource(source, files, session, automatic));
  pendingWrite = write.catch(() => {});
  return write;
}

const autosaveTimers = new Map();

export function scheduleCloudAutosave(name, readSource, report) {
  clearTimeout(autosaveTimers.get(name));
  const session = getSessionId();
  // The revision is checked when the timer fires, after any first save still in flight.
  if (!session) return;
  autosaveTimers.set(name, setTimeout(async () => {
    autosaveTimers.delete(name);
    const content = readSource();
    if (content === undefined || session !== getSessionId()) return;
    try {
      if (await saveCloudSource({ name, content }, undefined, session, true)) report('Saved to your account');
    } catch (error) {
      report(error.status === 409
        ? 'Cloud copy changed. Your edit is local. Use Save to review replacing it.'
        : `Cloud autosave failed: ${error.message}`);
    }
  }, 900));
}

async function writeCloudSource({ name, content, binaries }, files, session, automatic) {
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Reopen Cloud files.');
  if (binaries !== undefined) {
    const invalid = validateCloudBinaries(binaries);
    if (invalid) throw new Error(invalid.error);
  }
  const known = sourceRevisions();
  let version = known.get(name);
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
    if (session === getSessionId()) known.set(name, saved.version);
    return true;
  } catch (error) {
    if (session === getSessionId() && error.status === 409) known.delete(name);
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
      row.append(label, updated, action('Open', async () => {
        const source = await request(pathFor(file.name), {}, session);
        if (session === getSessionId() && dialog.open && status.isConnected && openSource(source)) sourceRevisions().set(source.name, source.version);
      }), action('Delete', async () => {
        if (!confirm(`Delete the cloud copy of ${file.name}?`)) return;
        await pendingWrite;
        const ours = session === getSessionId() ? sourceRevisions().get(file.name) : undefined;
        try {
          await request(pathFor(file.name), { method: 'DELETE', headers: match(file.version) }, session);
        } catch (error) {
          // This tab's own autosave may have moved the revision since the list loaded.
          if (error.status !== 409 || !ours || ours === file.version) throw error;
          await request(pathFor(file.name), { method: 'DELETE', headers: match(ours) }, session);
        }
        if (session === getSessionId()) sourceRevisions().delete(file.name);
        await refresh();
        status.textContent = 'Cloud copy deleted.';
      }));
      list.append(row);
    }
    status.textContent = !files.length ? 'No source files saved to your account yet.'
      : matches.length ? '' : 'No matching source files.';
  }

  async function perform(operation) {
    for (const button of body.querySelectorAll('button')) button.disabled = true;
    try {
      await operation();
    } catch (err) {
      status.textContent = err.message;
    } finally {
      for (const button of body.querySelectorAll('button')) button.disabled = false;
      save.disabled = !/\.(?:x68|asm)$/i.test(name);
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
