export const AUDIO_EXTENSIONS = ['m4a', 'wav', 'mp3'] as const;
export type AudioExtension = (typeof AUDIO_EXTENSIONS)[number];

const MIME_TO_EXT: Record<string, AudioExtension> = {
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  // iOS Shortcuts frequently sends recordings as a generic binary; .m4a is the primary format.
  'application/octet-stream': 'm4a',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
};

export function extensionForMime(contentType: string | undefined): AudioExtension | null {
  const mime = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_TO_EXT[mime] ?? null;
}

/** Extension of a client-supplied filename, only if allowlisted. Never used to build paths. */
export function extensionForFilename(filename: string | undefined): AudioExtension | null {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(filename ?? '')?.[1]?.toLowerCase();
  return (AUDIO_EXTENSIONS as readonly string[]).includes(ext ?? '')
    ? (ext as AudioExtension)
    : null;
}

/** Bytes needed from the start of a file to identify its container. */
export const SNIFF_BYTES = 12;

/** Identifies the audio container from magic bytes so mislabeled uploads are rejected. */
export function sniffAudio(head: Uint8Array): AudioExtension | null {
  const ascii = (start: number, end: number) =>
    Buffer.from(head.subarray(start, end)).toString('latin1');
  if (head.length >= 8 && ascii(4, 8) === 'ftyp') return 'm4a';
  if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (head.length >= 3 && ascii(0, 3) === 'ID3') return 'mp3';
  const [b0, b1] = head;
  if (b0 === 0xff && b1 !== undefined && (b1 & 0xe0) === 0xe0) return 'mp3';
  return null;
}
