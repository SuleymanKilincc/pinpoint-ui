// The arithmetic behind element screenshots: where a pinned box lands in a captured frame, how big
// its image is, and what Claude charges for it. The capture itself needs a real browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateImageTokens, fitImages, imageTokens, MAX_IMAGE_BASE64, MAX_IMAGES, planCrop } from '../src/index.ts'

test('image tokens follow Claude\'s 28×28 patch rule', () => {
  assert.equal(imageTokens(28, 28), 1)
  assert.equal(imageTokens(29, 28), 2)
  assert.equal(imageTokens(200, 200), 64)
  assert.equal(imageTokens(1000, 1000), 1296)
  assert.equal(imageTokens(0, 50), 0)
})

test('a crop is padded, clipped to the viewport, and mapped onto a 2× frame', () => {
  const viewport = { width: 1280, height: 800 }
  const frame = { width: 2560, height: 1600 }
  const plan = planCrop({ left: 100, top: 50, width: 120, height: 40 }, viewport, frame)!
  assert.deepEqual(plan, { sx: 184, sy: 84, sw: 272, sh: 112, width: 136, height: 56 })

  // At the top-left corner the padding is cut off instead of reaching outside the frame
  const corner = planCrop({ left: 0, top: 0, width: 50, height: 20 }, viewport, frame)!
  assert.equal(corner.sx, 0)
  assert.equal(corner.sy, 0)
  assert.equal(corner.width, 58)

  assert.equal(planCrop({ left: 2000, top: 0, width: 50, height: 20 }, viewport, frame), undefined)
})

test('big elements shrink to the long-side cap, keeping their shape', () => {
  const plan = planCrop({ left: 0, top: 0, width: 1280, height: 640 }, { width: 1280, height: 800 }, { width: 1280, height: 800 }, { padding: 0, maxSide: 800 })!
  assert.equal(plan.width, 800)
  assert.equal(plan.height, 400)
  assert.equal(plan.sw, 1280)
})

test('the estimate measures an off-screen element as if it were scrolled into view', () => {
  const viewport = { width: 1280, height: 800 }
  const visible = estimateImageTokens({ left: 100, top: 100, width: 120, height: 40 }, viewport)
  const below = estimateImageTokens({ left: 100, top: 3000, width: 120, height: 40 }, viewport)
  assert.equal(visible, imageTokens(136, 56))
  assert.equal(below, visible)
})

test('the estimate reads a real DOMRect, whose width and height live on its prototype', () => {
  // A browser's getBoundingClientRect() result: spreading it loses width and height, which made
  // the panel show "images ≈NaN more" in Chrome
  class Rect {
    left: number
    top: number
    #size: [number, number]
    constructor(left: number, top: number, width: number, height: number) {
      this.left = left
      this.top = top
      this.#size = [width, height]
    }
    get width() { return this.#size[0] }
    get height() { return this.#size[1] }
  }
  const viewport = { width: 1280, height: 800 }
  assert.equal(estimateImageTokens(new Rect(100, 100, 120, 40), viewport), imageTokens(136, 56))
  assert.equal(estimateImageTokens(new Rect(100, 3000, 120, 40), viewport), imageTokens(136, 56))
})

test('screenshots past the server\'s limits are left out, so the text is never refused with them', () => {
  const shot = (pin: number, size = 100) => ({ pin, mimeType: 'image/webp' as const, data: 'A'.repeat(size), width: 10, height: 10 })
  const many = fitImages(Array.from({ length: MAX_IMAGES + 3 }, (_, i) => shot(i + 1)))
  assert.equal(many.images.length, MAX_IMAGES)
  assert.equal(many.dropped, 3)
  const big = fitImages([shot(1), shot(2, MAX_IMAGE_BASE64 + 4), shot(3)])
  assert.deepEqual(big.images.map(i => i.pin), [1, 3])
  assert.equal(big.dropped, 1)
})
