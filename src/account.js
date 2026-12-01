const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const controls = document.createElement('div');
controls.className = 'account-controls';
let clerkClient;

export function attachAccountControls(slot) {
  if (publishableKey) slot.replaceWith(controls);
}

function loadClerkUi(key) {
  const domain = atob(key.split('_')[2]).slice(0, -1);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://${domain}/npm/@clerk/ui@1/dist/ui.browser.js`;
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Clerk UI failed to load'));
    document.head.append(script);
  });
}

export function getSessionId() {
  return clerkClient?.session?.id;
}

export async function getSessionToken() {
  return clerkClient?.session?.getToken();
}

export async function initializeAccountControls(openCloudFiles) {
  if (!publishableKey) return;
  try {
    const [{ Clerk }] = await Promise.all([import('@clerk/clerk-js'), loadClerkUi(publishableKey)]);
    const clerk = new Clerk(publishableKey);
    await clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
    clerkClient = clerk;
    let profile = null;
    let signedIn;
    function update() {
      const next = Boolean(clerk.user);
      if (signedIn === next) return;
      signedIn = next;
      if (profile) clerk.unmountUserButton(profile);
      controls.replaceChildren();
      profile = null;
      if (signedIn) {
        const cloud = document.createElement('button');
        cloud.type = 'button';
        cloud.className = 'btn btn-sm btn-outline-secondary';
        cloud.textContent = 'Cloud files';
        cloud.addEventListener('click', openCloudFiles);
        controls.append(cloud);
        profile = document.createElement('div');
        controls.append(profile);
        clerk.mountUserButton(profile);
      } else {
        for (const [label, open] of [['Sign in', () => clerk.openSignIn()], ['Sign up', () => clerk.openSignUp()]]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn btn-sm btn-outline-secondary';
          button.textContent = label;
          button.addEventListener('click', open);
          controls.append(button);
        }
      }
    }
    clerk.addListener(update);
    update();
    const url = new URL(location.href);
    if (url.searchParams.has('sign-in')) {
      url.searchParams.delete('sign-in');
      history.replaceState(history.state, '', url);
      if (!clerk.user) clerk.openSignIn();
    }
  } catch (error) {
    console.warn('Unable to start Clerk sign-in', error);
    controls.textContent = 'Sign-in unavailable';
  }
}
