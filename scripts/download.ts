/**
 * Fetches the data files the question builder reads, into a cache folder.
 *
 * Kept apart from the builder so that what happens when a download fails can be tested
 * (tests/builder-facts.ts): a file that quietly came back empty once cost the game a whole column.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A download that did not work. Its message names the file, so the weekly refresh log says what is missing. */
export class DownloadError extends Error {
  /** The server's answer (404: no such file), or 0 when there was no answer at all. */
  status: number;
  constructor(file: string, url: string, status: number, why = '') {
    super(`Download failed (${status || why || 'no answer'}): ${file} from ${url}`);
    this.name = 'DownloadError';
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A file's bytes from the cache folder. It is downloaded first when it is not there yet, and
 * every time unless `offline`. A server that is busy or can't be reached gets two more tries
 * (`waitMs`, then twice that, apart); "no such file" is final.
 */
export async function download(cache: string, file: string, url: string, offline: boolean, waitMs = 2000): Promise<Buffer> {
  const path = join(cache, file);
  if (!offline || !existsSync(path)) {
    let bytes: Buffer | undefined;
    let failure = new DownloadError(file, url, 0);
    for (let attempt = 0; attempt < 3 && !bytes; attempt++) {
      if (attempt) await sleep(waitMs * attempt);
      try {
        const res = await fetch(url);
        if (res.ok) bytes = Buffer.from(await res.arrayBuffer());
        else {
          failure = new DownloadError(file, url, res.status);
          if (res.status < 500 && res.status !== 429) break; // a 404 won't change on a second try
        }
      } catch (e) {
        failure = new DownloadError(file, url, 0, (e as Error).message);
      }
    }
    if (!bytes) throw failure;
    mkdirSync(cache, { recursive: true });
    // Written under another name first, so a build reading the same cache never sees half a file.
    const part = `${path}.${process.pid}.part`;
    writeFileSync(part, bytes);
    renameSync(part, path);
  }
  return readFileSync(path);
}
