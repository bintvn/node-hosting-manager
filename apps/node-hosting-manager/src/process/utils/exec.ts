import { execFile, type ExecFileOptions } from 'node:child_process';

export type ExecResult = {
  readonly stdout: string;
  readonly stderr: string;
};

const MAX_ERROR_STDOUT_CHARS = 4_096;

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
      const stdoutText = String(stdout);
      const stderrText = String(stderr);

      if (error !== null) {
        const exitCode: unknown = error.code;
        const trimmedStdout = stdoutText.trim();
        // Include stdout on non-zero exits (e.g. icacls/schtasks report errors on stdout).
        if (typeof exitCode === 'number' && exitCode !== 0 && trimmedStdout.length > 0) {
          const snippet =
            trimmedStdout.length > MAX_ERROR_STDOUT_CHARS
              ? `${trimmedStdout.slice(0, MAX_ERROR_STDOUT_CHARS)}... [truncated]`
              : trimmedStdout;
          if (!error.message.includes(snippet)) {
            error.message = `${error.message.trimEnd()}\nstdout: ${snippet}`;
          }
        }

        reject(error);
        return;
      }

      resolve({
        stdout: stdoutText,
        stderr: stderrText,
      });
    });
  });
