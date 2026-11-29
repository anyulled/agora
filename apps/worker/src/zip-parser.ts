export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Checks whether the given buffer has a ZIP archive signature.
 */
export function isZipBuffer(buffer: Uint8Array): boolean {
  if (buffer.length < 4) return false;
  return buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

function normalizeArchivePath(rawName: string): string {
  return rawName
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((part) => part !== '.' && part !== '..')
    .join('/');
}

async function decompressStreamBuffer(
  format: 'deflate-raw' | 'gzip',
  input: Uint8Array,
): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);

  const writeDone = (async () => {
    await writer.write(copy as unknown as BufferSource);
    await writer.close();
  })();

  const readDone = (async () => {
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLength += value.length;
      }
    }
    return { chunks, totalLength };
  })();

  const [, { chunks, totalLength }] = await Promise.all([writeDone, readDone]);

  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function stripEntryPrefix(entries: ZipEntry[], prefix: string): ZipEntry[] {
  return entries.map((e) => ({
    name: e.name.slice(prefix.length),
    data: e.data,
  }));
}

/**
 * Resolves MIME type for common presentation and static web assets.
 */
export function getMimeType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'html':
    case 'htm':
      return 'text/html; charset=utf-8';
    case 'css':
      return 'text/css; charset=utf-8';
    case 'js':
    case 'mjs':
      return 'application/javascript; charset=utf-8';
    case 'json':
      return 'application/json; charset=utf-8';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'svg':
      return 'image/svg+xml';
    case 'webp':
      return 'image/webp';
    case 'woff':
      return 'font/woff';
    case 'woff2':
      return 'font/woff2';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    case 'pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Unpacks a standard ZIP archive into memory using native Web DecompressionStream.
 * Zero external dependencies, compatible with Cloudflare Workers and Node.js.
 */
export async function unzipArchive(buffer: Uint8Array): Promise<ZipEntry[]> {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  // Locate End of Central Directory Record (EOCD signature 0x06054b50)
  let eocdOffset = -1;
  const maxSearch = Math.min(buffer.length - 22, 65557);
  for (let i = buffer.length - 22; i >= buffer.length - 22 - maxSearch && i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory record not found');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const rawEntries: ZipEntry[] = [];
  let curr = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    if (curr + 46 > buffer.length) break;
    if (view.getUint32(curr, true) !== 0x02014b50) break;

    const compressionMethod = view.getUint16(curr + 10, true);
    const compressedSize = view.getUint32(curr + 20, true);
    const fileNameLength = view.getUint16(curr + 28, true);
    const extraFieldLength = view.getUint16(curr + 30, true);
    const fileCommentLength = view.getUint16(curr + 32, true);
    const localHeaderOffset = view.getUint32(curr + 42, true);

    const nameBytes = buffer.subarray(curr + 46, curr + 46 + fileNameLength);
    const rawName = new TextDecoder().decode(nameBytes);

    // Advance Central Directory pointer
    curr += 46 + fileNameLength + extraFieldLength + fileCommentLength;

    // Normalize and sanitize name to prevent directory traversal
    const normalizedName = normalizeArchivePath(rawName);

    if (!normalizedName || normalizedName.endsWith('/')) {
      // Directory entry
      continue;
    }

    // Read Local File Header
    if (localHeaderOffset + 30 > buffer.length) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;

    if (dataStart + compressedSize > buffer.length) {
      throw new Error(`Corrupted ZIP archive: entry ${normalizedName} extends beyond buffer`);
    }

    const compressedSlice = buffer.subarray(dataStart, dataStart + compressedSize);
    let decompressed: Uint8Array;

    if (compressionMethod === 0) {
      // Stored (no compression)
      decompressed = new Uint8Array(compressedSlice);
    } else if (compressionMethod === 8) {
      // Deflated (RFC 1951)
      decompressed = await decompressStreamBuffer('deflate-raw', compressedSlice);
    } else {
      throw new Error(
        `Unsupported compression method ${compressionMethod} for entry ${normalizedName}`,
      );
    }

    rawEntries.push({ name: normalizedName, data: decompressed });
  }

  // Strip common root folder wrapper if present (e.g. my-deck/index.html -> index.html)
  const hasRootEntry = rawEntries.some(
    (e) => e.name === 'index.html' || e.name === 'presentation.html',
  );
  if (!hasRootEntry && rawEntries.length > 0) {
    const firstSlash = rawEntries[0]!.name.indexOf('/');
    if (firstSlash !== -1) {
      const candidatePrefix = rawEntries[0]!.name.slice(0, firstSlash + 1);
      const allSharePrefix = rawEntries.every((e) => e.name.startsWith(candidatePrefix));
      const hasPrefixedEntry = rawEntries.some(
        (e) =>
          e.name === `${candidatePrefix}index.html` ||
          e.name === `${candidatePrefix}presentation.html`,
      );

      if (allSharePrefix && hasPrefixedEntry) {
        return stripEntryPrefix(rawEntries, candidatePrefix);
      }
    }
  }

  return rawEntries;
}

