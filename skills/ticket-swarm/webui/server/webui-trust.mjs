const bound = new WeakMap();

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
