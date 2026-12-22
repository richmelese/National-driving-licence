import { existsSync, readFileSync } from 'fs';
import * as path from 'path';

export interface CardAssets {
  /** data:image/webp;base64,… — Ethiopian national emblem. */
  emblemDataUri: string;
  /** base64 of the TTF files, embedded with @font-face (never rely on OS fonts). */
  fontRegularB64: string;
  fontBoldB64: string;
  /** Official seal image (data URI), only when CARD_SEAL_PATH points to one. Never invented. */
  sealDataUri: string | null;
}

let cached: CardAssets | null = null;

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

/** apps/backend/assets/card by default (the backend starts from apps/backend). */
export function cardAssetsDir(): string {
  return process.env.CARD_ASSETS_DIR || path.join(process.cwd(), 'assets', 'card');
}

function dataUri(file: string): string {
  const mime = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  return `data:${mime};base64,${readFileSync(file).toString('base64')}`;
}

/** Reads the emblem, fonts and optional seal once and keeps them in memory. */
export function loadCardAssets(dir = cardAssetsDir()): CardAssets {
  if (cached) return cached;
  const b64 = (file: string) => readFileSync(path.join(dir, file)).toString('base64');
  const seal = process.env.CARD_SEAL_PATH;
  cached = {
    emblemDataUri: dataUri(path.join(dir, 'emblem.webp')),
    fontRegularB64: b64('fonts/NotoSansEthiopic-Regular.ttf'),
    fontBoldB64: b64('fonts/NotoSansEthiopic-Bold.ttf'),
    sealDataUri: seal && existsSync(seal) ? dataUri(seal) : null,
  };
  return cached;
}

/** Tests only. */
export function resetCardAssetsCache() {
  cached = null;
}
