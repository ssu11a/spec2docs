import { ruleNames, type Config, type Diagnostic } from '../types.js';

export function applyLevels(
  diagnostics: Diagnostic[],
  validation?: Config['validation'],
): Diagnostic[] {
  return diagnostics.flatMap<Diagnostic>((issue) => {
    if (!validation || !Object.hasOwn(ruleNames, issue.code)) return [issue];
    const name = ruleNames[issue.code as keyof typeof ruleNames];
    const level = validation[name];
    if (!level) return [issue];
    if (level === 'off') return [];
    return [{ ...issue, severity: level === 'warn' ? 'warning' : 'error' }];
  });
}
