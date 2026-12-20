/**
 * Place the quote bubble near a marquee's final corner. Prefer down-right,
 * flip to the opposite side before clamping when close to an edge, and always
 * keep the bubble inside the visible board/viewport bounds.
 */
export function placeQuoteBubble({
  anchorX, anchorY, bubbleWidth, bubbleHeight, rootWidth, rootHeight, margin = 10, gap = 10,
}) {
  let left = anchorX + gap
  let top = anchorY + gap
  if (left + bubbleWidth > rootWidth - margin) left = anchorX - gap - bubbleWidth
  if (top + bubbleHeight > rootHeight - margin) top = anchorY - gap - bubbleHeight
  left = Math.max(margin, Math.min(left, Math.max(margin, rootWidth - margin - bubbleWidth)))
  top = Math.max(margin, Math.min(top, Math.max(margin, rootHeight - margin - bubbleHeight)))
  return { left, top }
}
