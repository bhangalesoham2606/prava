/**
 * Isolated PDF page rasteriser.
 *
 * Reads PDF bytes on stdin and writes { pages: [{ pageNumber, png }] } as JSON on
 * stdout. It runs as its own process because the native canvas used for
 * rasterisation can crash the whole Node process; a crash here is reported to
 * the caller as "renderer unavailable" instead of killing the API server.
 */
import fs from "node:fs";

async function loadModules() {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs").then(m => m.default ?? m);
  const canvas = await import("@napi-rs/canvas").then(m => m.default ?? m);
  return { pdfjs, canvas };
}

async function main() {
  const maxPages = Math.max(1, Number(process.argv[2]) || 3);
  const scale = Math.max(1, Number(process.argv[3]) || 2);

  const input = fs.readFileSync(0);
  if (!input.length) throw new Error("no PDF bytes received");

  const { pdfjs, canvas } = await loadModules();

  if (typeof canvas.DOMMatrix === "function" && !globalThis.DOMMatrix) globalThis.DOMMatrix = canvas.DOMMatrix;
  if (typeof canvas.ImageData === "function" && !globalThis.ImageData) globalThis.ImageData = canvas.ImageData;
  if (typeof canvas.Path2D === "function" && !globalThis.Path2D) globalThis.Path2D = canvas.Path2D;

  const document = await pdfjs.getDocument({
    data: new Uint8Array(input),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise;

  const pages = [];
  const pagesToRender = Math.min(document.numPages, maxPages);
  for (let pageNumber = 1; pageNumber <= pagesToRender; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const target = canvas.createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
    const context = target.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, target.width, target.height);
    await page.render({ canvasContext: context, viewport }).promise;
    pages.push({ pageNumber, png: Buffer.from(target.toBuffer("image/png")).toString("base64") });
    if (typeof page.cleanup === "function") page.cleanup();
  }

  await document.destroy();
  process.stdout.write(JSON.stringify({ pages }));
}

main().catch(error => {
  process.stderr.write(`rasteriser failed: ${error?.message || error}\n`);
  process.exit(2);
});
