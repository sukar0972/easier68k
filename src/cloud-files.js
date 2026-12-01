import { getSessionToken } from './account.js';

async function request(path = '', options = {}) {
  const token = await getSessionToken();
  if (!token) throw new Error('Sign in to access cloud files.');
  const response = await fetch('/api/files' + path, {
    ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` },
  });
  if (response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? 'Cloud storage is unavailable.');
  return data;
}

const pathFor = name => '/' + encodeURIComponent(name);
const match = version => ({ 'If-Match': `"${version}"` });

export function openCloudFiles(dialog, activeSource, openSource) {
  const body = dialog.querySelector('[data-cloud-panel]');
  const status = body.querySelector('[role="status"]');
  const list = body.querySelector('ul');
  const save = body.querySelector('[data-cloud-save]');
  const { name, content } = activeSource;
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
    ({ files } = await request());
    list.replaceChildren();
    for (const file of files) {
      const row = document.createElement('li');
      row.className = 'd-flex align-items-center gap-2 py-1 flex-wrap';
      const label = document.createElement('span');
      label.textContent = file.name;
      label.className = 'me-auto text-break';
      row.append(label, action('Open', async () => {
        const source = await request(pathFor(file.name));
        if (dialog.open && status.isConnected) openSource(source);
      }), action('Delete', async () => {
        if (!confirm(`Delete the cloud copy of ${file.name}?`)) return;
        await request(pathFor(file.name), { method: 'DELETE', headers: match(file.version) });
        await refresh();
        status.textContent = 'Cloud copy deleted.';
      }));
      list.append(row);
    }
    status.textContent = files.length ? '' : 'No source files saved to your account yet.';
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

  save.addEventListener('click', () => perform(async () => {
    const existing = files.find(file => file.name === name);
    if (existing && !confirm(`Replace the cloud copy of ${name} with this file?`)) return;
    await request(pathFor(name), {
      method: 'PUT', body: content,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', ...(existing ? match(existing.version) : { 'If-None-Match': '*' }) },
    });
    await refresh();
    status.textContent = `Saved ${name} to your account.`;
  }));
  perform(refresh);
}
