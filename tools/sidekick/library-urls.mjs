export function toSidekickPreviewPath(value) {
  if (!value) return value;
  const pathname = value.includes('://') ? new URL(value).pathname : value;
  const match = pathname.match(/\/((?:blocks\/aero\/[^/]+|(?:blocks|templates)\/[^/]+)\/[^/.]+)\.html$/);
  if (match) return `/${match[1]}.html`;
  if (pathname.match(/\/(blocks|templates)\//)) {
    return pathname.endsWith('.html') ? pathname : `${pathname}.html`;
  }
  return pathname;
}

export function normalizeBlockLibraryRow({ name, path, value }, previewBase, contentBase) {
  const previewPath = toSidekickPreviewPath(path || value);
  return {
    name,
    path: `${previewBase}${previewPath}`,
    value: `${contentBase}${previewPath}`,
  };
}

export function toSidekickBlockRow({ name, path, value }, previewBase) {
  const previewPath = toSidekickPreviewPath(path || value);
  const previewUrl = `${previewBase}${previewPath}`;
  return { name, path: previewPath, value: previewUrl };
}
