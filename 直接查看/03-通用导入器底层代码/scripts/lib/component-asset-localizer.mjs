import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function localizeComponentAsset({
  componentLibraryDir,
  sourceAssetPath,
  sourceHref,
  extension = path.extname(sourceAssetPath) || '.bin',
  mimeType = 'application/octet-stream',
}) {
  const buffer = await fs.readFile(sourceAssetPath);
  const digest = sha256(buffer);
  const fileName = `${digest.slice(0, 24)}${extension}`;
  const localHref = `/component-library/assets/${fileName}`;
  const assetsDir = path.join(componentLibraryDir, 'assets');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  const manifestPath = path.join(componentLibraryDir, 'asset-manifest.json');
  await fs.mkdir(assetsDir, { recursive: true });
  await fs.writeFile(path.join(assetsDir, fileName), buffer);

  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (!Array.isArray(manifest)) throw new TypeError('asset-manifest.json must contain an array');
  const record = {
    href: localHref,
    byteLength: buffer.byteLength,
    mimeType,
    sha256: digest,
  };
  const nextManifest = manifest.filter((asset) => asset?.href !== localHref && asset?.sha256 !== digest);
  nextManifest.push(record);
  nextManifest.sort((left, right) => String(left.href).localeCompare(String(right.href)));
  await fs.writeFile(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`);

  const changedVariants = [];
  for (const entry of await fs.readdir(variantsDir, { withFileTypes: true })) {
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.html') continue;
    const variantPath = path.join(variantsDir, entry.name);
    const before = await fs.readFile(variantPath, 'utf8');
    const after = before.replaceAll(sourceHref, localHref);
    if (after === before) continue;
    await fs.writeFile(variantPath, after);
    changedVariants.push(entry.name);
  }

  return { ...record, changedVariants: changedVariants.sort() };
}
