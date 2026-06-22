export interface ShaderError {
  passId: string;
  line: number | null;
  message: string;
}

export class ShaderCompileError extends Error {
  readonly errors: ShaderError[];

  constructor(errors: ShaderError[]) {
    super(errors.map(e => `[${e.passId}] line ${e.line ?? '?'}: ${e.message}`).join('\n'));
    this.name = 'ShaderCompileError';
    this.errors = errors;
  }
}

/** Parse a WebGL GLSL info log into structured errors. */
export function parseGLSLLog(log: string, passId: string): ShaderError[] {
  return log
    .split('\n')
    .filter(l => l.trim().length > 0)
    .map(line => {
      // Format: "ERROR: 0:12: 'x' : undeclared identifier"
      const m = line.match(/ERROR:\s*\d+:(\d+):\s*(.*)/i);
      return {
        passId,
        line: m ? parseInt(m[1]!, 10) : null,
        message: m ? m[2]!.trim() : line.trim(),
      };
    });
}

/** Parse a WebGPU WGSL compilation error message. */
export function parseWGSLLog(log: string, passId: string): ShaderError[] {
  return log
    .split('\n')
    .filter(l => l.trim().length > 0)
    .map(line => {
      // Format: ":12:5 error: ..."
      const m = line.match(/:(\d+):\d+\s+error:\s*(.*)/i);
      return {
        passId,
        line: m ? parseInt(m[1]!, 10) : null,
        message: m ? m[2]!.trim() : line.trim(),
      };
    });
}
