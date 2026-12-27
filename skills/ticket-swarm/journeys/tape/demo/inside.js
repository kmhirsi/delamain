(() => {
  const Real = Date;
  let base = 0;
  let since = 0;
  const now = () => base + Math.round(performance.now() - since);
  class Played extends Real {
    constructor(...parts) {
      super(...(parts.length > 0 ? parts : [now()]));
    }

    static now() {
      return now();
    }
  }
  globalThis.demoClock = (at) => {
    base = Real.parse(at);
    since = performance.now();
  };
  globalThis.demoClock(document.currentScript.dataset.at);
  globalThis.Date = Played;
  const ask = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url, globalThis.location.href).pathname;
    const sent = options?.method === 'POST' ? JSON.parse(options.body ?? '{}') : null;
    const moved = sent && (await globalThis.parent.demoPressed?.(path, sent.action));
    if (moved === 'plan') {
      return ask(`/plan?id=${sent.id}`);
    }
    return moved ? Response.json({}) : ask(url, options);
  };
})();
