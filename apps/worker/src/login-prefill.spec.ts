import { chromium, type Browser, type Page } from 'playwright';
import { fillUsername } from './login-prefill.js';

// Real headless Chromium on hand-written pages; no portal is contacted.
describe('login prefill', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });
  afterAll(async () => {
    await browser.close();
  });
  beforeEach(async () => {
    page = await browser.newPage();
  });
  afterEach(async () => {
    await page.close();
  });

  const value = (selector: string) => page.locator(selector).inputValue();

  it('fills the username next to a visible password field, never the password', async () => {
    await page.setContent(`
      <input id="search" type="text" placeholder="Suche">
      <form><input id="mail" type="email" name="login_email"><input id="pw" type="password"></form>`);
    expect(await fillUsername(page.mainFrame(), 'tijana@example.com')).toBe(true);
    expect(await value('#mail')).toBe('tijana@example.com');
    expect(await value('#pw')).toBe('');
    expect(await value('#search')).toBe('');
  });

  it('does nothing while the login form is hidden (e.g. a closed pop-up)', async () => {
    await page.setContent(`<div style="display:none"><input id="u" name="username"><input type="password"></div>`);
    expect(await fillUsername(page.mainFrame(), 'me')).toBe(false);
    expect(await value('#u')).toBe('');
  });

  it('never overwrites what the owner typed, and fills a field only once', async () => {
    await page.setContent(`<form><input id="u" name="username"><input type="password"></form>`);
    await page.fill('#u', 'typed-by-hand');
    expect(await fillUsername(page.mainFrame(), 'saved')).toBe(false);
    expect(await value('#u')).toBe('typed-by-hand');

    await page.fill('#u', '');
    await page.evaluate(`document.querySelector('#u').dataset.ahPrefilled = '1'`);
    expect(await fillUsername(page.mainFrame(), 'saved')).toBe(false);
    expect(await value('#u')).toBe('');
  });

  it('fires input events, so script-driven forms see the value', async () => {
    await page.setContent(`
      <form><input id="u" autocomplete="username"><input type="password"></form>
      <script>window.seen = ''; document.querySelector('#u').addEventListener('input', (e) => { window.seen = e.target.value; });</script>`);
    await fillUsername(page.mainFrame(), 'me@example.com');
    expect(await page.evaluate('window.seen')).toBe('me@example.com');
  });

  it('fills a login form inside an iframe', async () => {
    await page.setContent(
      `<iframe srcdoc="<form><input id='u' name='email'><input type='password'></form>"></iframe>`,
    );
    const frame = page.frames()[1]!;
    await frame.waitForSelector('#u');
    expect(await fillUsername(frame, 'me@example.com')).toBe(true);
    expect(await frame.locator('#u').inputValue()).toBe('me@example.com');
  });
});
