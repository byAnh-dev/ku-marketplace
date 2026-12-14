/*
 * ListingCamera.web.tsx | KU Marketplace | EECS 581
 * Purpose: Decode QR codes from a browser camera or file.
 * Inputs: Video frames or a selected image.
 * Outputs: Decoded text or a recovery prompt.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Browser media APIs and jsQR.
 */

import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import jsQR from 'jsqr';
import { u } from './MarketUI';

// Bound the pixel buffer for both live frames and high-resolution file uploads.
function decode(image: HTMLVideoElement | ImageBitmap, w: number, h: number, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, 1024 / Math.max(w, h));
  const width = canvas.width = Math.round(w * scale);
  const height = canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !width || !height) return;
  ctx.drawImage(image, 0, 0, width, height);
  return jsQR(ctx.getImageData(0, 0, width, height).data, width, height)?.data;
}

export function ListingCamera({read}: {read: (code: string) => void}) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, fail] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    const player = video.current!;
    const canvas = document.createElement('canvas');
    let closed = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    // Release the camera when the scanner closes, including during permission prompts.
    function stop() {
      clearInterval(timer);
      stream?.getTracks().forEach(t => t.stop());
      player.srcObject = null;
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal:'environment'}}, audio:false});
        if (closed) { stream.getTracks().forEach(t => t.stop()); return; }
        player.srcObject = stream;
        await player.play();
        if (closed) return;
        timer = setInterval(() => {
          if (player.readyState < 2) return;
          const code = decode(player, player.videoWidth, player.videoHeight, canvas);
          if (code) read(code);
        }, 300);
      } catch {
        if (!closed) { stop(); fail(true); }
      }
    }
    start();
    return () => { active.current = false; closed = true; stop(); };
  }, [read]);

  async function fromFile(file: File) {
    try {
      const image = await createImageBitmap(file);
      let result;
      try { result = decode(image, image.width, image.height, document.createElement('canvas')); }
      finally { image.close(); }
      if (!result) throw Error();
      if (active.current) { setError(''); read(result); }
    } catch {
      if (active.current) setError('No QR code found. Try a clearer picture.');
    }
  }

  return <>
    {failed ? <Text style={u.small}>Camera unavailable. Choose a QR image or paste a listing link below.</Text> :
      <video ref={video} muted playsInline aria-label="Camera preview"
        style={{width:'100%', maxWidth:360, aspectRatio:'1', objectFit:'cover', borderRadius:18, background:'#17202c'}} />}
    <Text style={u.title}>Choose a QR image</Text>
    <input type="file" accept="image/*" aria-label="Choose a QR image" style={{maxWidth:'100%'}} onChange={e => {
      const file = e.target.files?.[0];
      if (file) void fromFile(file);
      e.target.value = '';
    }} />
    {!!error && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
  </>;
}
