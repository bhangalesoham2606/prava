/**
 * Turns the pages of a scanned/image-only PDF into images a local OCR engine can
 * read, without Python, pypdfium2 or any cloud service.
 *
 * Strategy, cheapest and safest first:
 *   1. Pull the page images that are already embedded in the PDF (DCTDecode /
 *      JPXDecode streams). This is how scanners and phone-scan apps store pages,
 *      and it needs no rendering at all.
 *   2. Otherwise rasterise the pages in a child process. Rasterisation uses a
 *      native canvas, so it runs isolated: a crash (or a missing native binary)
 *      is reported as an unavailable renderer instead of taking the API server
 *      down with it.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OcrProviderError, OCR_ERROR_CODES } from "../geminiClient.js";

export const LOCAL_PDF_MAX_PAGES = Number(process.env.OCR_LOCAL_PDF_PAGES) || 5;
export const LOCAL_PDF_RENDER_SCALE = Number(process.env.OCR_LOCAL_PDF_SCALE) || 2;
const RENDER_TIMEOUT_MS = Number(process.env.OCR_PDF_RENDER_TIMEOUT_MS) || 60000;

let canvasModulePromise = null;

/** Optional canvas module, used only for image preprocessing and rasterising. */
export async function loadCanvasModule() {
  if (!canvasModulePromise) {
    canvasModulePromise = import("@napi-rs/canvas")
      .then(module => module.default ?? module)
      .catch(() => null);
  }
  return canvasModulePromise;
}

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const RASTER_WORKER = path.resolve(moduleDir, "..", "..", "ocrRasterWorker.mjs");

/**
 * Extracts embedded page images (JPEG / JPEG2000) in document order.
 * @returns {Array<{pageNumber:number,data:Buffer,mimeType:string}>}
 */
export function extractEmbeddedPageImages(buffer, options = {}) {
  const maxPages = Math.max(1, options.maxPages ?? LOCAL_PDF_MAX_PAGES);
  const latin = buffer.toString("latin1");
  const images = [];

  const filterPattern = /\/Filter\s*\/?(DCTDecode|JPXDecode)/g;
  let match;
  while ((match = filterPattern.exec(latin)) !== null && images.length < maxPages) {
    const streamKeyword = latin.indexOf("stream", filterPattern.lastIndex);
    if (streamKeyword < 0) break;
    const dataStart = stripLeadingEol(latin, streamKeyword + "stream".length);
    const endKeyword = latin.indexOf("endstream", dataStart);
    if (endKeyword < 0) break;

    let dataEnd = endKeyword;
    // The EOL before `endstream` is not image data.
    if (latin[dataEnd - 1] === "\n") dataEnd -= 1;
    if (latin[dataEnd - 1] === "\r") dataEnd -= 1;
    if (dataEnd <= dataStart) continue;

    const data = buffer.subarray(dataStart, dataEnd);
    const isJpeg = data.length > 3 && data[0] === 0xff && data[1] === 0xd8;
    const isJpx = data.length > 12 && data.subarray(4, 8).toString("latin1") === "jP  ";
    if (!isJpeg && !isJpx) {
      // Flate/CCITT/fax-compressed page image: needs real rasterisation.
      continue;
    }

    images.push({
      pageNumber: images.length + 1,
      data: Buffer.from(data),
      mimeType: isJpeg ? "image/jpeg" : "image/jp2",
      source: "embedded_image",
    });

    filterPattern.lastIndex = endKeyword + "endstream".length;
  }

  return images;
}

function stripLeadingEol(text, index) {
  let cursor = index;
  if (text[cursor] === "\r") cursor += 1;
  if (text[cursor] === "\n") cursor += 1;
  return cursor;
}

/** Runs the rasteriser in a separate process so a native crash is contained. */
function rasteriseInChildProcess(buffer, options = {}) {
  const maxPages = Math.max(1, options.maxPages ?? LOCAL_PDF_MAX_PAGES);
  const scale = Math.max(1, options.scale ?? LOCAL_PDF_RENDER_SCALE);
  const timeoutMs = options.timeoutMs ?? RENDER_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(process.execPath, [RASTER_WORKER, String(maxPages), String(scale)], {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: path.resolve(moduleDir, "..", "..", ".."),
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(
        new OcrProviderError("Rendering the scanned PDF timed out.", {
          code: OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE,
          statusCode: 504,
        }),
      );
    }, timeoutMs);

    child.stdout.on("data", chunk => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", chunk => {
      stderr += chunk.toString();
    });
    child.on("error", error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new OcrProviderError(`The PDF rasteriser could not start: ${error.message}`, {
          code: OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE,
          statusCode: 503,
        }),
      );
    });
    child.on("close", code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        const crashed = code === null || code > 128 || code < 0;
        reject(
          new OcrProviderError(
            crashed
              ? "The PDF rasteriser stopped unexpectedly while rendering this document."
              : `The PDF pages could not be rendered for OCR${stderr ? `: ${stderr.trim().slice(0, 200)}` : "."}`,
            {
              code: OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE,
              statusCode: 503,
              hint: "Upload the scanned pages as JPG/PNG images, or enable Gemini for the project.",
            },
          ),
        );
        return;
      }
      try {
        const parsed = JSON.parse(stdout || "{}");
        const pages = Array.isArray(parsed.pages)
          ? parsed.pages.map(page => ({
              pageNumber: Number(page.pageNumber) || 1,
              data: Buffer.from(String(page.png || ""), "base64"),
              mimeType: "image/png",
              source: "rasterised",
            }))
          : [];
        resolve(pages);
      } catch (error) {
        reject(
          new OcrProviderError(`The PDF rasteriser returned unreadable output: ${error.message}`, {
            code: OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE,
            statusCode: 502,
          }),
        );
      }
    });

    child.stdin.on("error", () => {
      // The child may exit before reading everything; the close handler reports it.
    });
    child.stdin.end(buffer);
  });
}

/**
 * Page images can always be recovered at least from embedded DCT/JPX streams,
 * so the local path reports itself as available.
 */
export async function isPdfRasterAvailable() {
  return true;
}

/**
 * @returns {Promise<Array<{pageNumber:number,data:Buffer,mimeType:string,source:string}>>}
 */
export async function pdfPagesToImages(buffer, options = {}) {
  const embedded = extractEmbeddedPageImages(buffer, options);
  if (embedded.length) return embedded;

  const rendered = await rasteriseInChildProcess(buffer, options);
  if (!rendered.length) {
    throw new OcrProviderError(
      "This PDF has no text layer and no page images could be recovered from it.",
      {
        code: OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE,
        statusCode: 422,
        hint: "Upload the document as a JPG or PNG image so the local OCR engine can read it.",
      },
    );
  }
  return rendered;
}

/** Backwards-compatible alias used by the deterministic parser and providers. */
export const renderPdfPagesToPng = pdfPagesToImages;

export default { pdfPagesToImages, renderPdfPagesToPng, extractEmbeddedPageImages, isPdfRasterAvailable };
