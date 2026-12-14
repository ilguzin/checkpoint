import { test as base, expect, type Page } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const enabled = process.env.CHECKPOINT_NATIVE_TEST === '1';
const cfg = enabled ? JSON.parse(readFileSync('../.dev/native/access.json', 'utf8')) : {};
// Closing a browser can leave participants in LiveKit while it waits for a
// reconnect. Give each test its own meeting, including on retries.
const test = base.extend<{ roomId: string }>({
  roomId: async ({ request }, use) => {
    const headers = { Origin: cfg.publicURL };
    const login = await request.post(`${cfg.publicURL}/api/account/login`, {
      headers, data: { username: cfg.secondUsername, password: cfg.secondPassword },
    });
    await expect(login).toBeOK();
    const room = await request.post(`${cfg.publicURL}/api/rooms`, {
      headers, data: { name: 'Call layout', mode: 'meeting' },
    });
    await expect(room).toBeOK();
    const { id } = await room.json();
    try { await use(id); }
    finally {
      await expect(await request.post(`${cfg.publicURL}/api/rooms/${id}/close`, { headers })).toBeOK();
    }
  },
});
test.skip(!enabled, 'Requires isolated native fixture');
async function join(page: Page, name: string, roomId: string) {
  await page.goto(cfg.publicURL);
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Room ID or link', { exact: true }).fill(roomId);
  await page.getByRole('button', { name: 'Join session' }).click();
  await expect(page.locator('.call-connection')).toContainText('connected');
  await expect(page.getByRole('button', { name: 'Microphone', exact: true })).toBeVisible();
}
test('a raised hand follows the participant from the main tile to the camera strip', async ({ browser, roomId }) => {
  const speaker = await browser.newPage({ permissions: ['camera', 'microphone'] });
  const viewer = await browser.newPage();
  try {
    await join(speaker, 'Taylor', roomId);
    await join(viewer, 'Jordan', roomId);
    const hand = { name: 'Hand raised', exact: true };
    await speaker.locator('.dock-hand').click();
    await expect(speaker.locator('.participant-filmstrip').getByRole('img', hand)).toBeVisible();
    await expect(viewer.locator('.focused-tile').getByRole('img', hand)).toBeVisible();
    await speaker.bringToFront();
    await speaker.getByRole('button', { name: 'Camera', exact: true }).click();
    await speaker.locator('.dock-share').click();
    await expect(viewer.locator('.screen-tile video')).toBeVisible();
    const tile = viewer.locator('.participant-filmstrip .lk-participant-tile').filter({ hasText: 'Taylor' });
    await expect(tile.locator('video')).toBeVisible();
    await expect(tile.getByRole('img', hand)).toBeVisible();
    await expect(viewer.getByRole('img', hand)).toHaveCount(1);
    await speaker.locator('.dock-hand').click();
    await expect(viewer.getByRole('img', hand)).toHaveCount(0);
    await speaker.locator('.dock-share').click();
    await expect(viewer.locator('.focused-tile')).toBeVisible();
  } finally { await speaker.close(); await viewer.close(); }
});

