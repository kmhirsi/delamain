{
  const kit = {};
  const SELECTOR =
    'a[href],button,[role=button],[role=tab],[role=menuitem],[role=treeitem],[role=link],[role=switch],summary,select,input[type=checkbox],input[type=radio],input[type=submit],[onclick]';
  kit.shown = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return (
      r.width > 2 &&
      r.height > 2 &&
      s.visibility !== 'hidden' &&
      s.display !== 'none' &&
      r.bottom > 0 &&
      r.top < innerHeight
    );
  };
  kit.within = (el) => {
    const child = el.querySelector('[aria-label],[title],img[alt]');
    return child?.getAttribute('aria-label') || child?.getAttribute('title') || child?.getAttribute('alt');
  };
  const said = (el) =>
    [...el.childNodes]
      .map((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) {
          return node.nodeType === Node.TEXT_NODE ? node.data : '';
        }
        return getComputedStyle(node).display === 'inline' ? said(node) : ` ${said(node)} `;
      })
      .join('');
  kit.words = (el) =>
    (
      el.getAttribute('aria-label') ||
      said(el).trim() ||
      el.getAttribute('title') ||
      el.value ||
      kit.within(el) ||
      el.getAttribute('href') ||
      ''
    )
      .trim()
      .replace(/\s+/gu, ' ')
      .slice(0, 60);
  kit.text = (el) => (el?.getAttribute('aria-label') || (el ? said(el) : '')).trim().replace(/\s+/gu, ' ').slice(0, 60);
  const visible = (selector) => [...document.querySelectorAll(selector)].filter(kit.shown);
  kit.leaves = (el) => {
    const href = el.getAttribute('href');
    if (!href || href.startsWith('#')) {
      return false;
    }
    try {
      const to = new URL(href, location.href);
      return (
        to.host !== location.host ||
        to.protocol !== location.protocol ||
        el.target === '_blank' ||
        el.hasAttribute('download')
      );
    } catch {
      return true;
    }
  };
  kit.goes = (el) => (el.getAttribute('href') ?? '').replace(/[_/]+/gu, ' ');
  const controlsOf = (danger) => {
    const seen = new Map();
    return [...document.querySelectorAll(SELECTOR)]
      .filter((el) => kit.shown(el) && !el.disabled)
      .map((el) => {
        const label = kit.words(el);
        const tag = el.tagName.toLowerCase();
        const key = `${tag}|${label}`;
        const nth = seen.get(key) ?? 0;
        seen.set(key, nth + 1);
        const r = el.getBoundingClientRect();
        return {
          el,
          label,
          tag,
          nth,
          external: kit.leaves(el),
          danger: danger.test(label) || danger.test(kit.goes(el)),
          box: { x: r.x / innerWidth, y: r.y / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight },
        };
      });
  };
  const look = (source, limit) => {
    const controls = controlsOf(new RegExp(source, 'iu'));
    const dialog = visible('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')[0] ?? null;
    const headings = visible('h1,h2,h3,[role=heading],legend').map(kit.text).filter(Boolean);
    const current = visible(
      '[aria-selected=true],[aria-current]:not([aria-current=false]),[aria-pressed=true],[aria-expanded=true]',
    )
      .map(kit.text)
      .slice(0, 8);
    const popups = visible('[role=menu],[role=listbox]').map(
      (el) =>
        el.getAttribute('aria-label') || el.querySelector('[role^=menuitem],[role=option]')?.textContent.trim() || '',
    );
    const route = location.hash.startsWith('#/') ? location.hash : location.pathname;
    const named = dialog
      ? kit.text(dialog.querySelector('h1,h2,h3,[role=heading]')) || kit.text(dialog).slice(0, 30)
      : '';
    const state = {
      route,
      heading: (dialog && kit.text(dialog.querySelector('h1,h2,h3,[role=heading]'))) || headings[0] || '',
      dialog: dialog ? named || 'Dialog' : '',
      popups,
      title: document.title,
      expanded: visible('[aria-expanded=true],details[open]').length > 0,
      password: visible('input[type=password]').length > 0,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
    const fp = JSON.stringify({
      route,
      heads: headings.slice(0, 10).map((one) => one.replace(/\d+/gu, '#')),
      dialog: state.dialog.replace(/\d+/gu, '#'),
      popups: popups.map((one) => one.slice(0, 40).replace(/\d+/gu, '#')),
      current: current.map((one) => one.replace(/\d+/gu, '#')),
    });
    return { state, fp, controls: controls.slice(0, limit).map(({ el: _el, ...rest }) => rest) };
  };
  kit.face = () => {
    const text = `${document.title}\n${document.body?.innerText ?? ''}`.replace(/\d+/gu, '#').replace(/\s+/gu, ' ');
    let hash = 0;
    for (let at = 0; at < text.length; at += 1) {
      hash = Math.imul(hash, 31) + text.charCodeAt(at);
    }
    return `${text.length} ${hash}`;
  };
  kit.seedOf = (input, seeds) => {
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (type === 'email' || /mail/iu.test(input.name)) {
      return seeds.email;
    }
    if (type === 'password') {
      return seeds.password;
    }
    if (type === 'number') {
      return seeds.number;
    }
    return ['text', 'search', 'tel', 'url'].includes(type) || input.tagName === 'TEXTAREA' ? seeds.text : null;
  };
  const fill = (form, seeds) => {
    for (const input of form ? form.querySelectorAll('input:not([type=hidden]),textarea') : []) {
      const value = input.value || input.disabled || input.readOnly ? null : kit.seedOf(input, seeds);
      if (value !== null) {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  };
  const pick = (source, step, seeds) => {
    const found = controlsOf(new RegExp(source, 'iu')).find(
      (one) => one.tag === step.tag && one.label === step.label && one.nth === step.nth,
    );
    if (found) {
      fill(found.el.closest('form'), seeds);
    }
    return found?.el ?? null;
  };
  const paints = new Map();
  let painter = null;
  const paintOf = (value) => {
    if (!paints.has(value)) {
      painter ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      painter.clearRect(0, 0, 1, 1);
      painter.fillStyle = 'rgba(0,0,0,0)';
      painter.fillStyle = value;
      painter.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = painter.getImageData(0, 0, 1, 1).data;
      paints.set(value, [r, g, b, a / 255]);
    }
    return paints.get(value);
  };
  const fades = new Map();
  const fadeOf = (el) => {
    if (!el || el.nodeType !== 1) {
      return 1;
    }
    if (!fades.has(el)) {
      const own = Number(getComputedStyle(el).opacity);
      fades.set(el, (Number.isFinite(own) ? own : 1) * fadeOf(el.parentElement));
    }
    return fades.get(el);
  };
  const inkOf = (el, style) => {
    if (el.closest('svg')) {
      return style.fill.startsWith('rgb') ? paintOf(style.fill) : null;
    }
    const drawn = style.webkitTextFillColor;
    return paintOf(drawn && drawn !== style.color ? drawn : style.color);
  };
  kit.atop = (el, x, y) => {
    const hit = document.elementFromPoint(x, y);
    return Boolean(hit) && (hit === el || el.contains(hit) || hit.contains(el));
  };
  const texts = (limit) => {
    fades.clear();
    const found = [];
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && found.length < limit; node = walker.nextNode()) {
      const words = node.textContent.trim().replace(/\s+/gu, ' ');
      const el = node.parentElement;
      if (!words || !el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE'].includes(el.tagName)) {
        continue;
      }
      const style = getComputedStyle(el);
      if (style.visibility !== 'visible') {
        continue;
      }
      const ink = inkOf(el, style);
      const alpha = ink ? ink[3] * fadeOf(el) : 0;
      if (alpha < 0.05) {
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const inside =
          r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
        if (inside && found.length < limit && kit.atop(el, r.x + r.width / 2, r.y + r.height / 2)) {
          found.push({
            text: words.slice(0, 40),
            x: Math.max(0, r.x),
            y: Math.max(0, r.y),
            w: Math.min(r.right, innerWidth) - Math.max(0, r.x),
            h: Math.min(r.bottom, innerHeight) - Math.max(0, r.y),
            fg: [ink[0], ink[1], ink[2], Math.round(alpha * 1000) / 1000],
            size: Number.parseFloat(style.fontSize) || 16,
            bold: Number(style.fontWeight) >= 600,
          });
        }
      }
    }
    const canvases = [...document.querySelectorAll('canvas')].filter((one) => {
      const r = one.getBoundingClientRect();
      return kit.shown(one) && r.width * r.height > 4000;
    }).length;
    return { texts: found, canvases, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  };
  kit.frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const boxHit = (el) => {
    const r = el.getClientRects()[0];
    if (!r || !kit.shown(el) || el.matches(':disabled') || el.closest('[aria-disabled=true]')) {
      return null;
    }
    const x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
    const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
    return el.contains(document.elementFromPoint(x, y)) ? `${r.x} ${r.y} ${r.width} ${r.height}` : null;
  };
  const ALIGNS = ['center', 'end', 'start'];
  kit.takes = async (el, ms, end = performance.now() + ms, turn = 0, last = null) => {
    const box = boxHit(el);
    if (box !== null && box === last) {
      return true;
    }
    if (!el.isConnected || (turn > ALIGNS.length * 2 && performance.now() > end)) {
      return false;
    }
    if (box === null) {
      el.scrollIntoView({ block: ALIGNS[turn % ALIGNS.length], inline: 'nearest', behavior: 'instant' });
    }
    await kit.frames();
    return kit.takes(el, ms, end, turn + 1, box);
  };
  const still = async (ms) => {
    const finite = document
      .getAnimations()
      .filter((one) => one.playState === 'running' && Number.isFinite(one.effect?.getComputedTiming?.().endTime));
    await Promise.race([
      Promise.all(finite.map((one) => one.finished.catch(() => null))),
      new Promise((done) => setTimeout(done, ms)),
    ]);
    await kit.frames();
  };
  let veil = null;
  const hide = async (css) => {
    if (css) {
      veil ??= new CSSStyleSheet();
      veil.replaceSync(css);
      if (!document.adoptedStyleSheets.includes(veil)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, veil];
      }
    } else if (veil) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== veil);
    }
    await kit.frames();
  };
  window.delamainExplore = { look, face: kit.face, pick, takes: kit.takes, texts, still, hide };
}
