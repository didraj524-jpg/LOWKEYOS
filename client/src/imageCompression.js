const QUESTION_MAX_IMAGE_BYTES = 500 * 1024;
const SYLLABUS_MAX_IMAGE_BYTES = 300 * 1024;
const BOARD_MAX_IMAGE_BYTES = 300 * 1024;
const MAX_DIMENSION = 2200;

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('This browser could not compress the image. Try another image.'));
    }, type, quality);
  });
}

// Every selected image is re-encoded and resized before it can be submitted.
async function compressImage(file, { maxBytes, filename, sizeLabel, maxDimension = MAX_DIMENSION, bestEffort = false }) {
  if (!file?.type?.startsWith('image/')) throw new Error('Choose an image file.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This image could not be read. Try saving it as JPG or PNG first.');
  }

  try {
    const canvas = document.createElement('canvas');
    const initialScale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    let scale = initialScale;
    const qualities = bestEffort
      ? [0.82, 0.62, 0.42, 0.28]
      : [0.92, 0.84, 0.76, 0.68, 0.60, 0.52, 0.44, 0.36, 0.30];
    let bestBlob = null;

    const dimensionPasses = bestEffort ? 6 : 14;
    for (let dimensionPass = 0; dimensionPass < dimensionPasses; dimensionPass += 1) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('This browser could not compress the image.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (const quality of qualities) {
        let blob = await canvasBlob(canvas, 'image/webp', quality);
        if (blob.type !== 'image/webp') blob = await canvasBlob(canvas, 'image/jpeg', quality);
        if (!bestBlob || blob.size < bestBlob.size) bestBlob = blob;
        if (blob.size <= maxBytes) {
          if (bestEffort && blob.size >= file.size) continue;
          const extension = blob.type === 'image/webp' ? 'webp' : 'jpg';
          return new File([blob], `${filename}.${extension}`, {
            type: blob.type,
            lastModified: Date.now(),
          });
        }
      }
      scale *= 0.82;
    }

    if (bestEffort && bestBlob?.size < file.size) {
      const extension = bestBlob.type === 'image/webp' ? 'webp' : 'jpg';
      return new File([bestBlob], `${filename}.${extension}`, { type: bestBlob.type });
    }

    if (bestBlob?.size <= maxBytes) {
      const extension = bestBlob.type === 'image/webp' ? 'webp' : 'jpg';
      return new File([bestBlob], `${filename}.${extension}`, { type: bestBlob.type });
    }
    throw new Error(`This image could not be reduced below ${sizeLabel}. Try a smaller or simpler image.`);
  } finally {
    bitmap.close();
  }
}

export function compressQuestionImage(file) {
  return compressImage(file, {
    maxBytes: QUESTION_MAX_IMAGE_BYTES,
    filename: 'question-diagram',
    sizeLabel: '500 KB',
  });
}

export function compressSyllabusImage(file) {
  return compressImage(file, {
    maxBytes: SYLLABUS_MAX_IMAGE_BYTES,
    filename: 'syllabus-image',
    sizeLabel: '300 KB',
  });
}

export function compressBoardImage(file, { bestEffort = false } = {}) {
  return compressImage(file, {
    maxBytes: BOARD_MAX_IMAGE_BYTES,
    filename: 'campus-board-attachment',
    sizeLabel: 'the allowed upload size',
    maxDimension: 1800,
    bestEffort,
  });
}
