export const FRAME_MS = 33;

export function thin(reel) {
  const kept = [];
  reel.forEach((frame, n) => {
    const last = kept.at(-1);
    const fresh = !last || (frame.at - last.at >= FRAME_MS && !frame.data.equals(last.data));
    if (fresh || n === reel.length - 1) {
      kept.push(frame);
    }
  });
  return kept;
}
