export type LocationRef = { filePath: string; line: number; column: number };
export type Diagnostic = {
  code: string;
  severity: 'warning' | 'error';
  message: string;
  source?: LocationRef;
  testTitle?: string;
  testSource?: LocationRef;
  callStack?: LocationRef[];
};
export type AnalysisOptions = {
  maxDepth?: number;
  maxLoopIterations?: number;
  maxParameterizedCases?: number;
};
export type AnnotationOptions = {
  description?: string;
  priority?: string;
  testDataPrefix?: string;
  customFields?: Record<string, string>;
};
export const ruleNames = {
  A001: 'unresolved-call',
  A002: 'recursive-call',
  A003: 'max-depth',
  A004: 'dynamic-loop',
  A005: 'expansion-limit',
  D001: 'missing-steps',
  D002: 'missing-results',
  D003: 'assertion-outside-step',
  D004: 'conditional-step',
  D005: 'conditional-assertion',
  D006: 'empty-step-title',
  D007: 'missing-test-data',
} as const;
type RuleName = (typeof ruleNames)[keyof typeof ruleNames];
export type Format = 'markdown' | 'json' | 'csv' | 'xlsx';
export type Grouping = 'project' | 'file' | 'case';
export type Selection = { paths?: string[]; tags?: string[]; projects?: string[]; grep?: string[] };
export type Preset = 'generic' | 'qase' | 'testrail' | 'testops' | 'testit';
export type ExportOptions = {
  preset?: Preset;
  format: Format;
  grouping?: Grouping;
  output?: string;
  rowMode?: 'case' | 'step';
  delimiter?: string;
  columns?: Record<string, string>;
};
export type Hierarchy = {
  includeDirectories?: boolean;
  includeDescribe?: boolean;
  includeFileName?: boolean;
};
type Settings = {
  hierarchy?: Hierarchy;
  exporters?: ExportOptions[];
  validation?: Partial<Record<RuleName, 'error' | 'warn' | 'off'>>;
  analysis?: AnalysisOptions;
  annotations?: AnnotationOptions;
  excludeTags?: string[];
  excludeProjects?: string[];
};
export type Config = Settings & {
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
export type FilePattern = string | RegExp;
export type ProjectSelection = {
  name: string;
  testDir: string;
  grep?: RegExp[];
  grepInvert?: RegExp[];
};
type ProjectConfig = Partial<ProjectSelection> & {
  testMatch?: FilePattern[];
  testIgnore?: FilePattern[];
};
export type ResolvedConfig = Settings & {
  projects?: ProjectConfig[];
  grep?: RegExp[];
  grepInvert?: RegExp[];
  testDir: string;
  testMatch: FilePattern[];
  testIgnore: FilePattern[];
  tsconfig: string;
};
export type CheckResult = {
  files: string[];
  diagnostics: Diagnostic[];
  summary?: { found: number; skipped: number };
};
