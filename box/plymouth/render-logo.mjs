import { chromium } from 'playwright-core'
// Renders box/plymouth/logo.png: the web UI's logo (app/ui/styles.ts .logo/.logo-mark) at k times its size,
// drawn for a 2160-pixel-high screen (tms.script scales it), plus preview.png (not kept). Needs Chrome over CDP.
const out = new URL('.', import.meta.url).pathname
const k = 10
const font = 'data:font/woff2;base64,' + (await import('node:fs')).readFileSync(new URL('../../public/fonts/figtree-latin.woff2', import.meta.url)).toString('base64')
const css = `
@font-face { font-family: Figtree; font-weight: 400 800; src: url(${font}) format('woff2'); }
html, body { margin: 0; background: transparent; }
.logo { display: inline-flex; align-items: center; gap: ${10 * k}px; padding: ${4 * k}px; font: 800 ${22 * k}px/1 Figtree; letter-spacing: -0.02em; color: #f5f5f7; }
.logo-mark { width: ${28 * k}px; height: ${28 * k}px; border-radius: ${4 * k}px; background: #f43e37; flex: none; }
.screen { width: 1920px; height: 1080px; background: #16171a; display: flex; align-items: center; justify-content: center; }`
let browser = await chromium.connectOverCDP('http://localhost:9222')
let ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } })
let page = await ctx.newPage()
await page.setContent(`<style>${css}</style><div class="logo" id="l"><span class="logo-mark"></span>TMS</div>`)
await page.evaluate(() => document.fonts.ready)
await page.locator('#l').screenshot({ path: `${out}/logo.png`, omitBackground: true })
await page.setContent(`<style>${css}</style><div class="screen"><div class="logo"><span class="logo-mark"></span>TMS</div></div>`)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: `${out}/preview.png` })
console.log(await page.evaluate(() => document.fonts.check('800 110px Figtree')))
await ctx.close(); await browser.close()
