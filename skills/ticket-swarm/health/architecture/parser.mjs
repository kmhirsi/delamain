export async function loadParser() {
  try {
    return await import('oxc-parser');
  } catch {
    return null;
  }
}
