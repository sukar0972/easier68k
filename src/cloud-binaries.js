const MAX_BINARY_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 5 * MAX_BINARY_BYTES;
export const MAX_BUNDLE_BYTES = Math.ceil(MAX_TOTAL_BYTES * 4 / 3) + 2 * MAX_BINARY_BYTES;

export const MAX_ACCOUNT_ATTACHMENT_BYTES = 20 * MAX_BINARY_BYTES;

const decodedSize = data => data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);

/** Decoded bytes of a valid attachment set. */
export function cloudBinariesBytes(binaries) {
  return Object.values(binaries).reduce((total, data) => total + decodedSize(data), 0);
}

export function validateCloudBinaries(binaries) {
  if (!binaries || typeof binaries !== 'object' || Array.isArray(binaries)) {
    return { error: 'Expected a set of binary attachments.', status: 400 };
  }
  let total = 0;
  const files = Object.entries(binaries);
  if (files.length > 100) return { error: 'Attach up to 100 binary files.', status: 413 };
  for (const [name, data] of files) {
    if (!/^[^\x00-\x1f\x7f/\\]{1,120}\.bin$/i.test(name) || name !== name.trim() ||
        typeof data !== 'string' || data.length % 4 !== 0) {
      return { error: 'Attachments must be named .BIN files with valid binary data.', status: 400 };
    }
    const size = decodedSize(data);
    if (size > MAX_BINARY_BYTES) return { error: `${name} exceeds the 1 MiB per-file limit.`, status: 413 };
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return { error: 'Invalid binary data.', status: 400 };
    total += size;
    if (total > MAX_TOTAL_BYTES) return { error: 'Binary attachments can total up to 5 MiB.', status: 413 };
  }
  return null;
}
