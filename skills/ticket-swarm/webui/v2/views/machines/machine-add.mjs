import { h, icon } from '../../shell/dom.mjs';
import { press } from './machine-row.mjs';

const SYSTEMS = { windows: 'Windows', macOS: 'Mac', linux: 'Linux' };

function deviceButton(device, pick) {
  const el = press(h('b', { class: 'cut' }, device.name), () => pick(device), {
    cls: 'mc-device',
    mark: device.os === 'linux' ? 'server' : 'desktop',
  });
  el.append(h('small', {}, `${SYSTEMS[device.os] ?? device.os}${device.online ? '' : ', offline'}`));
  el.dataset.online = String(device.online);
  return el;
}

export function addressOf(text) {
  const { host, port } = /^(?<host>.*?)(?::(?<port>\d+))?$/u.exec(text.trim()).groups;
  return host ? { name: host, host, os: '', ...(port && { port: Number(port) }) } : null;
}

function addressForm(pick) {
  const input = h('input', {
    type: 'text',
    name: 'host',
    'aria-label': 'Another address',
    placeholder: 'Another address, like 100.64.0.10',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const form = h('form', { class: 'mc-address' }, input, h('button', { type: 'submit' }, 'Add'));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const device = addressOf(input.value);
    if (device) {
      void pick(device);
    }
  });
  return form;
}

function deviceList(devices, pick) {
  if (devices === null) {
    return h('div', { class: 'mc-note' }, h('span', { class: 'spinner' }), 'Reading your Tailscale devices');
  }
  if (devices.length === 0) {
    return h('p', {}, 'Tailscale shows no other computer of yours. Give an address instead.');
  }
  return h('div', { class: 'mc-devices' }, ...devices.map((device) => deviceButton(device, pick)));
}

export const addRow = ({ devices, error = '', pick, cancel }) =>
  h(
    'section',
    { class: 'mc-row', 'data-machine': 'add', 'aria-label': 'Add a machine' },
    h('div', { class: 'mc-who' }, h('b', {}, icon('more'), 'New machine'), h('small', {}, 'Pick one of your devices')),
    h(
      'div',
      { class: 'mc-lanes' },
      deviceList(devices, pick),
      h('div', { class: 'mc-acts' }, addressForm(pick), press('Cancel', cancel, { cls: 'ghost' })),
      error ? h('p', { class: 'mc-error', role: 'alert' }, error) : null,
    ),
  );
