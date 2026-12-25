import { rename, unlink, writeFile } from 'node:fs/promises';

export const writeJsonAtomic = async (filePath: string, data: unknown): Promise<void> => {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    await writeFile(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
    await rename(tmpPath, filePath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};
