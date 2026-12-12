import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const htmlPath = path.join(root, "magazine/index.html");
const outputPath = path.join(root, "magazine/ArdaMoiMagazine-December-2026.pdf");
if (!fs.existsSync(htmlPath)) throw new Error("Magazine HTML source not found");

// Serve the source over HTTP so Chromium treats the magazine like a normal website,
// rather than opening it as file:// (which can change external image/referrer behavior).
const mime = { ".html":"text/html", ".css":"text/css", ".js":"text/javascript", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".png":"image/png", ".webp":"image/webp", ".svg":"image/svg+xml" };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  const target = path.resolve(root, "." + pathname);
  if (!target.startsWith(root + path.sep) && target !== root) { res.writeHead(403).end(); return; }
  fs.readFile(target, (err, data) => {
    if (err) { res.writeHead(404).end("Not found"); return; }
    res.setHeader("Content-Type", mime[path.extname(target)] || "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    res.end(data);
  });
});
await new Promise(resolve => server.listen(4173, "127.0.0.1", resolve));

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.on("requestfailed", request => console.error("REQUEST FAILED:", request.url(), request.failure()?.errorText));
  await page.goto("http://127.0.0.1:4173/magazine/index.html", { waitUntil: "networkidle", timeout: 90000 });
  await page.emulateMedia({ media: "print" });

  const pageCount = await page.locator("main.magazine > section.page").count();
  if (pageCount !== 14) throw new Error(`Expected 14 magazine pages, found ${pageCount}`);

  // Force eager loading and wait for every image. Never silently swallow a broken image.
  const imageReport = await page.evaluate(async () => {
    const images = Array.from(document.images);
    for (const img of images) {
      img.loading = "eager";
      img.fetchPriority = "high";
    }
    await Promise.all(images.map(img => new Promise(resolve => {
      if (img.complete) return resolve();
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", resolve, { once: true });
      setTimeout(resolve, 30000);
    })));
    await Promise.all(images.map(img => img.decode().catch(() => undefined)));
    return images.map(img => ({src: img.currentSrc || img.src, alt: img.alt, loaded: img.complete && img.naturalWidth > 0, naturalWidth: img.naturalWidth}));
  });
  const broken = imageReport.filter(img => !img.loaded);
  console.log("IMAGE AUDIT:", JSON.stringify(imageReport, null, 2));
  if (broken.length) throw new Error(`PDF blocked: ${broken.length} of ${imageReport.length} images failed to load: ${broken.map(x => x.src).join(", ")}`);

  await page.evaluate(async () => { if (document.fonts?.ready) await document.fonts.ready; });
  await page.pdf({
    path: outputPath, format: "A4", preferCSSPageSize: true, printBackground: true,
    displayHeaderFooter: false, margin: { top:"0mm", right:"0mm", bottom:"0mm", left:"0mm" }, scale: 1
  });
  const stat = fs.statSync(outputPath);
  if (stat.size < 50000) throw new Error(`Generated PDF unexpectedly small: ${stat.size} bytes`);
  console.log(`Generated ${outputPath}: ${pageCount} magazine pages, ${imageReport.length} verified images, ${stat.size} bytes`);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
