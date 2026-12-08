// The board field write of a fake `gh`: the `updateProjectV2ItemFieldValue` mutation of `update-gh-board`.

/**
 * `{ itemId, fieldId, value, answer }` of a field write, else null. `value` is the option id or the number;
 * `answer` is what GitHub returns for it.
 */
export function boardWrite(args) {
  const query = args.find((a) => a.startsWith('query=')) ?? '';
  if (!query.includes('updateProjectV2ItemFieldValue')) {
    return null;
  }
  const get = (name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
  const itemId = get('itemId');
  const fieldId = get('fieldId');
  const number = /value:\{number:(?<n>[^}]+)\}/u.exec(query)?.groups.n;
  const value = number === undefined ? get('optionId') : Number(number);
  const written = { [number === undefined ? 'name' : 'number']: value, field: { id: fieldId } };
  const item = { id: itemId, fieldValues: { nodes: [written] } };
  const answer = JSON.stringify({ data: { updateProjectV2ItemFieldValue: { projectV2Item: item } } });
  return { itemId, fieldId, value, answer };
}
