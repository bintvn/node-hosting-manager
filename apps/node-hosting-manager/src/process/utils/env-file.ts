import { readFile } from 'node:fs/promises';

const ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const hasNullByte = (value: string): boolean => value.includes('\0');
const parseQuotedValue = (
  rawValue: string,
  quote: '"' | "'",
  sourcePath: string,
  lineNumber: number,
): string => {
  let result = '';
  let closed = false;
  let index = 1;

  while (index < rawValue.length) {
    const ch = rawValue[index];
    if (ch === undefined) break;

    if (quote === '"' && ch === '\\') {
      const next = rawValue[index + 1];
      if (next === undefined) {
        throw new Error(`Unterminated escape sequence in "${sourcePath}" at line ${lineNumber}.`);
      }
      switch (next) {
        case 'n':
          result += '\n';
          break;
        case 'r':
          result += '\r';
          break;
        case 't':
          result += '\t';
          break;
        case '"':
          result += '"';
          break;
        case '\\':
          result += '\\';
          break;
        default:
          result += `\\${next}`;
          break;
      }
      index += 2;
      continue;
    }

    if (ch === quote) {
      closed = true;
      index += 1;
      break;
    }

    result += ch;
    index += 1;
  }

  if (!closed) {
    throw new Error(`Unterminated quoted value in "${sourcePath}" at line ${lineNumber}.`);
  }

  const trailing = rawValue.slice(index).trimStart();
  if (trailing.length > 0 && !trailing.startsWith('#')) {
    throw new Error(
      `Unexpected trailing characters after closing quote in "${sourcePath}" at line ${lineNumber}.`,
    );
  }

  return result;
};

const parseUnquotedValue = (rawValue: string): string => {
  if (rawValue.startsWith('#')) {
    return '';
  }

  for (let i = 0; i < rawValue.length; i += 1) {
    if (rawValue[i] === '#' && i > 0) {
      const prev = rawValue[i - 1];
      if (prev === ' ' || prev === '\t') {
        return rawValue.slice(0, i).trimEnd();
      }
    }
  }

  return rawValue.trimEnd();
};

export const parseEnvFile = (content: string, sourcePath: string): Record<string, string> => {
  const normalized = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const lines = normalized.split(/\r?\n/);
  const result: Record<string, string> = {};

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];

    if (rawLine === undefined) continue;

    const lineNumber = i + 1;
    const trimmed = rawLine.trim();

    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }

    const body = trimmed.replace(/^export\s+/, '');
    const eqIndex = body.indexOf('=');

    if (eqIndex === -1) {
      throw new Error(`Missing "=" in "${sourcePath}" at line ${lineNumber}.`);
    }

    const key = body.slice(0, eqIndex).trim();

    if (!ENV_KEY_REGEX.test(key))
      throw new Error(
        `Invalid environment variable key "${key}" in "${sourcePath}" at line ${lineNumber}.`,
      );

    const rawValue = body.slice(eqIndex + 1).trimStart();
    let value: string;

    if (rawValue.startsWith('"')) {
      value = parseQuotedValue(rawValue, '"', sourcePath, lineNumber);
    } else if (rawValue.startsWith("'")) {
      value = parseQuotedValue(rawValue, "'", sourcePath, lineNumber);
    } else {
      value = parseUnquotedValue(rawValue);
    }

    if (hasNullByte(value))
      throw new Error(
        `Environment variable "${key}" in "${sourcePath}" at line ${lineNumber} must not contain NUL bytes.`,
      );

    Object.defineProperty(result, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  return result;
};

export const readEnvFile = async (envFilePath: string): Promise<Record<string, string>> => {
  let content: string;

  try {
    content = await readFile(envFilePath, 'utf-8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read envFilePath "${envFilePath}": ${detail}`, { cause: error });
  }

  return parseEnvFile(content, envFilePath);
};
