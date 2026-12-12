export type LocationRef = { filePath: string; line: number; column: number };
export type Diagnostic = {
  code: string;
  severity: 'warning' | 'error';
  message: string;
  source?: LocationRef;
  testTitle?: string;
  callStack?: LocationRef[];
};
export type AnalysisOptions = { maxDepth?: number; maxLoopIterations?: number };
export type Config = {
  analysis?: AnalysisOptions;
  testDir?: string;
  testMatch?: string | string[];
  testIgnore?: string | string[];
  tsconfig?: string;
};
export type ConfigLayer = {
  kind?: 'playwright' | 'spec2docs' | 'cli';
  values: Record<string, unknown>;
  sources: Partial<Record<string, LocationRef>>;
  diagnostics: Diagnostic[];
};
export type ResolvedConfig = {
  analysis?: AnalysisOptions;
  testDir: string;
  testMatch: string[];
  testIgnore: string[];
  tsconfig: string;
};
export type CheckResult = { files: string[]; diagnostics: Diagnostic[] };
