import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/** Every file under the app's data directory, by its path there. */
export async function dataFiles(dataDir: string): Promise<Map<string, Buffer>> {
  const entries = await readdir(dataDir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  return new Map(
    await Promise.all(
      files.map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [path.relative(dataDir, file), await readFile(file)] as const;
      }),
    ),
  );
}

/** Which of these texts are anywhere in the raw bytes of the app's data. */
export async function foundInData(dataDir: string, texts: string[]) {
  const contents = [...(await dataFiles(dataDir)).values()];
  return texts.filter((text) => contents.some((bytes) => bytes.includes(text)));
}
