import { call, wordsOf } from './api.mjs';
import { allDocs, docAt, openDoc, pathOf, saysFor, uriOf } from './docs.mjs';

const KINDS = [
  'Text',
  'Method',
  'Function',
  'Constructor',
  'Field',
  'Variable',
  'Class',
  'Interface',
  'Module',
  'Property',
  'Unit',
  'Value',
  'Enum',
  'Keyword',
  'Snippet',
  'Color',
  'File',
  'Reference',
  'Folder',
  'EnumMember',
  'Constant',
  'Struct',
  'Event',
  'Operator',
  'TypeParameter',
];
const PLACES_MAX = 80;
const SNIPPET = 2;

export const atOf = (position) => ({ line: position.lineNumber - 1, character: position.column - 1 });
export const rangeIn = (monaco, { start, end }) =>
  new monaco.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1);
export const rangeOut = (range) => ({
  start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
  end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
});

const markdown = (value) => {
  const text = Array.isArray(value) ? value.map((one) => one?.value ?? one).join('\n\n') : (value?.value ?? value);
  return typeof text === 'string' && text ? { value: text } : undefined;
};

const helped = (model) => {
  const path = pathOf(model.uri);
  const doc = path === null ? null : docAt(path);
  return doc && !doc.heavy && doc.language?.state === 'on' ? doc : null;
};

async function ask(model, what, more = {}) {
  const doc = helped(model);
  if (!doc) {
    return null;
  }
  const { answer, status } = await call('ask', { what, path: doc.path, docs: saysFor(doc.path), ...more });
  doc.language = status;
  return answer;
}

async function seatPlace(monaco, place) {
  if (place.path) {
    const doc = await openDoc(place.path);
    return doc.model ? { uri: doc.model.uri, range: rangeIn(monaco, place.range) } : null;
  }
  const uri = uriOf(monaco, `${place.outside}/${place.name}`, 'outside');
  if (!monaco.editor.getModel(uri)) {
    const { text } = await call('outside', { id: place.outside });
    monaco.editor.createModel(text, undefined, uri);
  }
  return { uri, range: rangeIn(monaco, place.range) };
}

const seatAll = async (monaco, places) =>
  (
    await Promise.all((places ?? []).slice(0, PLACES_MAX).map((place) => seatPlace(monaco, place).catch(() => null)))
  ).filter(Boolean);

const symbolsIn = (monaco, found) =>
  (found ?? []).map((one) => ({
    name: one.name,
    detail: one.detail ?? '',
    kind: one.kind - 1,
    tags: [],
    range: rangeIn(monaco, one.range ?? one.location.range),
    selectionRange: rangeIn(monaco, one.selectionRange ?? one.range ?? one.location.range),
    children: symbolsIn(monaco, one.children),
  }));

function completions(monaco) {
  const itemOf = (one, model, spot) => {
    const edit = one.textEdit;
    const word = model.getWordUntilPosition(spot);
    return {
      label: one.labelDetails
        ? { label: one.label, detail: one.labelDetails.detail, description: one.labelDetails.description }
        : one.label,
      kind: monaco.languages.CompletionItemKind[KINDS[(one.kind ?? 1) - 1]],
      insertText: edit?.newText ?? one.insertText ?? one.label,
      insertTextRules:
        one.insertTextFormat === SNIPPET
          ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
          : monaco.languages.CompletionItemInsertTextRule.None,
      range: edit
        ? rangeIn(monaco, edit.range ?? edit.replace)
        : new monaco.Range(spot.lineNumber, word.startColumn, spot.lineNumber, spot.column),
      detail: one.detail,
      documentation: markdown(one.documentation),
      sortText: one.sortText,
      filterText: one.filterText,
      preselect: one.preselect,
      commitCharacters: one.commitCharacters,
      additionalTextEdits: one.additionalTextEdits?.map((other) => ({
        range: rangeIn(monaco, other.range),
        text: other.newText,
      })),
      own: { item: one, path: pathOf(model.uri) },
    };
  };
  return {
    triggerCharacters: ['.', '"', "'", '/', '@', '<', ':', '>'],
    provideCompletionItems: async (model, position, context) => {
      const asked = { at: atOf(position), trigger: context.triggerCharacter };
      const found = await ask(model, 'completion', asked).catch(() => null);
      return found
        ? { suggestions: found.items.map((one) => itemOf(one, model, position)), incomplete: found.more }
        : { suggestions: [] };
    },
    resolveCompletionItem: async (item) => {
      const { own } = item;
      const full = await call('resolve', { path: own.path, item: own.item }).catch(() => null);
      return full
        ? {
            ...item,
            detail: full.detail ?? item.detail,
            documentation: markdown(full.documentation) ?? item.documentation,
            additionalTextEdits:
              full.additionalTextEdits?.map((other) => ({
                range: rangeIn(monaco, other.range),
                text: other.newText,
              })) ?? item.additionalTextEdits,
          }
        : item;
    },
  };
}

