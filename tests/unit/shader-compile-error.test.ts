import { describe, it, expect } from 'vitest';
import { ShaderCompileError, parseGLSLLog, parseWGSLLog } from '../../src/core/ShaderCompileError';

describe('ShaderCompileError', () => {
  it('formats each error as "[pass] line N: message"', () => {
    const err = new ShaderCompileError([
      { passId: 'main', line: 12, message: 'undeclared identifier' },
      { passId: 'main', line: null, message: 'link failed' },
    ]);
    expect(err.name).toBe('ShaderCompileError');
    expect(err.message).toBe('[main] line 12: undeclared identifier\n[main] line ?: link failed');
    expect(err.errors).toHaveLength(2);
  });
});

describe('parseGLSLLog', () => {
  it('extracts line number and message from a standard ERROR line', () => {
    const result = parseGLSLLog("ERROR: 0:12: 'x' : undeclared identifier", 'main');
    expect(result).toEqual([{ passId: 'main', line: 12, message: "'x' : undeclared identifier" }]);
  });

  it('keeps unparseable lines with a null line number', () => {
    const result = parseGLSLLog('some random driver message', 'image');
    expect(result).toEqual([{ passId: 'image', line: null, message: 'some random driver message' }]);
  });

  it('skips blank lines and parses multiple errors', () => {
    const log = 'ERROR: 0:3: first\n\nERROR: 0:9: second\n';
    const result = parseGLSLLog(log, 'sim');
    expect(result).toHaveLength(2);
    expect(result[0]!.line).toBe(3);
    expect(result[1]!.line).toBe(9);
  });
});

describe('parseWGSLLog', () => {
  it('extracts line number and message from a WGSL error line', () => {
    const result = parseWGSLLog(':12:5 error: unresolved identifier', 'main');
    expect(result).toEqual([{ passId: 'main', line: 12, message: 'unresolved identifier' }]);
  });

  it('keeps unparseable lines with a null line number', () => {
    const result = parseWGSLLog('generic failure', 'main');
    expect(result).toEqual([{ passId: 'main', line: null, message: 'generic failure' }]);
  });
});
