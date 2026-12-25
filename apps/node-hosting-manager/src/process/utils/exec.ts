import { execFile, type ExecFileOptions } from 'node:child_process';

export type ExecResult = {
  readonly stdout: string;
  readonly stderr: string;
};

export const hasErrnoCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

export const runCommand = (
  command: string,
  args: readonly string[],
  timeoutMs = 10_000,
): Promise<ExecResult> =>
  new Promise<ExecResult>((resolve, reject) => {
    const options: ExecFileOptions = {
      shell: false,
      timeout: timeoutMs,
      windowsHide: true,
      encoding: 'utf-8',
      maxBuffer: 2 * 1024 * 1024,
    };

    execFile(command, [...args], options, (error, stdout, stderr) => {
      if (error !== null) {
        reject(error);
        return;
      }

      resolve({
        stdout: String(stdout),
        stderr: String(stderr),
      });
    });
  });
