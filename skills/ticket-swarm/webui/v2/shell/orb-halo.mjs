import { TAU, bell, clamp, frac } from './orb-maths.mjs';

export const HALOS = {
  open: { ink: 'blue' },
  call: { ink: 'amber', lap: 1.6 },
  ask: { ink: 'amber', lap: 1.6, laps: 3 },
  stuck: { ink: 'amber' },
  stopped: { ink: 'grey' },
  dead: { ink: 'red' },
  invite: { ink: 'blue', lap: 2.4 },
};

const REACH = 0.47;
const FADE_S = 0.2;
const FILL_PER_S = 6;
const CALM_S = 0.4;

const turnsLeft = ({ lap, laps = Infinity }, spun) => lap * laps - spun;

export const haloCount = (size) => Math.round(clamp(size * 0.78, 12, 72));

const dotRadius = (size) => 0.52 + 0.0085 * size;

export const gaugeInk = (share) => (share >= 0.9 ? 'red' : share >= 0.7 ? 'amber' : 'blue');

export class Halo {
  constructor() {
    this.name = null;
    this.k = 0;
    this.fill = 0;
    this.ink = 'blue';
    this.spun = 0;
  }

  step({ halo = null, gauge = null } = {}, dt = 0, snap = false) {
    const want = HALOS[halo] ? halo : null;
    const share = clamp(Number(gauge) || 0);
    const was = this.name;
    if (snap) {
      Object.assign(this, { name: want, k: want ? 1 : 0, fill: share });
    } else if (this.name !== want && this.k > 0) {
      this.k = Math.max(0, this.k - dt / FADE_S);
    } else {
      this.name = want;
      this.k = want ? Math.min(1, this.k + dt / FADE_S) : 0;
      const gap = share - this.fill;
      this.fill = Math.abs(gap) < 0.002 ? share : this.fill + gap * Math.min(1, FILL_PER_S * dt);
    }
    this.ink = share > 0 ? gaugeInk(share) : this.ink;
    const kind = HALOS[this.name];
    this.spun = this.name === was ? this.spun + dt : 0;
    if (snap && kind?.laps) {
      this.spun = kind.lap * kind.laps;
    }
    const turning = Boolean(kind?.lap) && this.k > 0 && turnsLeft(kind, this.spun) > 0;
    return turning || this.name !== want || this.k !== (want ? 1 : 0) || this.fill !== share;
  }

  dots(size, time, out = []) {
    const n = haloCount(size);
    const half = size / 2;
    const reach = size * REACH;
    const r = dotRadius(size);
    const kind = HALOS[this.name];
    const lit = this.fill * n;
    const light = kind?.lap ? clamp(turnsLeft(kind, this.spun) / CALM_S) : 0;
    for (let j = 0; j < n; j++) {
      const a = -Math.PI / 2 + (j / n) * TAU;
      const x = half + reach * Math.cos(a);
      const y = half + reach * Math.sin(a);
      if (kind && this.k > 0) {
        const head = light > 0 ? light * bell(frac(j / n - time / kind.lap) - 0.5, 0.16) : 0;
        out.push({
          x,
          y,
          r: r * (1 + 0.5 * head),
          a: this.k * (0.62 + 0.38 * head),
          heat: 0.7 * head,
          ink: kind.ink,
          share: 1,
        });
      } else if (!kind && lit > j) {
        out.push({ x, y, r, a: 0.9 * clamp(lit - j), heat: 0, ink: this.ink, share: 1 });
      }
    }
    return out;
  }
}