/**
 * Checks whether the given buffer has a GZIP archive signature (0x1f, 0x8b).
 */
export function isGzipBuffer(buffer: Uint8Array): boolean {
  return buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

/**
 * Checks whether the given buffer has a TAR (USTAR) header signature.
 */
export function isTarBuffer(buffer: Uint8Array): boolean {
  if (buffer.length < 512) return false;
  return (
    buffer[257] === 0x75 &&
    buffer[258] === 0x73 &&
    buffer[259] === 0x74 &&
    buffer[260] === 0x61 &&
    buffer[261] === 0x72
  );
}

/**
 * Decompresses a GZIP-compressed buffer using native Web DecompressionStream.
 */
export async function decompressGzip(buffer: Uint8Array): Promise<Uint8Array> {
  return decompressStreamBuffer('gzip', buffer);
}

/**
 * Parses a standard POSIX/USTAR TAR archive into memory entries.
 */
export function parseTarArchive(buffer: Uint8Array): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;
  const decoder = new TextDecoder('utf-8');

  while (offset + 512 <= buffer.length) {
    const isZeroBlock = buffer.subarray(offset, offset + 512).every((b) => b === 0);
    if (isZeroBlock) {
      break;
    }

    const nameBytes = buffer.subarray(offset, offset + 100);
    let nameEnd = nameBytes.indexOf(0);
    if (nameEnd === -1) nameEnd = 100;
    let rawName = decoder.decode(nameBytes.subarray(0, nameEnd)).trim();

    const prefixBytes = buffer.subarray(offset + 345, offset + 500);
    let prefixEnd = prefixBytes.indexOf(0);
    if (prefixEnd === -1) prefixEnd = 155;
    const prefix = decoder.decode(prefixBytes.subarray(0, prefixEnd)).trim();
    if (prefix) {
      rawName = `${prefix}/${rawName}`;
    }

    const sizeBytes = buffer.subarray(offset + 124, offset + 136);
    const sizeEnd = sizeBytes.indexOf(0);
    const sizeStr = decoder
      .decode(sizeEnd === -1 ? sizeBytes : sizeBytes.subarray(0, sizeEnd))
      .trim();
    const size = sizeStr ? Number.parseInt(sizeStr, 8) : 0;

    const typeFlag = buffer[offset + 156];
    const isRegularFile = typeFlag === 0 || typeFlag === 48;

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;

    offset = dataStart + Math.ceil(size / 512) * 512;

    if (!isRegularFile || size === 0) {
      continue;
    }

    const normalizedName = normalizeArchivePath(rawName);

    if (!normalizedName || normalizedName.endsWith('/')) {
      continue;
    }

    const data = buffer.slice(dataStart, dataEnd);
    entries.push({ name: normalizedName, data });
  }

  return entries;
}

export interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  branch?: string;
}

/**
 * Trims leading and trailing forward slashes linearly without regex backtracking.
 */
function trimSlashes(input: string): string {
  let start = 0;
  while (start < input.length && input[start] === '/') {
    start++;
  }
  let end = input.length;
  while (end > start && input[end - 1] === '/') {
    end--;
  }
  return input.slice(start, end);
}

/**
 * Validates and extracts owner, repository, and optional branch from a GitHub URL.
 */
