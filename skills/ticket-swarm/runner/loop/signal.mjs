export class OptimizeSignalError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'OptimizeSignalError';
  }
}
