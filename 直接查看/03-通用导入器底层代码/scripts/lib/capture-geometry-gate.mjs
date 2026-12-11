import fs from 'node:fs/promises';
import path from 'node:path';

export const captureGeometryMarkers = Object.freeze([
  'data-matbox-frozen-main-region',
  'data-matbox-frozen-layout-box',
  'data-matbox-frozen-card-grid-box',
  'data-matbox-frozen-carousel-geometry',
]);

export function auditPublishedCaptureGeometryHtml(html, { file = '<memory>' } = {}) {
  const failures = [];
  if (typeof html === 'string') {
    for (const marker of captureGeometryMarkers) {
      const pattern = new RegExp(`\\b${marker}(?:\\s*=|\\s|>)`, 'gi');
      for (const match of html.matchAll(pattern)) {
        failures.push({ file, marker, offset: match.index });
      }
    }
    const openingTagPattern = /<([a-z][\w:-]*)\b([^>]*)>/gi;
    for (const match of html.matchAll(openingTagPattern)) {
      const attributes = match[2];
      const classValue = attributes.match(/\bclass\s*=\s*(["'])([\s\S]*?)\1/i)?.[2] ?? '';
      const styleValue = attributes.match(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/i)?.[2] ?? '';
      const legacyFixedHeight = classValue.split(/\s+/).includes('shopify-section')
        && /(?:^|;)\s*min-height:\s*[\d.]+px\s*!important(?:;|$)/i.test(styleValue);
      if (legacyFixedHeight) {
        failures.push({ file, marker: 'legacy-shopify-section-fixed-min-height', offset: match.index });
      }
    }
  }
  return {
    pass: failures.length === 0,
    failureCount: failures.length,
    failures,
  };
}

async function listHtmlFiles(root, current = root) {
  const files = [];
  for (const entry of await fs.readdir(current, { withFileTypes: true })) {
    const fullPath = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...await listHtmlFiles(root, fullPath));
    else if (entry.isFile() && /\.html?$/i.test(entry.name)) files.push(fullPath);
  }
  return files;
}

export async function auditPublishedCaptureGeometryDirectory(root) {
  const htmlFiles = await listHtmlFiles(root);
  const failures = [];
  for (const fullPath of htmlFiles) {
    const file = path.relative(root, fullPath).replaceAll('\\', '/');
    const html = await fs.readFile(fullPath, 'utf8');
    failures.push(...auditPublishedCaptureGeometryHtml(html, { file }).failures);
  }
  return {
    pass: failures.length === 0,
    root: path.resolve(root),
    htmlFileCount: htmlFiles.length,
    failureCount: failures.length,
    failures,
  };
}
