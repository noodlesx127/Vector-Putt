// canvasUtils.ts — Shared canvas rendering utilities

/** Truncate text with ellipsis if it exceeds maxWidth in the current font. */
export function truncateText(
  tctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (tctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 0 && tctx.measureText(truncated + '\u2026').width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return truncated + '\u2026';
}
