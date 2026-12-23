/** Pixels left to scroll before "More" shows: less than that is only a margin. */
const SLACK = 16;

/**
 * The results' buttons are pinned under the content (style.css `.results-actions`). When there is more
 * to see than fits, a "More" pill sits over them; tapping it (or scrolling to the end) takes it away.
 */
export function wireResultsMore() {
  const root = document.querySelector<HTMLElement>('#results')!;
  const panel = root.querySelector<HTMLElement>('.panel')!;
  const more = document.querySelector<HTMLElement>('#results-more')!;
  const update = () => {
    const left = panel.scrollHeight - panel.clientHeight - panel.scrollTop;
    const hide = left <= SLACK || root.classList.contains('mini');
    if (more.classList.contains('hidden') !== hide) more.classList.toggle('hidden', hide);
  };
  more.addEventListener('click', () => {
    const smooth = !document.body.classList.contains('reduce-motion');
    panel.scrollBy({ top: panel.clientHeight * 0.6, behavior: smooth ? 'smooth' : 'auto' });
  });
  panel.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(panel);
  // the board, the name box and rivals' times arrive after the screen opens
  new ResizeObserver(update).observe(root.querySelector<HTMLElement>('.results-body')!);
  // each new result starts at the top
  let shown = !root.classList.contains('hidden');
  new MutationObserver(() => {
    const now = !root.classList.contains('hidden');
    if (now && !shown) panel.scrollTop = 0;
    shown = now;
    update();
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
}
