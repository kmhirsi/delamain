const bound = new WeakMap();
const LOGIN = 'tailscale-user-login';
const PROXY_HEADERS = [LOGIN, 'x-forwarded-for', 'x-forwarded-host'];

export function makeTrust({ port, remote = () => null }) {
  const localHost = `127.0.0.1:${port}`;
  return {
    remote,
    hasOrigin: (origin) => origin === `http://${localHost}` || (origin !== undefined && origin === remote()?.origin),
    hasHost: (host) => {
      if (host === localHost) {
        return true;
      }
      const away = remote();
      return away !== null && host === new URL(away.origin).host;
    },
  };
}

export function bindTrust(req, trust) {
  bound.set(req, trust);
}

export const trustOf = (req) => bound.get(req) ?? makeTrust({ port: req.socket.localPort });

export function isRemote(req) {
  const { host, origin } = req.headers;
  const local = makeTrust({ port: req.socket.localPort });
  return (
    !local.hasHost(host) ||
    (origin !== undefined && !local.hasOrigin(origin)) ||
    PROXY_HEADERS.some((name) => req.headers[name] !== undefined)
  );
}

export function localPage(req) {
  const { host, accept = '' } = req.headers;
  const port = req.socket.localPort;
  const page = req.method === 'GET' && accept.includes('text/html');
  const proxied = PROXY_HEADERS.some((name) => req.headers[name] !== undefined);
  return page && !proxied && host === `localhost:${port}` && req.url.startsWith('/')
    ? `http://127.0.0.1:${port}${req.url}`
    : null;
}

export function remoteRefusal(req) {
  if (!isRemote(req)) {
    return null;
  }
  const trust = trustOf(req);
  const away = trust.remote();
  if (!away) {
    return 'Remote control is off.';
  }
  const login = req.headers[LOGIN];
  if (!login || login.toLowerCase() !== away.login?.toLowerCase()) {
    return 'Only the owner can open Delamain through Tailscale.';
  }
  const { host, origin } = req.headers;
  if (!trust.hasHost(host) || (origin !== undefined && !trust.hasOrigin(origin))) {
    return 'The request does not come from the address of Remote control.';
  }
  return null;
}