export function parseGitHubUrl(rawUrl: string): ParsedGitHubUrl | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const withScheme =
    lower.startsWith('http://') || lower.startsWith('https://') ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  if (parsed.hostname.toLowerCase() !== 'github.com') {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0]!;
  let repo = segments[1]!;
  if (repo.toLowerCase().endsWith('.git')) {
    repo = repo.slice(0, -4);
  }
  if (!owner || !repo) return null;

  const branch = segments[2]?.toLowerCase() === 'tree' && segments[3] ? segments[3] : undefined;
  return { owner, repo, branch };
}

/**
 * Unpacks any presentation archive (ZIP, TAR.GZ, or TAR) into normalized file entries.
 * Automatically handles root folder wrapping (e.g. GitHub's owner-repo-sha/ directory)
 * and optional user-specified rootFolder.
 */
export async function unpackArchive(buffer: Uint8Array, rootFolder?: string): Promise<ZipEntry[]> {
  let entries: ZipEntry[];

  if (isZipBuffer(buffer)) {
    entries = await unzipArchive(buffer);
  } else if (isGzipBuffer(buffer)) {
    const tarBuf = await decompressGzip(buffer);
    entries = parseTarArchive(tarBuf);
  } else if (isTarBuffer(buffer)) {
    entries = parseTarArchive(buffer);
  } else {
    try {
      entries = await unzipArchive(buffer);
    } catch {
      try {
        const tarBuf = await decompressGzip(buffer);
        entries = parseTarArchive(tarBuf);
      } catch {
        throw new Error('Unsupported presentation archive format. Expected ZIP or TAR.GZ.');
      }
    }
  }

  if (entries.length > 0) {
    const firstSlash = entries[0]!.name.indexOf('/');
    if (firstSlash !== -1) {
      const topDir = entries[0]!.name.slice(0, firstSlash + 1);
      const allShareTopDir = entries.every((e) => e.name.startsWith(topDir));
      if (allShareTopDir) {
        entries = stripEntryPrefix(entries, topDir);
      }
    }
  }

  if (rootFolder) {
    const cleanFolder = trimSlashes(rootFolder.trim());
    if (cleanFolder) {
      const prefix = `${cleanFolder}/`;
      const subEntries = entries.filter((e) => e.name.startsWith(prefix));
      if (subEntries.length > 0) {
        entries = stripEntryPrefix(subEntries, prefix);
      }
    }
  }

  const hasEntry = entries.some((e) => e.name === 'index.html' || e.name === 'presentation.html');
  if (!hasEntry && entries.length > 0) {
    const entryMatch =
      entries.find((e) => e.name.endsWith('/index.html')) ??
      entries.find((e) => e.name.endsWith('/presentation.html'));
    if (entryMatch) {
      const dirPrefix = entryMatch.name.slice(0, entryMatch.name.lastIndexOf('/') + 1);
      const inSameDir = entries.filter((e) => e.name.startsWith(dirPrefix));
      if (inSameDir.length > 0 && inSameDir.length >= Math.floor(entries.length * 0.5)) {
        entries = stripEntryPrefix(inSameDir, dirPrefix);
      }
    }
  }

  return entries;
}

/**
 * Resolves the HTML entry point (`index.html` or Estradeck's `presentation.html`)
 * and ensures an `index.html` alias exists in the normalized entry list.
 */
export function resolveDeckEntryAndNormalize(
  entries: ZipEntry[],
): { indexEntry: ZipEntry; entries: ZipEntry[] } | null {
  const findByFilename = (filename: string): ZipEntry | undefined =>
    entries.find((e) => e.name.toLowerCase() === filename) ??
    entries.find((e) => e.name.toLowerCase().endsWith(`/${filename}`));

  const matched = findByFilename('index.html') ?? findByFilename('presentation.html');
  if (!matched) {
    return null;
  }

  let normalized = entries;
  if (matched.name.includes('/')) {
    const dirPrefix = matched.name.slice(0, matched.name.lastIndexOf('/') + 1);
    const inDir = entries.filter((e) => e.name.startsWith(dirPrefix));
    if (inDir.length > 0) {
      normalized = stripEntryPrefix(inDir, dirPrefix);
    }
  }

  const rootIndex = normalized.find((e) => e.name === 'index.html');
  if (rootIndex) {
    return { indexEntry: rootIndex, entries: normalized };
  }

  const entryCopy: ZipEntry = { name: 'index.html', data: matched.data };
  return {
    indexEntry: entryCopy,
    entries: [...normalized, entryCopy],
  };
}
