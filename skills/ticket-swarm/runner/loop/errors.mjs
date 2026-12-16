export class StopError extends Error {
  constructor(msg, kind) {
    super(msg);
    this.name = 'StopError';
    this.kind = kind;
  }
}

export const critical = (msg) => new StopError(msg, 'critical');
