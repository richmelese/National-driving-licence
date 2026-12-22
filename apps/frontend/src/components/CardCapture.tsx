'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './Icons';
import { api, fmtDate } from '@/lib/api';
import { cardErrorMessage, missingLabel } from '@/lib/card-print';
import { useAuthImage } from '@/lib/useAuthImage';

const MAX_BYTES = 600 * 1024;
const PHOTO_W = 600;
const PHOTO_H = 800;

/** Bytes of a base64 data URL. */
const dataUrlBytes = (u: string) => Math.ceil(((u.length - u.indexOf(',') - 1) * 3) / 4);

/** Crops the source to 3:4 (centred), scales it to at most 600×800 and encodes JPEG, lowering quality to stay under 600 KB. */
function toCardPhoto(src: CanvasImageSource, sw: number, sh: number): string {
  const target = 3 / 4;
  let cw = sw;
  let ch = sh;
  if (sw / sh > target) cw = Math.round(sh * target);
  else ch = Math.round(sw / target);
  const sx = Math.round((sw - cw) / 2);
  const sy = Math.round((sh - ch) / 2);
  const scale = Math.min(1, PHOTO_W / cw, PHOTO_H / ch);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cw * scale);
  canvas.height = Math.round(ch * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, canvas.width, canvas.height);
  let q = 0.85;
  let out = canvas.toDataURL('image/jpeg', q);
  while (dataUrlBytes(out) > MAX_BYTES && q > 0.4) {
    q -= 0.1;
    out = canvas.toDataURL('image/jpeg', q);
  }
  return out;
}

