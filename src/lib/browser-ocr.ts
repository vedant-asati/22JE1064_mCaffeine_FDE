import type { OcrBoxItem } from "@/lib/pdf-parser";

const RENDER_SCALE = 2.5;
const MAX_OCR_PAGES = 5;

function enhanceCanvasForOcr(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;

  // Contrast stretch & grayscale normalization: brightens faint paper, sharpens text
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const stretched =
      lum > 215 ? 255 : lum < 60 ? 0 : Math.min(255, Math.max(0, (lum - 60) * 1.65));
    data[i] = stretched;
    data[i + 1] = stretched;
    data[i + 2] = stretched;
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Runs private local OCR directly in the browser using pdfjs-dist + tesseract.js.
 * No supplier document bytes leave the user's device during this step.
 */
export async function runBrowserTesseractOcr(
  file: File,
  onProgress?: (message: string) => void
): Promise<OcrBoxItem[][]> {
  if (typeof window === "undefined") {
    return [];
  }

  onProgress?.("Loading private local OCR engine...");
  const [pdfjs, tesseract] = await Promise.all([
    import("pdfjs-dist"),
    import("tesseract.js"),
  ]);

  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  const pageCount = Math.min(pdfDoc.numPages, MAX_OCR_PAGES);

  const worker = await tesseract.createWorker("eng", tesseract.OEM.LSTM_ONLY);
  await worker.setParameters({
    tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
    preserve_interword_spaces: "1",
  });

  const pagesOut: OcrBoxItem[][] = [];

  try {
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      onProgress?.(
        pdfDoc.numPages > MAX_OCR_PAGES
          ? `Running private local OCR (page ${pageNum}/${pageCount} — capped at ${MAX_OCR_PAGES} pages)...`
          : `Running private local OCR (page ${pageNum}/${pageCount})...`
      );
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: RENDER_SCALE });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      enhanceCanvasForOcr(canvas);

      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      const items: OcrBoxItem[] = [];

      for (const block of data.blocks ?? []) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            for (const word of line.words ?? []) {
              const txt = word.text.trim();
              if (!txt) continue;
              // Convert top-down canvas coordinates back to PDF 72-DPI bottom-left space
              items.push({
                str: txt,
                x: word.bbox.x0 / RENDER_SCALE,
                y: (canvas.height - word.bbox.y1) / RENDER_SCALE,
                width: (word.bbox.x1 - word.bbox.x0) / RENDER_SCALE,
                height: (word.bbox.y1 - word.bbox.y0) / RENDER_SCALE,
              });
            }
          }
        }
      }

      pagesOut.push(items);
    }
  } finally {
    await worker.terminate();
  }

  return pagesOut;
}
