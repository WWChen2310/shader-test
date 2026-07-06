import { expect, test, type Page } from '@playwright/test';

async function canvasSignature(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#main-canvas')!;
    const gl = canvas.getContext('webgl2')!;
    const coords = [[0.2, 0.2], [0.5, 0.3], [0.75, 0.5], [0.35, 0.75], [0.8, 0.8]];
    const pixel = new Uint8Array(4);
    const result: number[] = [];
    for (const [x, y] of coords) {
      gl.readPixels(
        Math.floor(canvas.width * x!),
        Math.floor(canvas.height * y!),
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixel,
      );
      result.push(pixel[0]!, pixel[1]!, pixel[2]!);
    }
    return result;
  });
}

test.describe('07-glacial-flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#example-select');
    await page.selectOption('#example-select', '07-glacial-flow');
    await page.waitForTimeout(350);
  });

  test('is listed, compiles, and evolves', async ({ page }) => {
    await expect(page.locator('#example-select option[value="07-glacial-flow"]')).toHaveCount(1);
    await expect(page.locator('#error-console.visible')).not.toBeVisible();

    const before = await canvasSignature(page);
    expect(before.some(channel => channel > 0)).toBe(true);
    expect(new Set(before).size).toBeGreaterThan(3);

    await page.waitForTimeout(500);
    const evolved = await canvasSignature(page);
    expect(evolved).not.toEqual(before);
  });

  test('survives and responds to a mouse stroke', async ({ page }) => {
    const before = await canvasSignature(page);
    const box = await page.locator('#main-canvas').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.65);
      await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.35, { steps: 16 });
    }
    await page.waitForTimeout(250);

    await expect(page.locator('#error-console.visible')).not.toBeVisible();
    const interacted = await canvasSignature(page);
    expect(interacted).not.toEqual(before);
  });
});
