const EASING = 'cubic-bezier(0.3, 0.7, 0.2, 1)';
const GROW = 420;
const SHRINK = 280;
const CARRY = 600;
const TURN = 700;

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function grow(box, card, back = false) {
  if (!card?.isConnected || calm()) {
    return null;
  }
  const from = card.getBoundingClientRect();
  const to = box.getBoundingClientRect();
  if (!from.width || !to.width) {
    return null;
  }
  const scale = `scale(${from.width / to.width}, ${from.height / to.height})`;
  const small = {
    transformOrigin: '0 0',
    transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) ${scale}`,
    opacity: 0,
  };
  const full = { transformOrigin: '0 0', transform: 'none', opacity: 1 };
  const frames = back ? [full, small] : [small, { opacity: 1, offset: 0.45 }, full];
  return box.animate(frames, { duration: back ? SHRINK : GROW, easing: EASING });
}

export function carry(el, from) {
  if (!el || !from || calm()) {
    return;
  }
  const to = el.getBoundingClientRect();
  const shift = `translate(${from.x - to.x}px, ${from.y - to.y}px)`;
  el.animate([{ translate: '0 0', transform: shift }, { transform: 'none' }], { duration: CARRY, easing: EASING });
}

export function turn(el) {
  clearTimeout(el.turning);
  el.classList.remove('ex-turn');
  el.getBoundingClientRect();
  el.classList.add('ex-turn');
  el.turning = setTimeout(() => el.classList.remove('ex-turn'), TURN);
}
