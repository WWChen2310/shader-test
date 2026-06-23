import { test, expect, type Page } from '@playwright/test';

const EXAMPLES = [
  '01-procedural-plasma',
  '02-raymarch-sdf',
  '03-post-edge-detect',
];

async function selectExample(page: Page, id: string): Promise<void> {
  await page.selectOption('#example-select', id);
  await page.waitForTimeout(200);
}

async function canvasHasNonBlackPixels(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#main-canvas');
    if (!canvas) return false;
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    const pixels = new Uint8Array(4);
    gl.readPixels(
      Math.floor(canvas.width / 2), Math.floor(canvas.height / 2),
      1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels
    );
    return (pixels[0]! + pixels[1]! + pixels[2]!) > 0;
  });
}

test.describe('Shader Test Harness smoke tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#example-select');
    await page.waitForTimeout(300);
  });

  test('page loads with toolbar and canvas', async ({ page }) => {
    await expect(page.locator('#toolbar')).toBeVisible();
    await expect(page.locator('#main-canvas')).toBeVisible();
    await expect(page.locator('#example-select')).toBeVisible();
  });

  test('all webgl2 examples are listed in selector', async ({ page }) => {
    const options = await page.locator('#example-select option').allTextContents();
    const ids = options.map(t => t.split(' — ')[0]!.trim());
    for (const id of EXAMPLES) {
      expect(ids).toContain(id);
    }
  });

  for (const id of EXAMPLES) {
    test(`${id} compiles and renders non-black output`, async ({ page }) => {
      await selectExample(page, id);

      const errorVisible = await page.locator('#error-console.visible').isVisible();
      expect(errorVisible, `Error console visible for ${id}`).toBe(false);

      const hasPixels = await canvasHasNonBlackPixels(page);
      expect(hasPixels, `Canvas is black for ${id}`).toBe(true);
    });
  }

  test('FPS counter is non-empty after a second', async ({ page }) => {
    await page.waitForTimeout(1200);
    const fps = await page.locator('#fps').textContent();
    expect(fps?.trim().length).toBeGreaterThan(0);
  });
});
