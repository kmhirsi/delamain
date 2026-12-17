{
  const kit = {};
  const SELECTOR =
    'a[href],button,[role=button],[role=tab],[role=menuitem],[role=link],[role=switch],summary,select,input[type=checkbox],input[type=radio],input[type=submit],[onclick]';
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
  kit.words = (el) =>
    (
      el.getAttribute('aria-label') ||
      el.textContent ||
      el.getAttribute('title') ||
      el.value ||
      el.getAttribute('href') ||
      ''
    )
      .trim()
      .replace(/\s+/gu, ' ')
      .slice(0, 60);
  kit.text = (el) =>
    (el?.getAttribute('aria-label') || el?.textContent || '').trim().replace(/\s+/gu, ' ').slice(0, 60);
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
          danger: danger.test(label),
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
    const route = location.hash.startsWith('#/') ? location.hash : location.pathname;
    const named = dialog
      ? kit.text(dialog.querySelector('h1,h2,h3,[role=heading]')) || kit.text(dialog).slice(0, 30)
      : '';
    const state = {
      route,
      heading: (dialog && kit.text(dialog.querySelector('h1,h2,h3,[role=heading]'))) || headings[0] || '',
      dialog: dialog ? named || 'Dialog' : '',
      title: document.title,
      expanded: visible('[aria-expanded=true],details[open]').length > 0,
      password: visible('input[type=password]').length > 0,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
    const fp = JSON.stringify({
      route,
      heads: headings.slice(0, 10).map((one) => one.replace(/\d+/gu, '#')),
      dialog: state.dialog.replace(/\d+/gu, '#'),
      current: current.map((one) => one.replace(/\d+/gu, '#')),
    });
    return { state, fp, controls: controls.slice(0, limit).map(({ el: _el, ...rest }) => rest) };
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
  window.delamainExplore = { look, pick };
}
