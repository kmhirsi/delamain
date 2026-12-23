const TAU = 2 * Math.PI;

export const FOLLOW = 18;

export function settle(x, v, dt, omega = FOLLOW) {
  const decay = Math.exp(-omega * dt);
  const pull = v + omega * x;
  const next = x + pull * dt;
  return [next * decay, (pull - omega * next) * decay];
}

export const nearest = (angle) => angle - TAU * Math.round(angle / TAU);
