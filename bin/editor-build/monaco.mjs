import 'monaco-editor/features/register.all.js';
import 'monaco-editor/languages/definitions/register.all.js';
import 'monaco-editor/languages/features/css/register.js';
import 'monaco-editor/languages/features/html/register.js';
import 'monaco-editor/languages/features/json/register.js';

export * from 'monaco-editor/editor/editor.api.js';
export { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
export { cssDefaults, lessDefaults, scssDefaults } from 'monaco-editor/languages/features/css/register.js';
export { htmlDefaults } from 'monaco-editor/languages/features/html/register.js';
