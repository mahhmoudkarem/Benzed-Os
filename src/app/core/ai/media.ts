import { unzipSync, strFromU8 } from 'fflate';
import { AiAttachment } from './ai.types';

/**
 * تجهيز الملفات قبل ما تتبعت لـ Gemini:
 *  - الصوت بيتحوّل لـ WAV mono 16kHz (Gemini بيدعم WAV أكيد، والـ webm بتاع كروم مش مضمون)
 *  - الصور الكبيرة بتتصغّر لـ 1600px
 *  - ملف واتساب .txt بيتقري كنص، و .zip (تصدير الآيفون) بيتفك ونطلع منه الـ .txt
 */

const MAX_IMAGE_SIDE = 1600;
const MAX_FILE_MB = 15;

export async function fileToAttachments(file: File): Promise<AiAttachment[]> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(file.name + ': larger than ' + MAX_FILE_MB + ' MB');
  const type = file.type || guessType(file.name);

  if (type.startsWith('image/')) {
    const blob = await downscaleImage(file);
    return [{ name: file.name, kind: 'image', mimeType: blob.type, data: await blobToBase64(blob), size: blob.size, previewUrl: URL.createObjectURL(blob) }];
  }
  if (type === 'application/pdf') {
    return [{ name: file.name, kind: 'pdf', mimeType: type, data: await blobToBase64(file), size: file.size }];
  }
  if (type.startsWith('audio/') || type.startsWith('video/')) {
    const wav = await toWav(file);
    return [{ name: file.name, kind: 'audio', mimeType: 'audio/wav', data: await blobToBase64(wav), size: wav.size }];
  }
  if (type === 'application/zip' || file.name.toLowerCase().endsWith('.zip')) {
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const out: AiAttachment[] = [];
    for (const [name, bytes] of Object.entries(files)) {
      if (name.toLowerCase().endsWith('.txt')) {
        const text = strFromU8(bytes);
        out.push({ name: file.name + ' › ' + name, kind: 'text', mimeType: 'text/plain', text, size: text.length });
      }
    }
    if (!out.length) throw new Error(file.name + ': no .txt chat file inside the zip');
    return out;
  }
  // أي حاجة تانية بنعاملها كنص (txt / csv / json)
  const text = await file.text();
  return [{ name: file.name, kind: 'text', mimeType: 'text/plain', text, size: text.length }];
}

export async function recordingToAttachment(blob: Blob): Promise<AiAttachment> {
  const wav = await toWav(blob);
  const stamp = new Date().toLocaleTimeString();
  return { name: '🎙 ' + stamp, kind: 'audio', mimeType: 'audio/wav', data: await blobToBase64(wav), size: wav.size, previewUrl: URL.createObjectURL(wav) };
}

function guessType(name: string): string {
  const n = name.toLowerCase();
  if (/\.(jpe?g)$/.test(n)) return 'image/jpeg';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.webp')) return 'image/webp';
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.zip')) return 'application/zip';
  if (/\.(mp3|m4a|wav|ogg|opus|aac|webm)$/.test(n)) return 'audio/' + n.split('.').pop();
  return 'text/plain';
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function downscaleImage(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size < 1.5 * 1024 * 1024) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((res) => canvas.toBlob((b) => res(b || file), 'image/jpeg', 0.85));
}

/** أي صوت يقدر المتصفح يشغّله → WAV 16kHz mono */
async function toWav(blob: Blob): Promise<Blob> {
  const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
  const ctx = new AC();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const rate = 16000;
    const length = Math.max(1, Math.ceil(decoded.duration * rate));
    const offline = new OfflineAudioContext(1, length, rate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return encodeWav(rendered.getChannelData(0), rate);
  } finally {
    void ctx.close();
  }
}

function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** تسجيل صوت من المايك */
export class VoiceRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;

  get recording(): boolean {
    return this.rec?.state === 'recording';
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start();
  }

  stop(): Promise<Blob> {
    return new Promise((resolve) => {
      if (!this.rec) return resolve(new Blob());
      this.rec.onstop = () => {
        this.stream?.getTracks().forEach((t) => t.stop());
        resolve(new Blob(this.chunks, { type: this.rec?.mimeType || 'audio/webm' }));
        this.rec = null;
      };
      this.rec.stop();
    });
  }

  cancel(): void {
    try {
      this.rec?.stop();
    } catch {
      /* ignore */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.rec = null;
  }
}
