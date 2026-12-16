export const inOrder = (items, each) => items.reduce((chain, item) => chain.then(() => each(item)), Promise.resolve());
