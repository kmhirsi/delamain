// Fixture: the expected text holds skip calls, and they are not counted.
import { it } from 'node:test';
const expected = "it.skip('x') and it.only('y')";
it('prints', () => {
  const text = `.todo(`;
  return text.length > 0 && expected.length > 0;
});
