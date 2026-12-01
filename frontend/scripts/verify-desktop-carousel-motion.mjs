import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright'); }
catch { playwright = require(resolve(dirname(process.execPath), '..', 'node_modules', 'playwright')); }

const site = new URL(process.argv[2] ?? 'http://127.0.0.1:4173');
const baseline = process.argv.includes('--baseline');
assert.ok(['127.0.0.1', 'localhost'].includes(site.hostname) || site.origin === 'https://dev.modocultiva.goodmorning.mx');
const browser = await playwright.chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const { width, height, touch = false, reduced = false } of [
    { width: 874, height: 678 },
    { width: 1440, height: 900 },
    { width: 390, height: 844, touch: true },
    { width: 820, height: 850, touch: true },
    { width: 874, height: 678, reduced: true },
  ]) {
    const context = await browser.newContext({
      viewport: { width, height }, isMobile: touch, hasTouch: touch, locale: 'es-MX',
      reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block',
    });
    try {
      await context.addInitScript(() => {
        const visitor = 'synthetic-carousel-motion-visitor';
        localStorage.setItem('modoCultiva_welcomeVisitorId', visitor);
        localStorage.setItem(`modo-cultiva:welcome-intro:v1:guest:${visitor}`, '{"version":1,"completed":true}');
      });
      await context.route('**/*', route => {
        const request = route.request();
        return new URL(request.url()).origin === site.origin && !['fetch', 'xhr', 'eventsource'].includes(request.resourceType())
          ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      await page.clock.install({ time: new Date('2026-12-01T12:00:00Z') });
      await page.clock.pauseAt(new Date('2026-12-01T12:00:01Z'));
      await page.goto(site.href, { waitUntil: 'domcontentloaded' });
      const carousel = page.locator('.circular-carousel[data-ready]');
      const pause = carousel.locator('.home-carousel-rotation');
      const controls = carousel.locator('.circular-carousel__controls');
      const camera = carousel.locator('.circular-carousel__camera');
      assert.equal(await carousel.locator('.home-mode-card').count(), 12);
      assert.equal(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), !touch);

      await page.clock.runFor(1600);
      if (!reduced) await pause.click();
      await page.clock.runFor(1200);
      const box = await carousel.boundingBox();
      const middleX = box.x + box.width / 2;
      const upperY = Math.max(4, box.y + 10);
      const lowerY = Math.min(box.y + box.height - 72, height - 16);
      const middleY = box.y + box.height / 2;
      const moveAndMeasure = async (x, y) => {
        await page.mouse.move(x, y);
        await page.clock.runFor(2400);
        return camera.evaluate(element => {
          const card = element.querySelector('.home-mode-card[tabindex="0"]').getBoundingClientRect();
          const angle = axis => parseFloat(element.style.transform.split(`rotate${axis}(`)[1]);
          return { pitch: angle('X'), yaw: angle('Y'), centerY: (card.top + card.bottom) / 2 };
        });
      };
      const up = await moveAndMeasure(middleX, upperY);
      const down = await moveAndMeasure(middleX, lowerY);
      const left = await moveAndMeasure(box.x + box.width * .23, middleY);
      const right = await moveAndMeasure(box.x + box.width * .77, middleY);
      const pitchTravel = Math.abs(up.pitch - down.pitch);
      const verticalTravel = Math.abs(up.centerY - down.centerY);
      const yawTravel = Math.abs(left.yaw - right.yaw);
      if (reduced) assert.deepEqual([pitchTravel, verticalTravel, yawTravel], [0, 0, 0], 'Reduced motion keeps the camera still');
      else {
        assert.ok(yawTravel > 8.5, 'Horizontal parallax remains at its existing strength');
        if (baseline || touch) assert.ok(pitchTravel > 5, 'Reference or touch-primary profile retains the original pitch curve');
        else assert.ok(pitchTravel < .18 && verticalTravel < 2.5, `Desktop still moves too much: ${pitchTravel}deg, ${verticalTravel}px`);
      }

      if (touch) {
        await page.mouse.move(0, 0); // Remove the synthetic mouse contribution before a real touch.
        await page.clock.runFor(2400);
        const initial = Number((await controls.locator('span').textContent()).split('/')[0]);
        const cdp = await context.newCDPSession(page);
        const y = Math.round(middleY);
        const start = Math.round(box.x + box.width * .74);
        const end = Math.round(box.x + box.width * .23);
        const touchAt = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
        await touchAt('touchStart', start);
        for (let i = 1; i <= 8; i++) {
          await touchAt('touchMove', Math.round(start + (end - start) * i / 8));
          await page.clock.runFor(25);
        }
        await touchAt('touchEnd');
        await page.clock.runFor(1300);
        const final = Number((await controls.locator('span').textContent()).split('/')[0]);
        assert.equal(final, initial % 12 + 1, 'A left swipe still advances exactly one mobile card');
        assert.ok(Math.abs(parseFloat((await camera.evaluate(el => el.style.transform)).split('rotateX(')[1])) < .012, 'Touch does not tilt the camera');
        await cdp.detach();
      }
      assert.equal(await carousel.evaluate(el => el.scrollTop), 0);
      console.log(JSON.stringify({ url: site.origin, width, touch, reduced, pitchDegrees: Number(pitchTravel.toFixed(3)), verticalPx: Number(verticalTravel.toFixed(2)), yawDegrees: Number(yawTravel.toFixed(2)) }));
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
