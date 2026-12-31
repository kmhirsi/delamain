const NAME = 'delamain-editor';
const STORE = 'drafts';
let opened = null;

const settled = (request) =>
  new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });

function database() {
  opened ??= (() => {
    const request = indexedDB.open(NAME, 1);
    request.addEventListener('upgradeneeded', () => request.result.createObjectStore(STORE));
    return settled(request);
  })();
  return opened;
}

async function within(mode, act) {
  try {
    const store = (await database()).transaction(STORE, mode).objectStore(STORE);
    return await settled(act(store));
  } catch {
    return null;
  }
}

export function draftsOf(root) {
  const keyOf = (path) => [root, path];
  return {
    get: (path) => within('readonly', (store) => store.get(keyOf(path))),
    put: (path, draft) => within('readwrite', (store) => store.put(draft, keyOf(path))),
    drop: (path) => within('readwrite', (store) => store.delete(keyOf(path))),
    paths: async () =>
      ((await within('readonly', (store) => store.getAllKeys())) ?? [])
        .filter(([owner]) => owner === root)
        .map(([, path]) => path),
  };
}
