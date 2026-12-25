import * as readline from 'node:readline';

export const cli = {
  isInteractive: () =>
    Boolean(
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      process.stderr.isTTY &&
      process.env['TERM'] !== 'dumb' &&
      !('CI' in process.env),
    ),
  clearScreen: ({ scrollback = false }: { scrollback?: boolean } = {}) => {
    if (scrollback) {
      process.stdout.write('\x1b[H\x1b[2J\x1b[3J');
      return;
    }

    readline.cursorTo(process.stdout, 0, 0);
    readline.clearScreenDown(process.stdout);
  },
};
