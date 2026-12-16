import { add } from '../src/sum.ts';

test('covered: adds two numbers', () => {
  expect(add(2, 3)).toBe(5);
});

test('fails: adds wrongly', () => {
  expect(add(2, 2)).toBe(5);
});
