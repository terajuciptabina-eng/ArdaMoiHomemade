import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const htmlPath = path.resolve("magazine/index.html");
const outputPath = path.resolve("magazine/ArdaMoiMagazine-December-2026.pdf");
if (!fs.existsSync(htmlPath)) throw new Error("Magazine HTML source not found");

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "networkidle", timeout: 90000 });
  await page.emulateMedia({ media: "print" });
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    await Promise.all(Array.from(document.images, img =>
      img.decode().catch(() => undefined)
    ));
  });
  const pageCount = await page.locator("main.magazine > section.page").count();
  if (pageCount !== 14) throw new Error(`Expected 14 magazine pages, found ${pageCount}`);
  await page.pdf({
    path: outputPath,
    format: "A4",
    preferCSSPageSize: true,
    printBackground: true,
    displayHeaderFooter: false,
    margin: { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
    scale: 1
  });
  const stat = fs.statSync(outputPath);
  if (stat.size < 50000) throw new Error(`Generated PDF unexpectedly small: ${stat.size} bytes`);
  console.log(`Generated ${outputPath} from ${pageCount} magazine sections (${stat.size} bytes)`);
} finally {
  await browser.close();
}
