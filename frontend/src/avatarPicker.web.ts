/*
 * avatarPicker.web.ts | KU Marketplace | EECS 581
 * Purpose: Prepare a browser photo, converting HEIC when necessary.
 * Inputs: Image file and browser decoding APIs.
 * Outputs: Upload blob and preview URL.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Browser file APIs and libheif-js.
 */

import type { ProfilePhoto } from './auth';
import { AvatarSelectionError, checkAvatarSize } from './avatarPhoto';

function chooseFile(): Promise<File | null> {
  // Some platforms leave the MIME type blank for HEIC. Accept the extension too.
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/heic,image/heif,.heic,.heif';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function jpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const side = Math.min(width, height);
  canvas.width = canvas.height = Math.min(side, 1024);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error();
  ctx.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error()), 'image/jpeg', 0.9));
}

async function convert(file: File): Promise<Blob> {
  // Prefer the platform decoder on devices that already support HEIC.
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (bitmap) {
      try { return await jpeg(bitmap, bitmap.width, bitmap.height); }
      finally { bitmap.close(); }
    }
  }
  const { default: heif } = await import('libheif-js/wasm-bundle');
  const decoder = new heif.HeifDecoder();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let images: ReturnType<typeof decoder.decode> = [];
  try {
    images = decoder.decode(bytes);
    const image = images.find(item => item.is_primary()) ?? images[0];
    if (!image) throw new Error();
    const width = image.get_width();
    const height = image.get_height();
    // Bound the RGBA allocation before decoding, including 48 MP camera photos.
    if (width <= 0 || height <= 0 || width * height > 50_000_000) throw new Error();
    const pixels = new ImageData(width, height);
    await new Promise<void>((resolve, reject) =>
      image.display(pixels, result => result ? resolve() : reject(new Error())));
    const bitmap = await createImageBitmap(pixels);
    try { return await jpeg(bitmap, width, height); }
    finally { bitmap.close(); }
  } finally {
    for (const image of images) image.free();
    if (decoder.decoder) heif.heif_context_free(decoder.decoder);
  }
}

export async function prepareAvatar(file: File): Promise<ProfilePhoto> {
  checkAvatarSize(file.size);
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const brand = String.fromCharCode(...header.slice(4));
  if (/^ftyp(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) {
    try {
      file = new File([await convert(file)], 'avatar.jpg', { type: 'image/jpeg' });
    } catch {
      throw new AvatarSelectionError('Could not open this HEIC photo. Try a JPEG or PNG copy.');
    }
    checkAvatarSize(file.size);
  } else if (!(header[0] === 255 && header[1] === 216 && header[2] === 255) &&
             !String.fromCharCode(...header.slice(0, 8)).startsWith('\x89PNG\r\n\x1a\n')) {
    throw new AvatarSelectionError('Choose a readable JPEG, PNG or HEIC photo.');
  }
  return { uri: URL.createObjectURL(file), file };
}

export async function pickAvatar(): Promise<ProfilePhoto | null> {
  const file = await chooseFile();
  return file ? prepareAvatar(file) : null;
}
