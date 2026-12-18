/** Foto comprimida en el cliente (JPEG, lado mayor 1600 px, q 0.8) y nota de voz con MediaRecorder. */
import { baseMime, type MediaMime } from './shared/protocol';

export const MAX_LADO = 1600;
export const MAX_VOZ_MS = 3 * 60 * 1000; // 3 min

async function decode(file: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

export async function compressPhoto(file: Blob): Promise<Blob> {
  const src = await decode(file);
  const k = Math.min(1, MAX_LADO / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * k));
  const h = Math.max(1, Math.round(src.height * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(src, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.8));
  if (!blob) throw new Error('No se pudo comprimir la foto');
  return blob;
}

/** Formato de audio elegido con isTypeSupported (iPhone: MP4/AAC; Android/Chrome: WebM/Opus). */
export function pickAudioMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* sigue */ }
  }
  return null;
}

export interface Grabacion { blob: Blob; mime: MediaMime; ms: number }

export async function startRecording(onAutoStop: () => void): Promise<{ stop(): Promise<Grabacion>; cancel(): void }> {
  const mime = pickAudioMime();
  if (!mime) throw new Error('Este teléfono no puede grabar audio aquí.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 48000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const t0 = performance.now();
  rec.start(1000);
  const timer = setTimeout(onAutoStop, MAX_VOZ_MS);
  const end = () => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); };
  return {
    stop: () => new Promise<Grabacion>((res, rej) => {
      rec.onstop = () => {
        end();
        const real = baseMime(rec.mimeType || mime) ?? baseMime(mime);
        if (!real) return rej(new Error('Formato de audio no soportado'));
        res({ blob: new Blob(chunks, { type: real }), mime: real, ms: Math.min(Math.round(performance.now() - t0), MAX_VOZ_MS) });
      };
      if (rec.state !== 'inactive') rec.stop(); else rec.onstop?.(new Event('stop'));
    }),
    cancel: () => { try { rec.stop(); } catch { /* ya parado */ } end(); },
  };
}