/** Trims a drawn canvas to its ink (with a small margin) and returns a transparent PNG, or null when empty. */
function trimSignature(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const px = ctx.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4 + 3]! > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const m = 6;
  x0 = Math.max(0, x0 - m);
  y0 = Math.max(0, y0 - m);
  x1 = Math.min(width - 1, x1 + m);
  y1 = Math.min(height - 1, y1 + m);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  // Keep the file small: at most 600 px wide.
  const scale = Math.min(1, 600 / w);
  const out = document.createElement('canvas');
  out.width = Math.round(w * scale);
  out.height = Math.round(h * scale);
  out.getContext('2d')!.drawImage(canvas, x0, y0, w, h, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/**
 * Card photo and signature for a driver: webcam or file for the photo, a signature pad for the
 * signature (licensing officer), thumbnails of what is on record, and whether the card can be printed.
 */
export function CardCapture({ d, canEdit, onSaved }: { d: any; canEdit: boolean; onSaved: () => void }) {
  const [version, setVersion] = useState(0);
  const [hasPhoto, setHasPhoto] = useState<boolean>(d.hasPhoto ?? !!d.photoCapturedAt);
  const [hasSig, setHasSig] = useState<boolean>(d.hasSignature ?? !!d.signatureCapturedAt);
  useEffect(() => setHasPhoto(d.hasPhoto ?? !!d.photoCapturedAt), [d.hasPhoto, d.photoCapturedAt]);
  useEffect(() => setHasSig(d.hasSignature ?? !!d.signatureCapturedAt), [d.hasSignature, d.signatureCapturedAt]);
  const photo = useAuthImage(hasPhoto ? `/drivers/${d.id}/photo` : null, `${version}-${d.photoCapturedAt ?? ''}`);
  const signature = useAuthImage(hasSig ? `/drivers/${d.id}/signature` : null, `${version}-${d.signatureCapturedAt ?? ''}`);
  const [mode, setMode] = useState<'' | 'photo' | 'signature'>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);

  const save = async (kind: 'photo' | 'signature', image: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (dataUrlBytes(image) > MAX_BYTES) throw new Error('The image is larger than 600 KB. Use a smaller picture.');
      await api(`/drivers/${d.id}/${kind}`, { body: { image } });
      if (kind === 'photo') setHasPhoto(true);
      else setHasSig(true);
      setVersion((v) => v + 1);
      setMode('');
      setMessage(kind === 'photo' ? 'Card photo saved.' : 'Signature saved.');
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const checks: [string, boolean][] = [
    ['photo', hasPhoto],
    ['signature', hasSig],
    ['fullNameAm', !!d.fullNameAm],
    ['dateOfBirth', !!d.dateOfBirth],
    ['sex', !!d.sex],
    ['ndin', !!d.ndin],
    ['licenceActive', d.licence?.status === 'ACTIVE'],
  ];
  const ready = checks.every(([, ok]) => ok);

  return (
    <div className="card" id="card-capture">
      <div className="card-head">
        <h2><Icon name="card" /> Card photo &amp; signature</h2>
        <span className={`badge ${ready ? 'ok' : 'warn'}`}>{ready ? 'Card ready to print' : 'Card not ready'}</span>
      </div>
      {!!error && <div className="alert bad"><Icon name="alert" size={18} /> {cardErrorMessage(error)}</div>}
      {message && <div className="alert ok"><Icon name="checkCircle" size={18} /> {message}</div>}
      <div className="cc-grid">
        <div className="cc-tile">
          <div className="cc-thumb photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {photo ? <img src={photo} alt="Card photo" /> : <Icon name="user" size={40} />}
          </div>
          <div>
            <strong>Photo</strong>
            <div className="muted" style={{ fontSize: 12 }}>{hasPhoto ? `Captured ${fmtDate(d.photoCapturedAt)}` : 'Not captured'}</div>
            {canEdit && (
              <button type="button" className="secondary" style={{ marginTop: 8 }} onClick={() => setMode(mode === 'photo' ? '' : 'photo')}>
                <Icon name="scan" size={15} /> {hasPhoto ? 'Retake photo' : 'Capture photo'}
              </button>
            )}
          </div>
        </div>
        <div className="cc-tile">
          <div className="cc-thumb sig">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {signature ? <img src={signature} alt="Signature" /> : <span className="muted">no signature</span>}
          </div>
          <div>
            <strong>Signature</strong>
            <div className="muted" style={{ fontSize: 12 }}>{hasSig ? `Captured ${fmtDate(d.signatureCapturedAt)}` : 'Not captured'}</div>
            {canEdit && (
              <button type="button" className="secondary" style={{ marginTop: 8 }} onClick={() => setMode(mode === 'signature' ? '' : 'signature')}>
                <Icon name="fingerprint" size={15} /> {hasSig ? 'Sign again' : 'Capture signature'}
              </button>
            )}
          </div>
        </div>
        <ul className="cc-checks">
          {checks.map(([k, ok]) => (
            <li key={k} className={ok ? 'ok' : 'bad'}>
              <Icon name={ok ? 'check' : 'x'} size={14} strokeWidth={3} /> {missingLabel(k)}
            </li>
          ))}
        </ul>
      </div>
      {mode === 'photo' && <PhotoCapture busy={busy} onCancel={() => setMode('')} onSave={(img) => void save('photo', img)} />}
      {mode === 'signature' && <SignaturePad busy={busy} onCancel={() => setMode('')} onSave={(img) => void save('signature', img)} />}
    </div>
  );
}

function PhotoCapture({ busy, onSave, onCancel }: { busy: boolean; onSave: (img: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [shot, setShot] = useState<string | null>(null);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(false);
  }, []);
  // Always release the camera when this closes.
  useEffect(() => stop, [stop]);

  const start = async () => {
    setCamError(null);
    setShot(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use a camera here (a secure https connection is required).');
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
      stream.current = s;
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play();
      }
      setLive(true);
    } catch (e) {
      setCamError(e instanceof Error ? (e.name === 'NotAllowedError' ? 'Camera access was refused. Allow the camera in the browser, or upload a photo file.' : e.message) : 'The camera could not be started.');
    }
  };

  const capture = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    setShot(toCardPhoto(v, v.videoWidth, v.videoHeight));
    stop();
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    setCamError(null);
    if (!/^image\/(jpeg|png)$/.test(file.type)) {
      setCamError('Choose a JPEG or PNG image.');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setShot(toCardPhoto(img, img.naturalWidth, img.naturalHeight));
      URL.revokeObjectURL(url);
      stop();
    };
    img.onerror = () => {
      setCamError('The file could not be read as an image.');
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <div className="cc-capture">
      <div className="cc-stage photo">
        <video ref={video} playsInline muted style={{ display: live ? 'block' : 'none' }} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {!live && shot && <img src={shot} alt="Captured photo" />}
        {!live && !shot && <div className="cc-empty"><Icon name="user" size={46} /><span>Start the camera or upload a photo</span></div>}
        {live && <div className="cc-guide" aria-hidden />}
      </div>
      <div className="cc-side">
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Plain light background, face centred and looking at the camera, no hat or dark glasses. The photo is cropped to 3:4 and reduced to 600×800.
        </p>
        {camError && <div className="alert warn"><Icon name="alert" size={16} /> {camError}</div>}
        <div className="row" style={{ gap: 8 }}>
          {!live ? (
            <button type="button" className="secondary" onClick={() => void start()}><Icon name="scan" size={15} /> {shot ? 'Retake with camera' : 'Start camera'}</button>
          ) : (
            <button type="button" onClick={capture}><Icon name="check" size={15} /> Take photo</button>
          )}
          <label className="btn secondary-btn">
            <Icon name="arrow" size={15} /> Upload file
            <input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => upload(e.target.files?.[0])} />
          </label>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button type="button" disabled={!shot || busy} onClick={() => shot && onSave(shot)}>{busy ? 'Saving…' : 'Save photo'}</button>
          <button type="button" className="secondary" onClick={() => { stop(); onCancel(); }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function SignaturePad({ busy, onSave, onCancel }: { busy: boolean; onSave: (img: string) => void; onCancel: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  // Size the drawing surface to the element (sharp lines on high-DPI screens).
  useEffect(() => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0b1f4a';
    ctx.lineWidth = 2.4;
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = '#0b1f4a';
    ctx.fill();
    setEmpty(false);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const p = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.lineWidth = e.pointerType === 'pen' && e.pressure ? 1.4 + e.pressure * 2.4 : 2.4;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const up = () => {
    drawing.current = false;
    last.current = null;
  };
  const clear = () => {
    const c = canvas.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
  };

  return (
    <div className="cc-capture">
      <div className="cc-stage sig">
        <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} aria-label="Signature pad" />
        {empty && <span className="cc-hint">Holder signs here with a finger, stylus or mouse</span>}
        <div className="cc-line" aria-hidden />
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="secondary" onClick={clear} disabled={empty}>Clear</button>
        <button
          type="button"
          disabled={empty || busy}
          onClick={() => {
            const png = trimSignature(canvas.current!);
            if (png) onSave(png);
          }}
        >
          {busy ? 'Saving…' : 'Save signature'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
