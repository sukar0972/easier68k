// Stand-in for src/clerk.js in the test build (test/ide/serve.js). It implements the
// part of the Clerk API that src/account.js uses, signs in one of two test users from
// a small modal, and mints tokens that only test/ide/fake-cloud.js accepts.
//
// It also keeps window.__fakeCloud, a copy of the fake server's store, current after
// every /api/files reply, so test/ide/ide.js can read the cloud synchronously.
export const USERS = { user_ada: 'Ada', user_grace: 'Grace' };
const KEY = 'fake-clerk:session';

const realFetch = window.fetch.bind(window);
let requested = 0, applied = 0;
async function refreshCloud() {
  const id = ++requested;
  try {
    const snapshot = await (await realFetch('/__fake-cloud')).json();
    // Overlapping refreshes: keep the one that was asked for last.
    if (id > applied) { applied = id; window.__fakeCloud = snapshot; }
  } catch { /* the next reply retries */ }
}
window.fetch = async (input, init) => {
  const response = await realFetch(input, init);
  if (new URL(String(input instanceof Request ? input.url : input), location.href).pathname.startsWith('/api/files')) await refreshCloud();
  return response;
};

function stored() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return value && Object.hasOwn(USERS, value.user) && /^sess_\w+$/.test(value.sid) ? value : null;
  } catch { return null; }
}

class FakeClerk {
  #listeners = new Set();
  #signedIn = stored();
  #modal = null;

  get user() { return this.#signedIn && { id: this.#signedIn.user, firstName: USERS[this.#signedIn.user] }; }
  get session() {
    const current = this.#signedIn;
    return current && { id: current.sid, getToken: async () => `fake.${current.user}.${current.sid}` };
  }
  addListener(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  #emit() { for (const listener of this.#listeners) listener({ user: this.user, session: this.session }); }

  signIn(user) {
    this.#signedIn = { user, sid: `sess_${crypto.randomUUID().replaceAll('-', '')}` };
    localStorage.setItem(KEY, JSON.stringify(this.#signedIn));
    this.#emit();
  }
  async signOut() {
    this.#signedIn = null;
    localStorage.removeItem(KEY);
    this.#emit();
  }

  #open(title) {
    this.#modal?.remove();
    const modal = document.createElement('dialog');
    modal.className = 'fake-clerk-modal';
    modal.setAttribute('aria-label', `${title} (test)`);
    const heading = document.createElement('h2');
    heading.textContent = `${title} (test)`;
    modal.append(heading);
    for (const [user, name] of Object.entries(USERS)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.fakeUser = user;
      button.textContent = `Continue as ${name}`;
      button.addEventListener('click', () => { modal.close(); modal.remove(); this.signIn(user); });
      modal.append(button);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => { modal.close(); modal.remove(); });
    modal.append(cancel);
    document.body.append(modal);
    modal.showModal();
    this.#modal = modal;
  }
  openSignIn() { this.#open('Sign in'); }
  openSignUp() { this.#open('Sign up'); }

  mountUserButton(element) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm btn-outline-secondary';
    button.dataset.fakeSignOut = '';
    button.textContent = `Sign out ${this.user?.firstName ?? ''}`.trim();
    button.addEventListener('click', () => this.signOut());
    element.replaceChildren(button);
  }
  unmountUserButton(element) { element.replaceChildren(); }
}

export async function loadClerk() {
  if (localStorage.getItem('fake-clerk:fail')) throw new Error('fake Clerk configured to fail');
  return new FakeClerk();
}

// Top-level await: main.js renders only after this, so a ready page always has the snapshot.
await refreshCloud();
