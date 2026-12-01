import { deflateSync, inflateSync } from "node:zlib";

/**
 * PoB build codes are the build XML, zlib-deflated, then base64 with "+/" swapped for "-_".
 * PoB's headless mode can't inflate (its Inflate is a stub there), so we do it here and hand
 * the engine plain XML.
 */
export function decodeBuildCode(code: string): string {
  const trimmed = extractCode(code);
  const b64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const buf = Buffer.from(b64, "base64");
  if (buf.length === 0) throw new Error("Build code is empty or not base64");
  let xml: string;
  try {
    xml = inflateSync(buf).toString("utf8");
  } catch {
    throw new Error("Build code could not be decompressed. Is it a full PoB code?");
  }
  if (!xml.includes("<PathOfBuilding")) throw new Error("Decoded data is not a Path of Building build");
  return xml;
}

export function encodeBuildCode(xml: string): string {
  return deflateSync(Buffer.from(xml, "utf8"), { level: 9 })
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** Accept a bare code or text containing one (pasted with whitespace or line breaks). */
function extractCode(input: string): string {
  return input.replace(/\s+/g, "");
}
