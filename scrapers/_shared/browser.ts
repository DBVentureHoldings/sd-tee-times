import { chromium, type Browser, type BrowserContext } from "playwright";

let browser: Browser | null = null;
// Separate browser launched without --disable-blink-features=AutomationControlled,
// so sites can see it is automated. Used by scrapers that must not mask
// automation (WebTrac / Navy MWR, which carries bot-defense markup).
let plainBrowser: Browser | null = null;

export async function getBrowser(): Promise<Browser> {
  if (browser) return browser;
  browser = await chromium.launch({
    headless: true,
    args: ["--disable-blink-features=AutomationControlled"],
  });
  return browser;
}

const CONTEXT_OPTIONS = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  viewport: { width: 1280, height: 900 },
  locale: "en-US",
  timezoneId: "America/Los_Angeles",
};

export async function newPlainContext(): Promise<BrowserContext> {
  if (!plainBrowser) plainBrowser = await chromium.launch({ headless: true });
  return plainBrowser.newContext(CONTEXT_OPTIONS);
}

export async function newContext(): Promise<BrowserContext> {
  const b = await getBrowser();
  return b.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
  });
}

export async function closeBrowser(): Promise<void> {
  if (browser) {
    await browser.close();
    browser = null;
  }
  if (plainBrowser) {
    await plainBrowser.close();
    plainBrowser = null;
  }
}
