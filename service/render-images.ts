import type { BootEnvironment } from '../packages/construct-core/src/identity';
import type { RenderTier } from '../packages/construct-core/src/preview-contract';
import { hashBytes } from '../shared/canvasPaths';
import type { Cdp } from './snapshots';

export const formats = [
  { tier: 'l', edge: 4096, format: 'png', bytes: 4194304 },
  { tier: 'm', edge: 1280, format: 'webp', quality: 90, bytes: 524288 },
  { tier: 's', edge: 512, format: 'webp', quality: 85, bytes: 131072 },
] as const;
export type Pixels = { info: RenderTier; data: Buffer };
export function validateImage(data: Buffer, policy: (typeof formats)[number], width: number, height: number): Pixels {
  if (
    !width ||
    !height ||
    width * height > 16000000 ||
    Math.max(width, height) > policy.edge ||
    data.length > policy.bytes
  )
    throw Error('Render exceeds size bound');
  if (policy.format === 'png') {
    if (
      data.length < 24 ||
      data.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
      data.readUInt32BE(16) !== width ||
      data.readUInt32BE(20) !== height
    )
      throw Error('Invalid PNG dimensions or signature');
  } else {
    if (
      data.length < 30 ||
      data.toString('latin1', 0, 4) !== 'RIFF' ||
      data.readUInt32LE(4) + 8 !== data.length ||
      data.toString('latin1', 8, 12) !== 'WEBP'
    )
      throw Error('Invalid WebP signature');
    // Chromium may include an ICC profile before the lossy bitstream.
    let found = false;
    for (let pos = 12; pos < data.length; ) {
      const kind = data.toString('latin1', pos, pos + 4);
      const size = data.readUInt32LE(pos + 4);
      pos += 8;
      if (pos + size > data.length) throw Error('Invalid WebP chunk');
      if (kind === 'VP8X') {
        if (size !== 10 || data.readUIntLE(pos + 4, 3) + 1 !== width || data.readUIntLE(pos + 7, 3) + 1 !== height)
          throw Error('Invalid WebP canvas');
      } else if (kind === 'VP8 ') {
        if (
          found ||
          size < 10 ||
          data.readUIntLE(pos + 3, 3) !== 0x2a019d ||
          (data.readUInt16LE(pos + 6) & 16383) !== width ||
          (data.readUInt16LE(pos + 8) & 16383) !== height
        )
          throw Error('Invalid WebP dimensions');
        found = true;
      } else if (kind !== 'ICCP') throw Error('Unexpected WebP chunk');
      pos += size + (size % 2);
    }
    if (!found) throw Error('Missing lossy WebP frame');
  }
  return { data, info: { tier: policy.tier, sha256: hashBytes(data), width, height } };
}

export async function captureImages(cdp: Cdp, session: string, { width, height, dpr }: BootEnvironment['viewport']) {
  const images: Pixels[] = [];
  const warnings: string[] = [];
  for (const policy of formats) {
    const scale = Math.min(1, policy.edge / (Math.max(width, height) * dpr));
    const w = Math.round(width * dpr * scale),
      h = Math.round(height * dpr * scale);
    if (images.some((i) => i.info.width === w && i.info.height === h)) continue;
    if (w * h > 16000000) throw Error('Render exceeds decoded size bound');
    const shot = await cdp.send(
      'Page.captureScreenshot',
      {
        format: policy.format,
        ...('quality' in policy ? { quality: policy.quality } : {}),
        captureBeyondViewport: false,
        clip: { x: 0, y: 0, width, height, scale },
      },
      session,
    );
    if (typeof shot.data !== 'string') throw Error('Missing screenshot');
    const bytes = Buffer.from(shot.data, 'base64');
    if (bytes.length > policy.bytes) {
      warnings.push(`${policy.tier} exceeds byte bound`);
      continue;
    }
    images.unshift(validateImage(bytes, policy, w, h));
  }
  if (!images.length) throw Error('No tier within byte bounds');
  return { images, message: warnings.join(', ') };
}
