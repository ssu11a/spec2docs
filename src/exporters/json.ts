import type { Documentation } from '../documentation/index.js';
export function renderJson(document: Documentation) {
  return JSON.stringify(document, null, 2) + '\n';
}
