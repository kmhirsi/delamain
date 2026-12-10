// The frames of a clip: the browser sends more than a clip needs.

/** The shortest time between two frames that are kept. */
export const FRAME_MS = 33;

/**
 * The frames of `reel` to keep: the first, the last, and between them one per `FRAME_MS` that differs from the
 * frame kept before it.
 * @template {{ data: Buffer, at: number }} F
 * @param {F[]} reel
 * @returns {F[]}
 */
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
