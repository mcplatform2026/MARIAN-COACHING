export interface ImageCompressOptions {
  maxBytes: number;
  maxWidth: number;
  maxHeight: number;
  label: string;
}

const getDataUrlBytes = (dataUrl: string): number => {
  if (!dataUrl) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(dataUrl).length;
  }
  return dataUrl.length;
};

const readFileAsDataUrl = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
};

const loadImageFromFile = (file: File): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Invalid or unsupported image file.'));
    };
    img.src = objectUrl;
  });
};

const canvasHasTransparency = (ctx: CanvasRenderingContext2D, width: number, height: number): boolean => {
  try {
    const { data } = ctx.getImageData(0, 0, width, height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
  } catch {
    // Default to true if pixel inspection fails so transparency is preserved
    return true;
  }
  return false;
};

export async function processUploadedImage(
  file: File,
  { maxBytes, maxWidth, maxHeight, label }: ImageCompressOptions
): Promise<string> {
  const maxKB = Math.round(maxBytes / 1024);

  if (!file || !file.type.startsWith('image/')) {
    throw new Error(`Please select a valid image file for ${label.toLowerCase()}.`);
  }

  // Prevent browser hang on extreme multi-megapixel raw files before resize
  if (file.size > 15 * 1024 * 1024) {
    throw new Error(`${label} file is too large to process. Please choose an image smaller than 15MB.`);
  }

  // Keep small SVGs as-is; strictly enforce maxBytes on SVGs
  if (file.type === 'image/svg+xml') {
    const svgDataUrl = await readFileAsDataUrl(file);
    if (getDataUrlBytes(svgDataUrl) > maxBytes) {
      throw new Error(`${label} SVG exceeds the strict ${maxKB}KB limit. Please upload a smaller file.`);
    }
    return svgDataUrl;
  }

  const img = await loadImageFromFile(file);
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;

  if (!origW || !origH) {
    throw new Error(`Could not determine ${label.toLowerCase()} dimensions.`);
  }

  // If original file Data URL is already under maxBytes and within max dimensions, preserve as-is
  if (file.size <= maxBytes && origW <= maxWidth && origH <= maxHeight) {
    const originalUrl = await readFileAsDataUrl(file);
    if (getDataUrlBytes(originalUrl) <= maxBytes) {
      return originalUrl;
    }
  }

  const baseScale = Math.min(1, maxWidth / origW, maxHeight / origH);
  const scaleSteps = [1, 0.8, 0.62, 0.48, 0.35, 0.25];
  const qualitySteps = [0.9, 0.8, 0.68, 0.55, 0.42, 0.34];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is unavailable in this browser.');
  }

  for (const step of scaleSteps) {
    const targetW = Math.max(1, Math.round(origW * baseScale * step));
    const targetH = Math.max(1, Math.round(origH * baseScale * step));

    if (step < 1 && targetW < 100 && targetH < 50) {
      break;
    }

    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // 1. Try lossless PNG first (crispest for flat logos and signatures)
    const pngUrl = canvas.toDataURL('image/png');
    if (getDataUrlBytes(pngUrl) <= maxBytes) {
      return pngUrl;
    }

    const hasAlpha = canvasHasTransparency(ctx, targetW, targetH);

    if (hasAlpha) {
      // 2. Preserve transparency with compressed WebP
      for (const q of qualitySteps) {
        const webpUrl = canvas.toDataURL('image/webp', q);
        if (webpUrl.startsWith('data:image/webp') && getDataUrlBytes(webpUrl) <= maxBytes) {
          return webpUrl;
        }
      }
    } else {
      // 3. Opaque images compress smallest and cleanly with JPEG
      for (const q of qualitySteps) {
        const jpegUrl = canvas.toDataURL('image/jpeg', q);
        if (getDataUrlBytes(jpegUrl) <= maxBytes) {
          return jpegUrl;
        }
      }
    }
  }

  throw new Error(
    `${label} exceeds the strict ${maxKB}KB limit even after auto-resizing. Please upload a smaller image.`
  );
}

export function compressCanvasSignature(
  sourceCanvas: HTMLCanvasElement,
  maxBytes: number = 50 * 1024,
  maxWidth: number = 600,
  maxHeight: number = 240
): string {
  const origW = sourceCanvas.width || maxWidth;
  const origH = sourceCanvas.height || maxHeight;
  const baseScale = Math.min(1, maxWidth / origW, maxHeight / origH);
  const scaleSteps = [1, 0.8, 0.65, 0.5, 0.38];
  const qualitySteps = [0.88, 0.76, 0.62, 0.48, 0.35];

  const outCanvas = document.createElement('canvas');
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    return sourceCanvas.toDataURL('image/png');
  }

  for (const step of scaleSteps) {
    const targetW = Math.max(1, Math.round(origW * baseScale * step));
    const targetH = Math.max(1, Math.round(origH * baseScale * step));
    outCanvas.width = targetW;
    outCanvas.height = targetH;
    outCtx.clearRect(0, 0, targetW, targetH);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(sourceCanvas, 0, 0, targetW, targetH);

    const pngUrl = outCanvas.toDataURL('image/png');
    if (getDataUrlBytes(pngUrl) <= maxBytes) {
      return pngUrl;
    }

    for (const q of qualitySteps) {
      const webpUrl = outCanvas.toDataURL('image/webp', q);
      if (webpUrl.startsWith('data:image/webp') && getDataUrlBytes(webpUrl) <= maxBytes) {
        return webpUrl;
      }
    }
  }

  const webpFallback = outCanvas.toDataURL('image/webp', 0.32);
  if (webpFallback.startsWith('data:image/webp') && getDataUrlBytes(webpFallback) <= maxBytes) {
    return webpFallback;
  }

  // Opaque white-background JPEG fallback for browsers without WebP encoding if still oversized
  outCtx.globalCompositeOperation = 'destination-over';
  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.globalCompositeOperation = 'source-over';
  for (const q of [0.5, 0.38, 0.28]) {
    const jpegFallback = outCanvas.toDataURL('image/jpeg', q);
    if (getDataUrlBytes(jpegFallback) <= maxBytes) {
      return jpegFallback;
    }
  }
  return outCanvas.toDataURL('image/jpeg', 0.22);
}
