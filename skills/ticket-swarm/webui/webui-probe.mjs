// The probe of the UI check (SPEC 5.13): the boxes of the elements that the selectors of a screen's checks match.
// A repo's own shot script can import `probePage` and run it on its Playwright page.

/** The input of the probe: one key (`<check id>.a` or `.b`) for each selector of the checks. None for `look` checks. */
export function probeSelectors(checks) {
  const out = {};
  for (const check of checks ?? []) {
    if (check.kind === 'look') {
      continue;
    }
    for (const side of ['a', 'b']) {
      if (check[side]) {
        out[`${check.id}.${side}`] = check[side];
      }
    }
  }
  return out;
}

/** Runs in the browser page: resolve each selector by ARIA role and accessible name. Must not use outer names. */
function measure(selectors) {
  const IMPLICIT = {
    button: 'button, summary, input[type=button], input[type=submit], input[type=reset]',
    link: 'a[href], area[href]',
    banner: 'header',
    contentinfo: 'footer',
    navigation: 'nav',
    main: 'main',
    complementary: 'aside',
    list: 'ul, ol',
    listitem: 'li',
    heading: 'h1, h2, h3, h4, h5, h6',
    textbox: 'textarea, input:not([type]), input[type=text], input[type=email], input[type=search], input[type=url]',
    checkbox: 'input[type=checkbox]',
    radio: 'input[type=radio]',
    img: 'img[alt]:not([alt=""])',
    table: 'table',
    row: 'tr',
    cell: 'td',
    columnheader: 'th',
    form: 'form',
    dialog: 'dialog',
    article: 'article',
    region: 'section[aria-label], section[aria-labelledby]',
    combobox: 'select',
    separator: 'hr',
  };
  const dom = {
    hidden(el) {
      for (let n = el; n; n = n.parentElement) {
        if (n.hidden || n.getAttribute('aria-hidden') === 'true') {
          return true;
        }
        const s = getComputedStyle(n);
        if (s.display === 'none' || s.visibility === 'hidden') {
          return true;
        }
      }
      return false;
    },
    roleOf(el) {
      const explicit = el.getAttribute('role');
      if (explicit) {
        return explicit.trim().split(/\s+/u)[0];
      }
      const tag = el.tagName.toLowerCase();
      if (tag === 'header' || tag === 'footer') {
        return el.closest('article, aside, main, nav, section') ? null : tag === 'header' ? 'banner' : 'contentinfo';
      }
      for (const [role, css] of Object.entries(IMPLICIT)) {
        if (el.matches(css)) {
          return role;
        }
      }
      return null;
    },
    nameOf(el) {
      const label = el.getAttribute('aria-label');
      if (label?.trim()) {
        return label.trim();
      }
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const text = by
          .split(/\s+/u)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
          .trim();
        if (text) {
          return text.replaceAll(/\s+/gu, ' ');
        }
      }
      if (el.tagName === 'INPUT' && /^(?:button|submit|reset)$/iu.test(el.type) && el.value) {
        return el.value;
      }
      if (el.tagName === 'IMG' && el.alt) {
        return el.alt;
      }
      if (el.labels?.length) {
        return [...el.labels]
          .map((l) => l.textContent)
          .join(' ')
          .replaceAll(/\s+/gu, ' ')
          .trim();
      }
      const text = (el.textContent ?? '').replaceAll(/\s+/gu, ' ').trim();
      return text || (el.getAttribute('title') ?? '');
    },
    nameMatches(actual, want) {
      return want.endsWith('*') ? actual.startsWith(want.slice(0, -1)) : actual === want;
    },
    clipped(el, r) {
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/hidden|clip|auto|scroll/u.test(`${s.overflowX} ${s.overflowY}`)) {
          const b = p.getBoundingClientRect();
          if (r.left < b.left - 0.5 || r.top < b.top - 0.5 || r.right > b.right + 0.5 || r.bottom > b.bottom + 0.5) {
            return true;
          }
        }
      }
      return false;
    },
  };
  const resolve = (sel) => {
    const scopes = sel.within ? resolve(sel.within) : [document.documentElement];
    const found = new Set();
    for (const scope of scopes) {
      for (const el of scope.querySelectorAll('*')) {
        if (dom.hidden(el) || dom.roleOf(el) !== sel.role) {
          continue;
        }
        if (sel.name !== undefined && !dom.nameMatches(dom.nameOf(el), sel.name)) {
          continue;
        }
        found.add(el);
      }
    }
    return [...found];
  };
  const result = {};
  for (const [key, sel] of Object.entries(selectors)) {
    const boxes = [];
    const overflow = [];
    for (const el of resolve(sel)) {
      const r = el.getBoundingClientRect();
      boxes.push({ x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height });
      overflow.push(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || dom.clipped(el, r));
    }
    result[key] = { boxes, overflow };
  }
  return result;
}

/** Measure the elements of each selector in `page` (a Playwright page): `{ [key]: { boxes, overflow } }`. */
export function probePage(page, selectors) {
  return page.evaluate(measure, selectors);
}
