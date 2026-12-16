export class AgentGate {
  constructor(slots) {
    this.slots = slots;
    this.active = 0;
    this.queue = [];
  }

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

  wake() {
    while (this.queue.length > 0 && this.active < this.slots()) {
      this.active += 1;
      this.queue.shift()();
    }
  }
}
