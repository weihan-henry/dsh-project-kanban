import assert from 'node:assert/strict'
import test from 'node:test'
import { placeQuoteBubble } from '../src/client/bubble.js'

const base = { bubbleWidth: 220, bubbleHeight: 46, rootWidth: 600, rootHeight: 500 }

test('quote bubble appears just down-right of the marquee end point when there is room', () => {
  assert.deepEqual(placeQuoteBubble({ ...base, anchorX: 140, anchorY: 180 }), { left: 150, top: 190 })
})

test('quote bubble flips left near the right edge and above near the bottom edge', () => {
  assert.deepEqual(placeQuoteBubble({ ...base, anchorX: 560, anchorY: 180 }), { left: 330, top: 190 })
  assert.deepEqual(placeQuoteBubble({ ...base, anchorX: 140, anchorY: 490 }), { left: 150, top: 434 })
  assert.deepEqual(placeQuoteBubble({ ...base, anchorX: 560, anchorY: 490 }), { left: 330, top: 434 })
})

test('quote bubble clamps to a safe inner margin even for extreme anchors or narrow boards', () => {
  assert.deepEqual(placeQuoteBubble({ ...base, anchorX: 0, anchorY: 0 }), { left: 10, top: 10 })
  assert.deepEqual(placeQuoteBubble({ ...base, anchorX: 600, anchorY: 500 }), { left: 370, top: 444 })
  const narrow = placeQuoteBubble({ anchorX: 100, anchorY: 100, bubbleWidth: 280, bubbleHeight: 60, rootWidth: 300, rootHeight: 200 })
  assert.deepEqual(narrow, { left: 10, top: 110 })
})

test('flipped bubble never covers the anchor point when space allows', () => {
  const atRight = placeQuoteBubble({ ...base, anchorX: 585, anchorY: 200 })
  assert.equal(atRight.left + base.bubbleWidth <= 585, true)
  const atBottom = placeQuoteBubble({ ...base, anchorX: 200, anchorY: 490 })
  assert.equal(atBottom.top + base.bubbleHeight <= 490, true)
})
