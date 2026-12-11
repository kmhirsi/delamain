// The composer of the Orchestrator tab: a text box that grows, images from the clipboard, a drop or a file, and
// Enter to send. It is built once for a feature and stays in the page: the feed draws around it, so the draft, the
// focus and the caret survive a redraw.
import { h } from '../../shell/dom.mjs';
import { refuseImage, IMAGES_MAX, IMAGE_TYPES } from './orch-compose.mjs';

/** The tallest the text box grows before it scrolls, in px. */
const GROW_MAX = 200;

/** The base64 data of `file`, and its data URL for a thumbnail. */
function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const url = String(reader.result);
      resolve({ url, data: url.slice(url.indexOf(',') + 1) });
    });
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

/** The image files of a `DataTransfer`, or nothing. */
const imagesOf = (transfer) => [...(transfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));

let counter = 0;

/**
 * The composer of one orchestrator. `onSend()` runs when the owner sends (Enter or the button); it reads `text()`
 * and `images()`, then calls `clear()`.
 * @param {{ onSend: () => void }} options
 */
export function composer({ onSend }) {
  const state = { images: [], reading: 0, enabled: true, start: 0, end: 0, focused: false };
  const box = h('textarea', {
    rows: 2,
    maxlength: 8000,
    placeholder: 'Message the orchestrator',
    'aria-label': 'Message the orchestrator',
  });
  const thumbs = h('div', { class: 'orch-thumbs', hidden: true });
  const hint = h('p', { class: 'orch-hint', hidden: true });
  const error = h('p', { class: 'orch-error', role: 'alert', hidden: true });
  const file = h('input', { type: 'file', accept: IMAGE_TYPES.join(','), multiple: true, hidden: true });
  const attach = h(
    'button',
    { type: 'button', class: 'orch-attach', title: 'Attach images', 'aria-label': 'Attach images' },
    '+',
  );
  const send = h('button', { type: 'submit', class: 'primary orch-send' }, 'Send');
  // The tab puts its permission mode and its Stop turn button in these two slots.
  const slots = { mode: h('span', { class: 'orch-slot' }), stop: h('span', { class: 'orch-slot' }) };
  const form = h(
    'form',
    { class: 'orch-composer', 'aria-label': 'Message the orchestrator' },
    thumbs,
    h('div', { class: 'orch-input' }, attach, box),
    error,
    h('div', { class: 'orch-foot' }, slots.mode, hint, slots.stop, send),
    file,
  );

  const refresh = () => {
    const empty = box.value.trim() === '' && state.images.length === 0;
    send.disabled = !state.enabled || empty;
    attach.disabled = !state.enabled;
    thumbs.hidden = state.images.length === 0;
  };

  const grow = () => {
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight ?? 0, GROW_MAX)}px`;
  };

  const drawThumbs = () => {
    thumbs.replaceChildren(
      ...state.images.map((image) => {
        const remove = h(
          'button',
          { type: 'button', class: 'orch-thumb-x', 'aria-label': `Remove ${image.name}` },
          '×',
        );
        remove.addEventListener('click', () => {
          state.images = state.images.filter((i) => i.id !== image.id);
          drawThumbs();
          box.focus();
        });
        return h(
          'span',
          { class: 'orch-thumb', title: image.name },
          h('img', { src: image.url, alt: image.name }),
          remove,
        );
      }),
    );
    refresh();
  };

  const say = (text) => {
    error.textContent = text ?? '';
    error.hidden = !text;
  };

  /** Adds the image files `files` that the limits of the server allow; the first refusal shows. */
  async function add(files) {
    say(null);
    const taken = [];
    for (const f of files) {
      const why = refuseImage(f, state.images.length + state.reading + taken.length);
      if (why) {
        say(why);
        break;
      }
      taken.push(f);
    }
    state.reading += taken.length;
    try {
      const read = await Promise.all(taken.map((f) => readFile(f)));
      const added = read.map(({ url, data }, i) => {
        counter += 1;
        return { id: counter, name: taken[i].name || `image-${counter}`, mediaType: taken[i].type, data, url };
      });
      state.images = [...state.images, ...added].slice(0, IMAGES_MAX);
    } catch {
      say('Could not read the image.');
    }
    state.reading -= taken.length;
    drawThumbs();
  }

  box.addEventListener('input', () => {
    grow();
    refresh();
  });
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!send.disabled) {
        onSend();
      }
    }
  });
  box.addEventListener('paste', (event) => {
    const pictures = imagesOf(event.clipboardData);
    if (pictures.length > 0) {
      event.preventDefault();
      void add(pictures);
    }
  });
  const remember = () => {
    state.start = box.selectionStart ?? 0;
    state.end = box.selectionEnd ?? 0;
  };
  for (const name of ['keyup', 'click', 'select', 'input']) {
    box.addEventListener(name, remember);
  }
  box.addEventListener('focus', () => {
    state.focused = true;
  });
  box.addEventListener('blur', () => {
    // A box that left the page lost its focus without the owner leaving it: `reclaim` gives it back.
    state.focused = !box.isConnected && state.focused;
  });
  form.addEventListener('dragover', (event) => {
    if (state.enabled && event.dataTransfer?.types?.includes('Files')) {
      event.preventDefault();
      form.dataset.drop = 'true';
    }
  });
  form.addEventListener('dragleave', () => {
    delete form.dataset.drop;
  });
  form.addEventListener('drop', (event) => {
    delete form.dataset.drop;
    const pictures = imagesOf(event.dataTransfer);
    if (state.enabled && pictures.length > 0) {
      event.preventDefault();
      void add(pictures);
    }
  });
  attach.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    void add([...file.files].filter((f) => f.type.startsWith('image/') || IMAGE_TYPES.includes(f.type)));
    file.value = '';
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!send.disabled) {
      onSend();
    }
  });
  refresh();

  return {
    el: form,
    box,
    slots,
    text: () => box.value,
    images: () => state.images.map(({ mediaType, data, name, url }) => ({ mediaType, data, name, url })),
    /** Empties the box and the images: a message was sent. */
    clear() {
      box.value = '';
      state.images = [];
      say(null);
      grow();
      drawThumbs();
    },
    /** Puts back a message that was not sent, unless the owner has begun a new one. */
    restore({ text, images = [] }) {
      if (box.value.trim() !== '' || state.images.length > 0) {
        return false;
      }
      box.value = text;
      state.images = images.slice(0, IMAGES_MAX).map((image, i) => Object.assign({}, image, { id: -i - 1 }));
      grow();
      drawThumbs();
      return true;
    },
    /** What the status allows: `enabled`, a `hint` under the box and the `placeholder`. */
    setState({ enabled, hint: note, placeholder, sendLabel = 'Send' }) {
      state.enabled = enabled;
      box.disabled = !enabled;
      box.placeholder = placeholder || 'Message the orchestrator';
      hint.textContent = note ?? '';
      hint.hidden = !note;
      send.textContent = sendLabel;
      form.dataset.enabled = String(enabled);
      refresh();
    },
    /** Gives the focus and the caret back to a box that a redraw of the page took them from. */
    reclaim() {
      if (state.focused && box.isConnected && globalThis.document.activeElement !== box) {
        box.focus({ preventScroll: true });
        box.setSelectionRange?.(state.start, state.end);
      }
    },
    focus: () => box.focus({ preventScroll: true }),
  };
}
