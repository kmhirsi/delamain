import { sendCode } from './terminal-wire.mjs';

const code = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
try {
  await sendCode(code);
} finally {
  location.replace('/');
}
