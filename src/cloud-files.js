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
const links = new Map(); // name -> { doc, version }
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

function setLink(name, doc, version) {
  sessionLinks().set(name, { doc, version });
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

const autosaveTimers = new Map();

/**
 * Autosaves document `doc` as `name` once edits pause. `report(result, error)` gets
 * 'saved', 'unlinked' (no link for this document, so nothing was written), 'conflict',
 * 'failed' or 'signed-out'.
 */
export function scheduleCloudAutosave(name, doc, readSource, report) {
  clearTimeout(autosaveTimers.get(name));
  autosaveTimers.delete(name);
  const session = getSessionId();
  if (!session) {
    report('signed-out');
    return;
  }
  // The queued write checks for a link after any first save still in flight.
  autosaveTimers.set(name, setTimeout(async () => {
    autosaveTimers.delete(name);
    try {
      const result = await queueCloudOperation(() => {
        const content = readSource();
        if (content === undefined || session !== getSessionId()) return 'skipped';
        return writeCloudSource({ name, content, doc }, undefined, session, true);
      });
      if (result !== 'skipped') report(result === true ? 'saved' : result);
    } catch (error) {
      report(error.status === 409 ? 'conflict' : 'failed', error);
    }
  }, 900));
}

async function putCloudSource({ name, content, binaries, doc }, version, session) {
  if (session !== getSessionId()) throw new Error('Your sign-in changed. Try saving again.');
  try {
    const saved = await request(pathFor(name), {
      method: 'PUT',
      body: binaries === undefined ? content : JSON.stringify({ content, binaries }),
      headers: { 'Content-Type': binaries === undefined ? 'text/plain; charset=utf-8' : 'application/json', ...(version ? match(version) : { 'If-None-Match': '*' }) },
    }, session);
    if (session === getSessionId()) {
      setLink(name, doc, saved.version);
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

/**
 * Before replacing an account copy this document is not linked to, show how it differs.
 * Resolves { version } to write over (null to create), { adopt } when the account copy
 * already matches, or false when the person keeps the account copy (the safe default).
 */
async function reviewCloudCopy({ name, content, binaries }, files, session, changed) {
  const listed = (files ?? (await request('', {}, session)).files).find(file => file.name === name);
  if (!listed) return { version: null };
  const cloud = await request(pathFor(name), {}, session);
  if (cloud.content === content) return binaries === undefined ? { adopt: cloud.version } : { version: cloud.version };
  const when = new Date(listed.updatedAt).toLocaleString();
  const lines = (cloud.content.match(/\n/g)?.length ?? 0) + 1;
  const heading = changed
    ? `Your account copy of ${name} changed after this tab last saved it (for example in another tab or on another computer).`
    : `Your account already has a different ${name} (${lines} line${lines === 1 ? '' : 's'}, last saved ${when}).`;
  return confirm(`${heading}\n\nOK replaces the account copy with the text in this editor.\nCancel keeps the account copy unchanged; your edits stay in this browser.`)
    ? { version: cloud.version } : false;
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
    await putCloudSource(source, link.version, session);
    return true;
  }
  let version = linked ? link.version : undefined;
  for (let attempt = 0; ; attempt++) {
    if (version === undefined) {
      const review = await reviewCloudCopy(source, attempt ? undefined : files, session, attempt > 0 || conflicted.has(name));
      if (!review) return false;
      if (review.adopt) {
        if (session !== getSessionId()) throw new Error('Your sign-in changed. Try saving again.');
        setLink(name, doc, review.adopt);
        if (writtenRevisions.get(name) !== review.adopt) writtenRevisions.delete(name);
        return true;
      }
      version = review.version;
    }
    try {
      await putCloudSource(source, version, session);
      return true;
    } catch (error) {
      // Someone else changed the account copy: review it again before replacing it.
      if (error.status !== 409 || attempt) throw error;
      version = undefined;
    }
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
        if (session !== getSessionId() || !dialog.open || !status.isConnected) return;
        const doc = openSource(source);
        if (doc !== false && doc !== undefined) {
          setLink(source.name, doc, source.version);
          if (writtenRevisions.get(source.name) !== source.version) writtenRevisions.delete(source.name);
        }
      })), action('Delete', async () => {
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
