/**
 * Draws NaiView's PNG images from the logo mark in public/favicon.svg, using the system Chrome:
 *   public/assets/logo-512.png      logo for search engines (Organization JSON-LD)
 *   public/brand/email-logo.png     logo in emails (shown at 28 px; drawn at 2x for sharp screens)
 *   public/apple-touch-icon.png     home-screen icon on iPhones (180 x 180, no transparency)
 *   public/assets/og-v1.png         the picture shown when a NaiView link is shared (1200 x 630)
 * Run after changing the logo: npm run images
 * If the share picture changes, save it under a new name (og-v2.png) and update layout.tsx,
 * because files in /assets/ are cached for a year.
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const mark = readFileSync('public/favicon.svg', 'utf8');
// A page opened with setContent cannot read file:// URLs, so the font travels inside the page.
const font = `data:font/woff2;base64,${readFileSync('public/assets/fonts/inter-latin.woff2').toString('base64')}`;
const base = `<style>@font-face{font-family:Inter;src:url(${font}) format('woff2');font-weight:100 900}
*{margin:0;box-sizing:border-box}body{font-family:Inter,sans-serif}svg{display:block}</style>`;

const pages: { out: string; w: number; h: number; html: string }[] = [
  {
    out: 'public/assets/logo-512.png',
    w: 512,
    h: 512,
    html: `${base}<body style="background:transparent">${mark.replace('<svg ', '<svg width="512" height="512" ')}</body>`,
  },
  {
    out: 'public/brand/email-logo.png',
    w: 56,
    h: 56,
    html: `${base}<body style="background:transparent">${mark.replace('<svg ', '<svg width="56" height="56" ')}</body>`,
  },
  {
    out: 'public/apple-touch-icon.png',
    w: 180,
    h: 180,
    // iOS rounds the corners itself, so the square is filled edge to edge.
    html: `${base}<body style="background:#0F5F5C">${mark.replace('rx="9"', 'rx="0"').replace('<svg ', '<svg width="180" height="180" ')}</body>`,
  },
  {
    out: 'public/assets/og-v1.png',
    w: 1200,
    h: 630,
    // Wordmark as in the header: "Nai" in ink, "View" in teal, on the light page colour.
    html: `${base}<body style="width:1200px;height:630px;background:#F6F8F9;color:#101828;padding:80px 96px 0;display:flex;flex-direction:column;justify-content:space-between;border-bottom:24px solid #0F5F5C">
      <div style="display:flex;align-items:center;gap:22px">
        ${mark.replace('<svg ', '<svg width="88" height="88" ')}
        <span style="font-size:60px;font-weight:800;letter-spacing:-1.2px">Nai<span style="color:#0F5F5C">View</span></span>
      </div>
      <div style="padding-bottom:72px">
        <div style="font-size:58px;font-weight:700;line-height:1.12;letter-spacing:-1.2px">Reviews you can check, for business<br>software and services in India.</div>
        <div style="margin-top:26px;font-size:27px;color:#667085">Every review is checked before it goes live. Money never changes a rating.</div>
      </div>
    </body>`,
  },
];

const browser = await chromium.launch({ channel: 'chrome' });
for (const p of pages) {
  const page = await browser.newPage({ viewport: { width: p.w, height: p.h } });
  await page.setContent(p.html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: p.out, omitBackground: p.out.endsWith('logo-512.png') || p.out.endsWith('email-logo.png') });
  await page.close();
  console.log(`wrote ${p.out}`);
}
await browser.close();
