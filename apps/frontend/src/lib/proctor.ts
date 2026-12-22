/**
 * In-browser CBT proctoring (ported from the sister project's phone-detector.ts / webcam.ts).
 *
 * COCO-SSD (lite MobileNet v2) runs with TensorFlow.js in the browser only: no video frame or
 * image ever leaves the kiosk. The model is self-hosted under /models/coco-ssd/ (override with
 * NEXT_PUBLIC_PROCTOR_MODEL_URL); nothing is downloaded from Google at run time.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export const PROCTOR_MODEL_URL = process.env.NEXT_PUBLIC_PROCTOR_MODEL_URL || '/models/coco-ssd/model.json';

let cached: any = null;
let loading: Promise<any> | null = null;

/** Loads the detector once; resolves to null when it cannot be loaded (the kiosk then degrades). */
export async function loadProctorModel(): Promise<any | null> {
  if (cached) return cached;
  if (loading) return loading;
  if (typeof window === 'undefined') return null;
  loading = (async () => {
    try {
      await import('@tensorflow/tfjs');
      const cocoSsd = await import('@tensorflow-models/coco-ssd');
      cached = await cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: PROCTOR_MODEL_URL });
      return cached;
    } catch (e) {
      console.warn('Proctoring model could not be loaded:', e);
      return null;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export interface FrameAnalysis {
  persons: number;
  personConfidence: number;
  phone: boolean;
  phoneType: string;
  phoneConfidence: number;
}

const SUSPICIOUS = new Set(['cell phone', 'camera', 'remote', 'laptop']);

/** One inference pass: people in front of the camera and handheld devices. */
export async function analyzeFrame(video: HTMLVideoElement, model: any | null): Promise<FrameAnalysis | null> {
  if (!model || !video || video.readyState < 2) return null;
  const out: FrameAnalysis = { persons: 0, personConfidence: 0, phone: false, phoneType: '', phoneConfidence: 0 };
  try {
    const preds: { class: string; score: number; bbox: [number, number, number, number] }[] = await model.detect(video);
    const area = (video.videoWidth || 640) * (video.videoHeight || 480);
    for (const p of preds) {
      const cls = p.class.toLowerCase();
      // A candidate sitting at the kiosk fills a good part of the frame.
      if (cls === 'person' && p.score >= 0.4 && p.bbox[2] * p.bbox[3] >= area * 0.04) {
        out.persons++;
        out.personConfidence = Math.max(out.personConfidence, Math.round(p.score * 100));
      }
      if (SUSPICIOUS.has(cls) && p.score >= 0.45) {
        out.phone = true;
        out.phoneType = p.class;
        out.phoneConfidence = Math.max(out.phoneConfidence, Math.round(p.score * 100));
      }
    }
  } catch {
    return null;
  }
  return out;
}

/** Webcam without facingMode (OverconstrainedError on many Windows / USB cameras), then any camera. */
export async function openWebcam(): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera access');
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  } catch {
    return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  }
}
