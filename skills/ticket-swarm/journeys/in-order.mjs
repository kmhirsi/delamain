// A step of a story presses several controls one after the other: each press waits for the one before.
/** Runs `each(item)` for every item of `items` in order, and waits for each to end before the next starts. */
export const inOrder = (items, each) => items.reduce((chain, item) => chain.then(() => each(item)), Promise.resolve());
