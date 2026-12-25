const WORDMARK_LINES = [
  '███╗      ███╗  ███╗      ███╗  ███╗        ███╗',
  '████╗     ███║  ███║      ███║  ████╗      ████║',
  '███╔██╗   ███║  ███║      ███║  ███╔██╗  ██╔███║',
  '███║╚██╗  ███║  █████████████║  ███║╚██╗██╔╝███║',
  '███║ ╚██╗ ███║  █████████████║  ███║ ╚████║ ███║',
  '███║  ╚██╗███║  ███╔══════███║  ███║  ╚██╔╝ ███║',
  '███║   ╚█████║  ███║      ███║  ███║   ╚═╝  ███║',
  '███║    ╚████║  ███║      ███║  ███║        ███║',
  '╚══╝     ╚═══╝  ╚══╝      ╚══╝  ╚══╝        ╚══╝',
] as const;

const WORDMARK_WIDTH = 48;
const INDENT = '  ';
const SUBTITLE_LEFT = 'Self-Hosted Control Panel';
const SUBTITLE_RIGHT = 'Servers • Domains • Websites • Users';
const RAW_SUBTITLE = `${SUBTITLE_LEFT}  │  ${SUBTITLE_RIGHT}`;
const CONTENT_WIDTH = Math.max(WORDMARK_WIDTH, RAW_SUBTITLE.length); // 66 kolom (68 dgn indent)

const USE_COLOR = process.env['NO_COLOR'] === undefined && process.env['FORCE_COLOR'] !== '0';

function rgb(r: number, g: number, b: number, text: string, bold = false): string {
  if (!USE_COLOR) return text;
  const code = bold ? `\x1b[1;38;2;${r};${g};${b}m` : `\x1b[38;2;${r};${g};${b}m`;
  return `${code}${text}\x1b[0m`;
}

const neonGreen = (s: string, bold = false) => rgb(64, 255, 26, s, bold);
const shadowGreen = (s: string) => rgb(36, 178, 44, s);
const taglineLime = (s: string) => rgb(196, 255, 92, s);
const subtitleCyan = (s: string) => rgb(126, 242, 232, s);
const mutedGray = (s: string) => rgb(115, 120, 122, s);

export interface BannerOptions {
  version?: string | undefined;
  showDivider?: boolean | undefined;
}

function colorWordmark(line: string): string {
  return line.replace(/█+|[╔╗═║╚╝]+/g, (match) =>
    match.startsWith('█') ? neonGreen(match) : shadowGreen(match),
  );
}

export function renderBanner(options: BannerOptions = {}): string {
  const { version = '1.0.0', showDivider = true } = options;

  const wordmarkPad = ' '.repeat(Math.max(0, Math.floor((CONTENT_WIDTH - WORDMARK_WIDTH) / 2)));
  const tagline = `NODE HOSTING MANAGER • v${version}`;
  const taglinePad = ' '.repeat(Math.max(0, Math.floor((CONTENT_WIDTH - tagline.length) / 2)));
  const subtitlePad = ' '.repeat(
    Math.max(0, Math.floor((CONTENT_WIDTH - RAW_SUBTITLE.length) / 2)),
  );
  const subtitle =
    subtitlePad + subtitleCyan(SUBTITLE_LEFT) + mutedGray('  │  ') + subtitleCyan(SUBTITLE_RIGHT);

  const lines: string[] = [''];

  for (const line of WORDMARK_LINES) {
    lines.push(INDENT + wordmarkPad + colorWordmark(line));
  }

  lines.push('', INDENT + taglinePad + taglineLime(tagline), '', INDENT + subtitle);

  if (showDivider) {
    lines.push(INDENT + mutedGray('─'.repeat(CONTENT_WIDTH)));
  }

  lines.push('');

  return lines.join('\n');
}

export function printBanner(options?: BannerOptions): void {
  console.log(renderBanner(options));
}
