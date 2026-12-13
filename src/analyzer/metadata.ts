import type { AnnotationOptions } from '../types.js';
import type { Node } from 'ts-morph';
import type { Metadata } from '../ir/index.js';
import { evaluateDetails, type Bindings } from './evaluator.js';

export function readMetadata(
  node: Node | undefined,
  bindings: Bindings,
  options: AnnotationOptions = {},
): Metadata {
  const details = evaluateDetails(node, bindings);
  if (!details) return {};
  const metadata: Metadata = {};
  const prefix = options.testDataPrefix ?? 'testData.';
  const customFields = new Map(
    Object.entries(options.customFields ?? {}).map(([field, type]) => [type, field]),
  );
  const tag = details.get('tag');
  const tags = (Array.isArray(tag) ? tag : [tag]).filter(
    (item): item is string => typeof item === 'string',
  );
  if (tags.length) metadata.tags = [...new Set(tags)];
  const annotation = details.get('annotation');
  for (const item of Array.isArray(annotation) ? annotation : [annotation]) {
    if (!(item instanceof Map)) continue;
    const type = item.get('type');
    const description = item.get('description');
    if (typeof type !== 'string') continue;
    const field = customFields.get(type);
    if (typeof description !== 'string') (metadata.annotations ??= []).push({ type });
    else if (type === (options.description ?? 'description')) metadata.description = description;
    else if (type === (options.priority ?? 'priority')) metadata.priority = description;
    else if (type.startsWith(prefix) && type.length > prefix.length)
      metadata.testData = { ...metadata.testData, [type.slice(prefix.length)]: description };
    else if (field !== undefined)
      metadata.customFields = { ...metadata.customFields, [field]: description };
    else (metadata.annotations ??= []).push({ type, description });
  }
  return metadata;
}
