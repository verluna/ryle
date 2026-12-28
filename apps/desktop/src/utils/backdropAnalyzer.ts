export interface BackdropTone {
  luminance: number; // 0 (pitch black) -> 1 (pure white)
  tintRgb: string;   // "r, g, b"
  tintHex: string;   // "#rrggbb"
  brightness: 'dark' | 'mid' | 'bright';
}

const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/**
 * Samples an image on a 32x32 offscreen canvas (<4ms) to compute perceptual
 * Rec.709 luminance and a saturation-weighted ambient tint color so Ryle's
 * frosted glass panels and text contrast adapt automatically to any wallpaper.
 */
export function analyzeBackdropImage(src: string): Promise<BackdropTone | null> {
  return new Promise((resolve) => {
    if (!src || typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let lumSum = 0;
        let rWeighted = 0;
        let gWeighted = 0;
        let bWeighted = 0;
        let weightSum = 0;
        const count = size * size;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          lumSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
          // Prefer chromatic ambient hues without letting flat grey dominate
          const w = 0.25 + sat * 2.2;
          rWeighted += r * w;
          gWeighted += g * w;
          bWeighted += b * w;
          weightSum += w;
        }

        const luminance = lumSum / count;
        const avgR = Math.round(rWeighted / Math.max(1, weightSum));
        const avgG = Math.round(gWeighted / Math.max(1, weightSum));
        const avgB = Math.round(bWeighted / Math.max(1, weightSum));
        const brightness: BackdropTone['brightness'] =
          luminance > 0.54 ? 'bright' : luminance < 0.34 ? 'dark' : 'mid';

        resolve({
          luminance,
          tintRgb: `${avgR}, ${avgG}, ${avgB}`,
          tintHex: `#${toHex(avgR)}${toHex(avgG)}${toHex(avgB)}`,
          brightness,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
