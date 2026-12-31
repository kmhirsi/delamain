const LEAST = 0.15;

const groupsIn = (layout) => layout.columns.flatMap((column) => column.groups);
export const groupOf = (layout, id) => groupsIn(layout).find((group) => group.id === id) ?? null;
export const focused = (layout) => groupOf(layout, layout.focus) ?? groupsIn(layout)[0];
export const openPaths = (layout) => [
  ...new Set(groupsIn(layout).flatMap((group) => group.tabs.map((tab) => tab.path))),
];

const newGroup = (id, tabs = []) => ({ id, size: 1, tabs, at: tabs.at(-1)?.path ?? null });

export const emptyLayout = () => ({ columns: [{ size: 1, groups: [newGroup(1)] }], focus: 1, next: 2 });

const withGroup = (layout, id, change) => ({
  ...layout,
  columns: layout.columns.map((column) => ({
    ...column,
    groups: column.groups.map((group) => (group.id === id ? change(group) : group)),
  })),
});

export function openTab(layout, path, { peek = false, group = null } = {}) {
  const into =
    groupOf(layout, group) ??
    (focused(layout).tabs.some((tab) => tab.path === path)
      ? focused(layout)
      : (groupsIn(layout).find((one) => one.at === path) ?? focused(layout)));
  const change = (one) => {
    const has = one.tabs.find((tab) => tab.path === path);
    if (has) {
      const tabs = peek ? one.tabs : one.tabs.map((tab) => (tab === has ? { path, peek: false } : tab));
      return { ...one, tabs, at: path };
    }
    const kept = peek ? one.tabs.filter((tab) => !tab.peek) : one.tabs;
    const spot = kept.findIndex((tab) => tab.path === one.at);
    const at = spot === -1 ? kept.length : spot + 1;
    return { ...one, tabs: kept.toSpliced(at, 0, { path, peek }), at: path };
  };
  return { ...withGroup(layout, into.id, change), focus: into.id };
}

export const keepTab = (layout, path) => ({
  ...layout,
  columns: layout.columns.map((column) => ({
    ...column,
    groups: column.groups.map((group) => ({
      ...group,
      tabs: group.tabs.map((tab) => (tab.path === path ? { ...tab, peek: false } : tab)),
    })),
  })),
});

function tidied(layout) {
  const columns = layout.columns
    .map((column) => ({ ...column, groups: column.groups.filter((group) => group.tabs.length > 0) }))
    .filter((column) => column.groups.length > 0);
  if (columns.length === 0) {
    return emptyLayout();
  }
  const next = { ...layout, columns };
  return groupOf(next, next.focus) ? next : { ...next, focus: columns.at(-1).groups[0].id };
}

const withoutTab = (group, path) => {
  const spot = group.tabs.findIndex((tab) => tab.path === path);
  if (spot === -1) {
    return group;
  }
  const tabs = group.tabs.toSpliced(spot, 1);
  return { ...group, tabs, at: group.at === path ? (tabs[Math.min(spot, tabs.length - 1)]?.path ?? null) : group.at };
};

export const closeTab = (layout, id, path) => tidied(withGroup(layout, id, (group) => withoutTab(group, path)));

export function splitTo(layout, id, path, side) {
  const from = groupOf(layout, id);
  const made = newGroup(layout.next, [{ path, peek: false }]);
  const spot = layout.columns.findIndex((column) => column.groups.includes(from));
  const base = { ...layout, next: layout.next + 1, focus: made.id };
  if (side === 'below') {
    const groups = layout.columns[spot].groups;
    const at = groups.indexOf(from) + 1;
    return {
      ...base,
      columns: layout.columns.with(spot, { ...layout.columns[spot], groups: groups.toSpliced(at, 0, made) }),
    };
  }
  return { ...base, columns: layout.columns.toSpliced(spot + 1, 0, { size: 1, groups: [made] }) };
}

export function moveTab(layout, { from, path, to, side = 'in' }) {
  if (side === 'in') {
    if (from === to) {
      return layout;
    }
    const added = openTab(layout, path, { group: to });
    return { ...closeTab(added, from, path), focus: to };
  }
  const split = splitTo(layout, to, path, side);
  return { ...closeTab(split, from, path), focus: split.focus };
}

export const showTab = (layout, id, path) => ({
  ...withGroup(layout, id, (group) => ({ ...group, at: path })),
  focus: id,
});

export const focusGroup = (layout, id) => (layout.focus === id ? layout : { ...layout, focus: id });

export function sizedPair(sizes, spot, share) {
  const both = sizes[spot] + sizes[spot + 1];
  const first = Math.min(both * (1 - LEAST), Math.max(both * LEAST, both * share));
  return sizes.with(spot, first).with(spot + 1, both - first);
}

export function readLayout(value) {
  const good =
    Array.isArray(value?.columns) &&
    value.columns.length > 0 &&
    value.columns.every(
      (column) =>
        column.size > 0 &&
        Array.isArray(column.groups) &&
        column.groups.length > 0 &&
        column.groups.every(
          (group) =>
            Number.isInteger(group.id) &&
            group.size > 0 &&
            Array.isArray(group.tabs) &&
            group.tabs.every((tab) => typeof tab.path === 'string'),
        ),
    );
  return good && Number.isInteger(value.next) ? value : emptyLayout();
}
