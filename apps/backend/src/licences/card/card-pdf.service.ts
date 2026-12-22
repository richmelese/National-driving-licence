import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { existsSync } from 'fs';
import type { Browser, Page } from 'puppeteer-core';

const RENDER_TIMEOUT_MS = 15_000;

const CANDIDATES: Record<string, string[]> = {
  win32: ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
  linux: ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'],
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
};

/** CHROME_PATH, else the first installed Edge/Chrome/Chromium for this platform. */
export function resolveChromePath(): string | null {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return (CANDIDATES[process.platform] ?? []).find((p) => existsSync(p)) ?? null;
}

/**
 * The only place that touches Chromium: HTML in, PDF (or PNG) bytes out.
 * One shared browser (started lazily on first use), one short-lived page per render.
 * Swapping to Gotenberg later means replacing only this service.
 */
@Injectable()
export class CardPdfService implements OnModuleDestroy {
  private readonly logger = new Logger(CardPdfService.name);
  private browser: Promise<Browser> | null = null;

  private getBrowser(): Promise<Browser> {
    if (!this.browser) {
      const executablePath = resolveChromePath();
      if (!executablePath) return Promise.reject(new Error('No Chromium/Chrome/Edge found: set CHROME_PATH'));
      // Loaded on first render only (ES module; needs Node ≥ 22.12 require(esm)).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const puppeteer: typeof import('puppeteer-core').default = require('puppeteer-core').default ?? require('puppeteer-core');
      this.browser = puppeteer
        .launch({
          executablePath,
          headless: true,
          // Inside a container Chromium needs this; keep it off on dev machines.
          args: ['--disable-gpu', '--font-render-hinting=none', ...(process.env.PUPPETEER_NO_SANDBOX === 'true' ? ['--no-sandbox', '--disable-setuid-sandbox'] : [])],
        })
        .then((b) => {
          this.logger.log(`Card renderer started (${executablePath})`);
          b.on('disconnected', () => {
            this.browser = null;
          });
          return b;
        })
        .catch((err) => {
          this.browser = null;
          throw err;
        });
    }
    return this.browser;
  }

  /** Opens a page that may load nothing but data: URLs, with the card HTML in it. */
  private async open(html: string, scale = 1): Promise<Page> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    page.setDefaultTimeout(RENDER_TIMEOUT_MS);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = req.url();
      void (url.startsWith('data:') || url === 'about:blank' ? req.continue() : req.abort());
    });
    if (scale !== 1) await page.setViewport({ width: 324, height: 204, deviceScaleFactor: scale });
    await page.setContent(html, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
    // Fonts are embedded; wait until they are decoded so the PDF never falls back.
    await page.evaluateHandle('document.fonts.ready').catch(() => undefined);
    return page;
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout;
    return Promise.race([
      p.finally(() => clearTimeout(timer)),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Card rendering timed out after ${RENDER_TIMEOUT_MS / 1000} s`)), RENDER_TIMEOUT_MS);
      }),
    ]);
  }

  /** Renders the two-page CR80 document (85.6 mm × 53.98 mm). */
  render(html: string): Promise<Buffer> {
    return this.withTimeout(
      (async () => {
        const page = await this.open(html);
        try {
          const pdf = await page.pdf({
            width: '85.6mm',
            height: '53.98mm',
            printBackground: true,
            preferCSSPageSize: true,
            margin: { top: 0, right: 0, bottom: 0, left: 0 },
            timeout: RENDER_TIMEOUT_MS,
          });
          return Buffer.from(pdf);
        } finally {
          await page.close().catch(() => undefined);
        }
      })(),
    );
  }

  /** PNG of each card side (for previews and visual checks), at the given device scale. */
  screenshots(html: string, scale = 4): Promise<Buffer[]> {
    return this.withTimeout(
      (async () => {
        const page = await this.open(html, scale);
        try {
          const shots: Buffer[] = [];
          for (const el of await page.$$('section.page')) shots.push(Buffer.from(await el.screenshot({ type: 'png' })));
          return shots;
        } finally {
          await page.close().catch(() => undefined);
        }
      })(),
    );
  }

  async onModuleDestroy() {
    if (!this.browser) return;
    try {
      await (await this.browser).close();
    } catch (err) {
      this.logger.warn(`Chromium did not close cleanly: ${(err as Error).message}`);
    }
  }
}
