// The content of a view that is not built yet: its name.

/** @param {{ innerHTML: string }} el @param {string} name a fixed text, not data */
export function empty(el, name) {
  el.innerHTML = `<div class="empty"><h1>${name}</h1><p>This view is not built yet.</p></div>`;
}
