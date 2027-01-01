import { h, icon } from '../../shell/dom.mjs';
import { branchLists } from './git-branches.mjs';
import { finder } from './git-fields.mjs';
import { btn, loss, lossTone } from './git-parts.mjs';
import { reposList } from './git-repos.mjs';
import { S, locked, phone, place, work } from './git-state.mjs';

const WIDTH = { agent: 380, line: 340, switcher: 560, repos: 340, menu: 290 };
const LEVEL = { kept: 'keeps a copy', lost: 'cannot be undone' };

export function openMenu(root, el, menu) {
  const a = root.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const wide = Math.min(WIDTH[menu.kind], a.width - 16);
  const high = menu.items ? menu.items.length * 36 + (menu.head ? 130 : 24) : 520;
  const x = menu.right ? r.right - a.left - wide : r.left - a.left;
  const y = r.bottom - a.top + 4;
  S.menu = {
    ...menu,
    fresh: true,
    x: Math.max(8, Math.min(x, a.width - wide - 8)),
    y: Math.max(8, Math.min(y, a.height - high - 8)),
  };
}

const itemOf = (one) =>
  one
    ? h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          'data-act': one.act,
          'data-arg': one.arg ?? '',
          'aria-disabled': one.off ? 'true' : null,
          title: one.off || null,
        },
        icon(one.mark),
        h('span', {}, one.label, one.off ? h('small', {}, one.off) : null),
        one.level ? h('i', { class: `g-level c-${lossTone(one.level)}` }, LEVEL[one.level]) : null,
      )
    : h('hr', {});

function menuBody(menu) {
  if (menu.kind === 'switcher') {
    return [
      h(
        'div',
        { class: 'g-switch' },
        finder('git-find-menu', S.find),
        h('div', { class: 'g-switch-list', 'data-scroll': 'switch' }, ...branchLists(false)),
        h(
          'footer',
          {},
          btn('newBranch', '', 'New branch', {
            cls: 'ghost',
            mark: 'plus',
            off: locked(place()) || !work().at,
            why: 'Not possible here now',
          }),
          h('span', { class: 'g-dim' }, 'View changes no file. Check out does.'),
        ),
      ),
    ];
  }
  if (menu.kind === 'repos') {
    return [h('div', { class: 'g-switch-list', 'data-scroll': 'repos-menu' }, ...reposList())];
  }
  return [...(menu.head ?? []), h('div', { role: 'menu' }, ...menu.items.map(itemOf))];
}

const NAMES = { switcher: 'Branches', repos: 'Repos' };

const grab = () => h('div', { class: 'g-grab' });

export function menuBox() {
  const { menu } = S;
  return menu
    ? [
        h('div', { class: 'g-veil', 'data-act': 'closeMenu' }),
        h(
          'div',
          {
            class: 'popover g-menu',
            'data-kind': menu.kind,
            style: `left:${menu.x}px;top:${menu.y}px`,
            role: 'dialog',
            'aria-label': menu.label ?? NAMES[menu.kind] ?? 'More',
          },
          phone() ? grab() : null,
          ...menuBody(menu),
        ),
      ]
    : [];
}

const choiceOf = (one) =>
  h(
    'button',
    { type: 'button', 'data-act': one.act, 'data-arg': one.arg ?? '', 'aria-disabled': one.off ? 'true' : null },
    icon(one.mark),
    h('span', {}, h('strong', {}, one.label), h('small', {}, one.text)),
    one.off ? null : loss(one.level ?? 'safe', one.words),
  );

export function dialogBox() {
  const { dlg } = S;
  return dlg
    ? [
        h('div', { class: 'g-scrim', 'data-act': 'closeDlg' }),
        h(
          'section',
          {
            class: 'dialog g-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': dlg.title,
            'data-wide': Boolean(dlg.wide),
          },
          h('h2', {}, dlg.title),
          dlg.level ? h('p', {}, loss(dlg.level, dlg.levelWords)) : null,
          ...(dlg.body ?? []),
          dlg.choices ? h('div', { class: 'g-choices' }, ...dlg.choices.map(choiceOf)) : null,
          h(
            'footer',
            {},
            btn('closeDlg', '', dlg.done ?? 'Cancel', { cls: dlg.acts ? 'ghost' : '' }),
            ...(dlg.acts ?? []).map((one) =>
              btn(one.act, one.arg ?? '', one.label, { cls: one.cls ?? 'primary', off: one.off, why: one.why }),
            ),
          ),
        ),
      ]
    : [];
}

export function openDialog(dlg) {
  S.menu = null;
  S.dlg = { ...dlg, fresh: true };
}

export const textField = (id, label, value, { hint = '', want = null } = {}) =>
  h(
    'label',
    { class: 'field' },
    h('span', {}, label),
    h('input', {
      id,
      type: 'text',
      value,
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: hint || null,
      'data-want': want,
    }),
    h('small', { class: 'g-dim', id: `${id}-why` }),
  );
