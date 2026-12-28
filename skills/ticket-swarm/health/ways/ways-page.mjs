const TAGS = /<\/?[a-z][\w-]*[\s>]/iu;

export const PAGE_RULES = [
  { way: 'html', test: /\{\{[^{}]*\|\s*safe\b/gu, needs: TAGS },
  { way: 'html', test: /\{%-?\s*autoescape\s+(?:off|false)\b/gu, needs: TAGS },
  { way: 'html', test: /<%-(?!\s*include\b)|\{\{\{/gu, needs: TAGS },
];