function signatures() {
  return {
    signatureHelpTriggerCharacters: ['(', ','],
    signatureHelpRetriggerCharacters: [')'],
    provideSignatureHelp: async (model, position) => {
      const found = await ask(model, 'signature', { at: atOf(position) }).catch(() => null);
      return found?.signatures?.length > 0
        ? {
            value: {
              activeSignature: found.activeSignature ?? 0,
              activeParameter: found.activeParameter ?? 0,
              signatures: found.signatures.map((one) => ({
                label: one.label,
                documentation: markdown(one.documentation),
                parameters: (one.parameters ?? []).map((each) => ({
                  label: each.label,
                  documentation: markdown(each.documentation),
                })),
                activeParameter: one.activeParameter,
              })),
            },
            dispose: () => {},
          }
        : null;
    },
  };
}

function renames(monaco, renamed) {
  return {
    resolveRenameLocation: async (model, position) => {
      const word = model.getWordAtPosition(position);
      const found = await ask(model, 'canRename', { at: atOf(position) }).catch((error) => ({ error }));
      if (!found || found.error || !word) {
        return {
          range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
          text: '',
          rejectReason: found?.error?.message ?? 'This name cannot be changed here.',
        };
      }
      const range = found.range ?? (found.start ? found : null);
      const spot = range
        ? rangeIn(monaco, range)
        : new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      return { range: spot, text: found.placeholder ?? model.getValueInRange(spot) };
    },
    provideRenameEdits: async (model, position, newName) => {
      try {
        const found = await ask(model, 'rename', { at: atOf(position), newName });
        const files = found?.files ?? [];
        const docs = await Promise.all(files.map((file) => openDoc(file.path)));
        const shut = docs.find((doc) => !doc.model || doc.readOnly);
        if (shut) {
          return { edits: [], rejectReason: `${shut.path} cannot be changed: ${shut.readOnly ?? shut.error ?? ''}` };
        }
        renamed(files.map((file) => file.path));
        return {
          edits: files.flatMap((file, i) =>
            file.edits.map((edit) => ({
              resource: docs[i].model.uri,
              versionId: undefined,
              textEdit: { range: rangeIn(monaco, edit.range), text: edit.text },
            })),
          ),
        };
      } catch (error) {
        return { edits: [], rejectReason: wordsOf(error) };
      }
    },
  };
}

export function teachLanguages(monaco, { renamed }) {
  const { languages } = monaco;
  const all = { scheme: 'repo' };
  const places = (what) => async (model, position) =>
    seatAll(monaco, await ask(model, what, { at: atOf(position) }).catch(() => []));
  languages.registerCompletionItemProvider(all, completions(monaco));
  languages.registerSignatureHelpProvider(all, signatures());
  languages.registerRenameProvider(all, renames(monaco, renamed));
  languages.registerDefinitionProvider(all, { provideDefinition: places('definition') });
  languages.registerReferenceProvider(all, { provideReferences: places('references') });
  languages.registerHoverProvider(all, {
    provideHover: async (model, position) => {
      const found = await ask(model, 'hover', { at: atOf(position) }).catch(() => null);
      const contents = markdown(found?.contents);
      return contents ? { contents: [contents], range: found.range ? rangeIn(monaco, found.range) : undefined } : null;
    },
  });
  languages.registerDocumentSymbolProvider(all, {
    provideDocumentSymbols: async (model) => symbolsIn(monaco, await ask(model, 'symbols').catch(() => [])),
  });
}

export const dropOutside = (monaco) => {
  const used = new Set(allDocs().map((doc) => doc.model));
  for (const model of monaco.editor.getModels()) {
    if (model.uri.scheme === 'outside' && !used.has(model) && !model.isAttachedToEditor()) {
      model.dispose();
    }
  }
};