test('screen sharing keeps the presentation visible across layout changes', async ({ browser, roomId }) => {
  const presenter = await browser.newPage({ permissions: ['camera', 'microphone'] });
  const viewer = await browser.newPage({ permissions: ['camera', 'microphone'] });
  try {
    await join(presenter, 'Morgan', roomId);
    await join(viewer, 'Riley', roomId);
    const strip = viewer.locator('.participant-filmstrip');
    const chat = viewer.locator('.dock-chat');
    const screen = viewer.locator('.screen-tile');
    const expand = viewer.getByRole('button', { name: 'View shared screen in full screen' });
    async function enterFullscreen() {
      await expand.click();
      await expect.poll(() => viewer.evaluate(() => !!document.fullscreenElement)).toBe(true);
    }
    await expect(strip).toHaveAttribute('data-lk-orientation', 'vertical');
    await chat.click();
    await expect(strip).toHaveAttribute('data-lk-orientation', 'horizontal');
    const speaker = (await viewer.locator('.focused-tile').boundingBox())!;
    expect((await strip.boundingBox())!.y).toBeGreaterThanOrEqual(speaker.y + speaker.height);
    await expect(expand).toHaveCount(0);

    await presenter.bringToFront();
    await presenter.locator('.dock-share').click();
    await expect(screen.locator('video')).toBeVisible();
    await expect(strip).toHaveCount(0);
    // Browsers without the Fullscreen API still support the in-tab layout.
    await presenter.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
    await presenter.locator('.screen-expand').click();
    await expect(presenter.locator('.session-controls')).toBeHidden();
    await presenter.keyboard.press('Escape');
    await expect(presenter.locator('.session-controls')).toBeVisible();
    await viewer.bringToFront();
    await chat.click();
    for (const [width, height] of [[1280, 900], [390, 844], [844, 390]]) {
      await viewer.setViewportSize({ width, height });
      await expect(strip.locator('.lk-participant-tile')).toHaveCount(2);
      await expect(strip).toHaveAttribute('data-lk-orientation', 'vertical');
      const image = (await screen.boundingBox())!;
      expect((await strip.boundingBox())!.x).toBeGreaterThanOrEqual(image.x + image.width);
      await expect(expand).toBeInViewport();
      await chat.click();
      await expect(strip).toHaveCount(0);
      const shared = (await screen.boundingBox())!;
      const panel = (await viewer.locator('.call-panel').boundingBox())!;
      expect(shared.x + shared.width <= panel.x || shared.y + shared.height <= panel.y).toBe(true);
      await chat.click();
    }
    await viewer.setViewportSize({ width: 1280, height: 900 });
    await enterFullscreen();
    await expect(strip).toHaveCount(0);
    await expect(viewer.locator('.session-controls')).toBeHidden();
    const dock = viewer.locator('.call-dock');
    await viewer.mouse.move(240, 200);
    await expect(dock).toHaveCSS('opacity', '0');
    await viewer.mouse.move(320, 240);
    await expect(dock).toHaveCSS('opacity', '1');
    await viewer.getByRole('button', { name: 'Choose Microphone' }).click();
    await expect(viewer.getByRole('menu', { name: 'Choose Microphone' })).toBeVisible();
    await chat.click();
    await expect(viewer.getByRole('complementary', { name: 'Chat' })).toBeVisible();
    await chat.click();
    await viewer.getByRole('button', { name: 'Exit full screen' }).click();
    await expect(strip).toBeVisible();
    await expect.poll(() => viewer.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await enterFullscreen();
    await viewer.evaluate(() => document.exitFullscreen());
    await expect(expand).toBeVisible();
    await enterFullscreen();
    await presenter.locator('.dock-share').click();
    await expect(screen).toHaveCount(0);
    await expect(viewer.locator('.focused-tile')).toBeVisible();
    await expect.poll(() => viewer.evaluate(() => !!document.fullscreenElement)).toBe(false);
  } finally { await presenter.close(); await viewer.close(); }
});

test('floating controls preserve video space and output mute is independent of the microphone', async ({ browser, roomId }) => {
  const one = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const two = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const a = await one.newPage(), b = await two.newPage();
  try {
    await join(a, 'Taylor', roomId);
    const mic = a.getByRole('button', { name: 'Microphone', exact: true });
    const output = a.getByRole('button', { name: 'Audio output', exact: true });
    await mic.click();
    await a.getByRole('button', { name: 'Camera', exact: true }).click();
    await output.click();
    await expect(output).toHaveAttribute('aria-pressed', 'false');
    await expect(mic).toHaveAttribute('data-lk-enabled', 'true');
    // A remote audio track arriving after mute must also start inaudible.
    await join(b, 'Jordan', roomId);
    await b.getByRole('button', { name: 'Microphone', exact: true }).click();
    await b.getByRole('button', { name: 'Camera', exact: true }).click();
    await expect.poll(() => a.locator('audio').count()).toBeGreaterThan(0);
    await expect.poll(() => a.locator('audio').evaluateAll(nodes => nodes.every(node => (node as HTMLAudioElement).volume === 0))).toBe(true);
    await output.click();
    await expect(output).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => a.locator('audio').evaluateAll(nodes => nodes.every(node => (node as HTMLAudioElement).volume === 1))).toBe(true);
    await expect(mic).toHaveAttribute('data-lk-enabled', 'true');
    mkdirSync('../.dev/ui-review', { recursive: true });
    for (const [width, height] of [[1440, 900], [390, 844], [320, 740], [844, 390]]) {
      await a.setViewportSize({ width, height });
      await expect.poll(() => a.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
      const top = await a.locator('.session-controls').boundingBox();
      const stage = await a.locator('.media-stage').boundingBox();
      const dock = await a.locator('.call-dock').boundingBox();
      expect(top!.height).toBeLessThanOrEqual(48);
      expect(stage!.height).toBeGreaterThan(height * 0.8);
      expect(dock!.y + dock!.height).toBeLessThanOrEqual(height);
      expect(dock!.x).toBeGreaterThanOrEqual(0);
      expect(dock!.x + dock!.width).toBeLessThanOrEqual(width);
      await a.screenshot({ path: `../.dev/ui-review/compact-call-${width}.png` });
    }
    await a.setViewportSize({ width: 320, height: 740 });
    await a.getByRole('button', { name: 'Meeting details' }).click();
    await expect(a.getByRole('button', { name: 'Share screen', exact: true })).toBeVisible();
    await expect(a.getByRole('button', { name: 'Raise hand', exact: true })).toBeVisible();
    await expect(a.getByRole('complementary', { name: 'Meeting details', exact: true }).getByRole('combobox')).toHaveCount(0);
    await a.getByRole('button', { name: 'Choose Microphone', exact: true }).click();
    await expect(a.getByRole('menu', { name: 'Choose Microphone', exact: true })).toBeVisible();
    await a.keyboard.press('Escape');
    await a.getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(a.getByLabel('Message', { exact: true })).toBeVisible();
    await expect(output).toBeVisible();
    await a.getByRole('button', { name: 'Close panel' }).click();
    for (const page of [a,b]) { await page.getByRole('button', { name: 'Leave', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Join a room' })).toBeVisible(); }
  } finally { await one.close(); await two.close(); }
});
