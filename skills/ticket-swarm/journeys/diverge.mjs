function inspect(element) {
  const rulesOf = (sheet, media) =>
    [...sheet.cssRules].flatMap((rule) => {
      if (rule.cssRules && !rule.selectorText) {
        return rulesOf(rule, rule.conditionText ?? rule.media?.mediaText ?? media);
      }
      return rule.selectorText ? [{ rule, media }] : [];
    });
  const hider = () => {
    for (let node = element; node; node = node.parentElement) {
      for (const sheet of document.styleSheets) {
        let rules = [];
        try {
          rules = rulesOf(sheet, null);
        } catch {
          continue;
        }
        const found = rules.find(({ rule }) => {
          try {
            return rule.style.getPropertyValue('display') === 'none' && node.matches(rule.selectorText);
          } catch {
            return false;
          }
        });
        if (found) {
          return { by: found.rule.selectorText, media: found.media };
        }
      }
    }
    return null;
  };
  if (!element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false })) {
    return { kind: 'hidden', ...hider() };
  }
  if (element.disabled || element.getAttribute('aria-disabled') === 'true') {
    return { kind: 'blocked', by: 'disabled' };
  }
  const box = element.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  if (x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight) {
    const top = document.elementFromPoint(x, y);
    if (top && !element.contains(top) && !top.contains(element)) {
      const first = String(top.className?.baseVal ?? top.className ?? '')
        .split(/\s+/u)
        .find(Boolean);
      return { kind: 'blocked', by: `${top.localName}${top.id ? `#${top.id}` : ''}${first ? `.${first}` : ''}` };
    }
  }
  return { kind: 'ok' };
}

export async function probeOf(page, selector) {
  const found = page.locator(selector);
  if ((await found.count()) === 0) {
    return { kind: 'missing', selector };
  }
  const seen = await found
    .first()
    .evaluate(inspect)
    .catch(() => ({ kind: 'missing' }));
  return { selector, ...seen };
}

export async function divergenceOf(page, step) {
  for await (const selector of [step.trigger, typeof step.settle === 'string' ? step.settle : null]) {
    if (!selector) {
      continue;
    }
    const seen = await probeOf(page, selector);
    if (seen.kind !== 'ok') {
      return seen;
    }
  }
  return null;
}

export function divergenceWords({ kind, selector, by, media, label }) {
  const what = label ?? selector ?? 'the control';
  if (kind === 'hidden') {
    return by
      ? `${what} is in the page and hidden by ${by}${media ? ` at ${media}` : ''}.`
      : `${what} is in the page and not visible.`;
  }
  if (kind === 'blocked') {
    return by === 'disabled' ? `${what} is disabled.` : `${what} is covered by ${by}.`;
  }
  return `${what} is not in the page.`;
}
