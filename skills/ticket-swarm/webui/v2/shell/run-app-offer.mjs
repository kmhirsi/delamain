let take = () => Promise.reject(new Error('Run app is not ready yet. Try again.'));

export function onOffer(act) {
  take = act;
}

export const addOffer = (app) => take(app);
