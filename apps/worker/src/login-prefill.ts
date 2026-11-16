import type { Frame, Page } from 'playwright';

// F1.5: fills the saved portal username into the portal's own login form, so the owner only types the
// password and clicks Login. Never the password (the API does not hand it out), never submits the form,
// never touches a captcha. Works without per-portal selectors: it waits for a visible password field and
// fills the username field that belongs to it.

// Runs inside the page. Kept as a plain string so the TypeScript loader cannot inject helpers that do not
// exist in the browser (same reason as EXTRACT_CARDS in connectors/browser.ts).
const FILL_USERNAME = `(username) => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.disabled;
  };
  const password = Array.from(document.querySelectorAll('input[type=password]')).find(visible);
  if (!password) return false;
  const scope = password.form || password.closest('form, [role=dialog], dialog, section, div') || document;
  const candidates = Array.from(scope.querySelectorAll(
    'input[autocomplete=username], input[type=email], input[name*=user i], input[name*=mail i], input[name*=login i], input[id*=user i], input[id*=mail i], input[id*=login i], input[type=text]'
  )).filter((el) => el !== password && visible(el) && !el.readOnly);
  const field = candidates[0];
  // Fill once per field, and only when empty: never overwrite what the owner typed.
  if (!field || field.value !== '' || field.dataset.ahPrefilled) return false;
  field.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(field, username); // through the native setter, so React/Vue forms notice the change
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  field.dataset.ahPrefilled = '1';
  password.focus();
  return true;
}`;

/** Fills `username` into the login form of this frame, if one is showing. True when it filled. */
export async function fillUsername(frame: Frame, username: string): Promise<boolean> {
  try {
    return (await frame.evaluate(`(${FILL_USERNAME})(${JSON.stringify(username)})`)) as boolean;
  } catch {
    return false; // frame navigated or detached mid-check
  }
}

/**
 * Checks the page and its frames every second (login forms are often pop-ups or iframes that appear
 * later) and fills the username wherever a login form shows up. Returns a function that stops it.
 */
export function prefillUsername(page: Page, username: string, onFilled?: () => void): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running || page.isClosed()) return;
    running = true;
    void Promise.all(page.frames().map((f) => fillUsername(f, username)))
      .then((filled) => {
        if (filled.some(Boolean)) onFilled?.();
      })
      .finally(() => {
        running = false;
      });
  }, 1000);
  return () => clearInterval(timer);
}
