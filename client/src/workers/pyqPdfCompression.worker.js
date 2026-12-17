import { PDFDocument } from 'pdf-lib';
import { compressPDF } from '@fileslim/compress';

const MIN_PDF_BYTES = 5 * 1024 * 1024;
const MIN_SAMPLE_SAVINGS = 30;
const MIN_FINAL_SAVINGS = 10;

function installCanvasShim() {
  if (typeof document !== 'undefined' || typeof OffscreenCanvas === 'undefined') return;
  globalThis.document = {
    createElement(name) {
      if (name !== 'canvas') throw new Error('Only canvases are supported in the compression worker.');
      const canvas = new OffscreenCanvas(1, 1);
      canvas.toBlob = (callback, type, quality) => {
        canvas.convertToBlob({ type, quality }).then(callback, () => callback(null));
      };
      return canvas;
    },
  };
}

function limitEncoderWorkers() {
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const workerCount = mobile ? 3 : 5; // FileSlim creates hardwareConcurrency - 1 encoders.
  try {
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: workerCount });
  } catch {
    // The optimizer's own worker pool will use the device default if the property is fixed.
  }
}

function report(phase, percent) {
  self.postMessage({ type: 'progress', phase, percent });
}

async function testMiddlePage(file) {
  const loadStartedAt = performance.now();
  const source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  const pageCount = source.getPageCount();
  if (!pageCount) return { pageCount: 0, sampleSavings: 0, estimatedCompressionMs: 0 };

  const sample = await PDFDocument.create();
  const [page] = await sample.copyPages(source, [Math.floor((pageCount - 1) / 2)]);
  sample.addPage(page);
  const sampleBytes = await sample.save({ useObjectStreams: true, addDefaultPage: false });
  const sampleFile = new File([sampleBytes], 'pyq-sample.pdf', { type: 'application/pdf' });
  const sampleStartedAt = performance.now();
  const sampleResult = await compressPDF(sampleFile, {
    mode: 'balanced', imageQuality: 0.7, targetDpi: 150, maxImageDimension: 2400,
  });
  const sampleCompressionMs = Math.max(1, performance.now() - sampleStartedAt);
  return {
    pageCount,
    sampleSavings: Math.max(0, (1 - sampleResult.blob.size / sampleFile.size) * 100),
    estimatedCompressionMs: performance.now() - loadStartedAt + sampleCompressionMs * Math.max(1, pageCount - 1),
  };
}

self.addEventListener('message', async (event) => {
  const { file, estimatedUploadMbps } = event.data || {};
  if (!(file instanceof File) || file.type !== 'application/pdf') {
    self.postMessage({ type: 'done', status: 'original', reason: 'Only PDFs can be optimized.' });
    return;
  }
  if (file.size < MIN_PDF_BYTES) {
    self.postMessage({ type: 'done', status: 'original', reason: 'This PDF is already small.' });
    return;
  }

  try {
    installCanvasShim();
    limitEncoderWorkers();
    report('Checking a sample page', 2);
    const sample = await testMiddlePage(file);
    if (!sample.pageCount) {
      self.postMessage({ type: 'done', status: 'original', reason: 'The PDF has no pages to optimize.' });
      return;
    }
    if (sample.sampleSavings < MIN_SAMPLE_SAVINGS) {
      self.postMessage({
        type: 'done', status: 'original', reason: 'The sample page did not compress enough.', sampleSavings: sample.sampleSavings,
      });
      return;
    }

    const uploadMbps = Number.isFinite(estimatedUploadMbps) && estimatedUploadMbps > 0
      ? estimatedUploadMbps
      : 5;
    const estimatedUploadSavingsMs = (file.size * sample.sampleSavings / 100 * 8) / (uploadMbps * 1_000_000) * 1_000;
    if (sample.estimatedCompressionMs >= estimatedUploadSavingsMs) {
      self.postMessage({
        type: 'done', status: 'original', reason: 'Compression is estimated to take longer than the upload time it saves.',
        sampleSavings: sample.sampleSavings, estimatedCompressionMs: sample.estimatedCompressionMs, estimatedUploadSavingsMs,
      });
      return;
    }

    report('Compressing scanned pages', 0);
    const result = await compressPDF(file, {
      mode: 'balanced', imageQuality: 0.7, targetDpi: 150, maxImageDimension: 2400,
      onProgress: (phase, percent) => report(phase, percent),
    });
    const savings = Math.max(0, (1 - result.blob.size / file.size) * 100);
    if (savings < MIN_FINAL_SAVINGS) {
      self.postMessage({ type: 'done', status: 'original', reason: 'The complete PDF did not get meaningfully smaller.', savings });
      return;
    }

    self.postMessage({ type: 'done', status: 'compressed', blob: result.blob, savings, compressedSize: result.blob.size });
  } catch (error) {
    self.postMessage({ type: 'done', status: 'original', reason: error?.message || 'PDF optimization was unavailable.' });
  }
});
