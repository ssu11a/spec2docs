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
export type TestIR = Origin & { suite: string[]; title: string; events: EventIR[] };
export type Analysis = { tests: TestIR[]; diagnostics: Diagnostic[] };
