/**
 * Compression and base64url helpers, with the platform's CompressionStream so the same code
 * runs in Node, the browser and Tauri without dependencies.
 */

type Format = "deflate" | "deflate-raw" | "gzip";

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export function deflate(data: Uint8Array, format: Format = "deflate"): Promise<Uint8Array> {
  return pipe(data, new CompressionStream(format));
}

export function inflate(data: Uint8Array, format: Format = "deflate"): Promise<Uint8Array> {
  return pipe(data, new DecompressionStream(format));
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Accepts base64url and plain base64, with or without padding and whitespace. */
export function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const utf8 = {
  encode: (s: string) => new TextEncoder().encode(s),
  decode: (b: Uint8Array) => new TextDecoder().decode(b),
};
