// The agent budget of a run: at most `slots()` agents run at once, whatever their tickets.

export class AgentGate {
  /** @param {() => number} slots the budget now; it may change while agents wait or run */
  constructor(slots) {
    this.slots = slots;
    /** How many agents run now. */
    this.active = 0;
    /** The agents that wait, in arrival order. */
    this.queue = [];
  }

  /** Wait for a free slot and take it; the result gives it back, once. */
  async take() {
    if (this.queue.length > 0 || this.active >= this.slots()) {
      await new Promise((resolve) => this.queue.push(resolve));
    } else {
      this.active += 1;
    }
    let given = false;
    return () => {
      if (!given) {
        given = true;
        this.active -= 1;
        this.wake();
      }
    };
  }

  /** Let the first waiters in while there is room: after a release, or after the budget grew. */
  wake() {
    while (this.queue.length > 0 && this.active < this.slots()) {
      this.active += 1;
      this.queue.shift()();
    }
  }
}
