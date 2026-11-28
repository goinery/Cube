import { tx } from '@/lib/i18n';
export const IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const IMAGE_MAX_EDGE = 1600;

const decoded = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();
// About 64 MiB of RGBA pixels across all puzzle previews and viewports.
const maxCachedPixels = 16 * 1024 * 1024;
let cachedPixels = 0;

export function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = decoded.get(src);
  if (cached) {
    decoded.delete(src);
    decoded.set(src, cached);
    return Promise.resolve(cached);
  }
  const loading = pending.get(src);
  if (loading) return loading;

  const image = new Image();
  image.src = src;
  const request = image.decode().then(() => {
    const pixels = image.naturalWidth * image.naturalHeight;
    if (pixels <= maxCachedPixels) {
      decoded.set(src, image);
      cachedPixels += pixels;
      for (const [key, oldest] of decoded) {
        if (cachedPixels <= maxCachedPixels && decoded.size <= 64) break;
        decoded.delete(key);
        cachedPixels -= oldest.naturalWidth * oldest.naturalHeight;
      }
    }
    return image;
  }).finally(() => pending.delete(src));
  pending.set(src, request);
  return request;
}

export async function importImage(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error(tx('art.failed'));
  if (file.size > IMAGE_MAX_BYTES) throw new Error(tx('art.tooLarge'));
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(tx('art.failed'));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise<string>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error(tx('art.failed')));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error(tx('art.failed')));
        reader.readAsDataURL(blob);
      }, 'image/webp', 0.92);
    });
  } finally { URL.revokeObjectURL(url); }
}
export interface ImageTransform { scale: number; x: number; y: number; rotation: number }
