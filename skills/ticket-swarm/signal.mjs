// Not a stop of the ticket: it leaves a round so that the optimizer runs.

/** An agent timed out and the optimizer has to run before another attempt. */
export class OptimizeSignalError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'OptimizeSignalError';
  }
}
