const ARROWS = { up: '\u001B[A', down: '\u001B[B' };

export function touchScroll({ holder, term, type }) {
  let last = null;
  let left = 0;
  holder.addEventListener(
    'touchstart',
    ({ touches }) => {
      last = touches.length === 1 ? touches[0].clientY : null;
      left = 0;
    },
    { passive: true },
  );
  holder.addEventListener(
    'touchmove',
    (event) => {
      if (last === null || event.touches.length !== 1) {
        return;
      }
      const y = event.touches[0].clientY;
      const tall = holder.clientHeight / term.rows;
      left += last - y;
      last = y;
      const lines = Math.trunc(left / tall);
      if (lines === 0) {
        return;
      }
      left -= lines * tall;
      if (term.buffer.active.type === 'normal') {
        term.scrollLines(lines);
      } else {
        type((lines > 0 ? ARROWS.down : ARROWS.up).repeat(Math.abs(lines)));
      }
      event.preventDefault();
    },
    { passive: false },
  );
}
