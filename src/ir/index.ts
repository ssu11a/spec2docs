import type { Diagnostic, LocationRef } from '../types.js';

export type Origin = { source: LocationRef; callStack: LocationRef[] };
export type EventIR = Origin & { conditional: boolean } & (
    | { kind: 'step'; title: string; events: EventIR[] }
    | {
        kind: 'expect';
        message?: string;
        matcher: string;
        soft: boolean;
        not: boolean;
        poll: boolean;
      }
  );
export type TestIR = Origin &
  Metadata & {
    diagnostics?: Diagnostic[];
    preconditions?: EventIR[];
    postconditions?: EventIR[];
    modifiers?: string[];
    projects?: string[];
    testDir?: string;
    suite: string[];
    title: string;
    events: EventIR[];
  };
export type Analysis = { tests: TestIR[]; diagnostics: Diagnostic[] };

export type Metadata = {
  description?: string;
  priority?: string;
  tags?: string[];
  testData?: Record<string, string>;
  customFields?: Record<string, string>;
  annotations?: { type: string; description?: string }[];
};
