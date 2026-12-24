// Loads Clerk for account.js. The test build (test/ide/serve.js) swaps this module
// for test/ide/fake-clerk.js, so automated runs never reach a real auth instance.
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

/** Resolves to a loaded Clerk instance for the publishable key. */
export async function loadClerk(key) {
  const [{ Clerk }] = await Promise.all([import('@clerk/clerk-js'), loadClerkUi(key)]);
  const clerk = new Clerk(key);
  await clerk.load({
    ui: { ClerkUI: window.__internal_ClerkUICtor },
    // Without these, Clerk sends people to the landing page after they sign in.
    signInFallbackRedirectUrl: '/app/',
    signUpFallbackRedirectUrl: '/app/',
  });
  return clerk;
}
