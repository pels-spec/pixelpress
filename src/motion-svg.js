// Prepares SVG markup written by Claude (or anyone) to be used as an image layer.
// The result is drawn with an <img>, so scripts never run, but it is still cleaned: scripts, event
// handlers, foreignObject and links to other files are removed so the canvas stays exportable.
// Pure string work, so it runs in Node tests as well as the browser.

export const maxSvgBytes = 2 * 1024 * 1024;
const rootTag = /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/i;
const svgNamespace = 'http://www.w3.org/2000/svg';

function attribute(tag, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? (match[2] ?? match[3]) : undefined;
}

function setAttribute(tag, name, value) {
  const pattern = new RegExp(`(^|\\s)${name}\\s*=\\s*("[^"]*"|'[^']*')`, 'i');
  if (pattern.test(tag)) return tag.replace(pattern, (all, lead) => `${lead}${name}="${value}"`);
  return tag.replace(/\s*\/?>$/, (end) => ` ${name}="${value}"${end.trim()}`);
}

// Pixels from a length such as "120", "120px" or "12.5". Percentages and other units are not sizes.
function pixels(value) {
  const match = /^\s*(\d*\.?\d+)\s*(px)?\s*$/i.exec(value ?? '');
  return match ? Number(match[1]) : undefined;
}

export function prepareSvg(markup, { maxSide = 2048 } = {}) {
  let svg = String(markup ?? '').trim();
  if (!svg) throw new Error('svg is empty. Give the SVG markup, starting with <svg>.');
  if (svg.length > maxSvgBytes) throw new Error('That SVG is larger than 2 MB. Simplify it or use fewer path points.');
  svg = svg.replace(/^\s*<\?xml[^>]*\?>/i, '').replace(/<!DOCTYPE[^>]*(\[[\s\S]*?\])?\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!rootTag.test(svg)) throw new Error('This is not SVG markup. It must start with an <svg> element.');

  svg = svg
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Only links inside the drawing (#id) and embedded data: images are kept.
    .replace(/\s(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/gi, (all, quoted, double, single) => {
      const target = (double ?? single ?? '').trim();
      return target.startsWith('#') || /^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i.test(target) ? all : '';
    })
    .replace(/url\(\s*(?!['"]?#)(['"]?)[^)]*\1\s*\)/gi, (all) => /url\(\s*['"]?data:image\//i.test(all) ? all : 'none');

  let tag = rootTag.exec(svg)[0];
  const original = tag;
  if (!attribute(tag, 'xmlns')) tag = setAttribute(tag, 'xmlns', svgNamespace);
  if (/\sxlink:/i.test(svg) && !/xmlns:xlink\s*=/i.test(tag)) tag = setAttribute(tag, 'xmlns:xlink', 'http://www.w3.org/1999/xlink');

  const viewBox = (attribute(tag, 'viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasViewBox = viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0;
  const declaredWidth = pixels(attribute(tag, 'width'));
  const declaredHeight = pixels(attribute(tag, 'height'));
  let width = declaredWidth;
  let height = declaredHeight;
  if (!(width && height)) {
    if (!hasViewBox) throw new Error('Give the <svg> a viewBox (for example viewBox="0 0 400 300") or numeric width and height so PixelPress knows its size.');
    const ratio = viewBox[2] / viewBox[3];
    width = declaredWidth ?? (declaredHeight ? declaredHeight * ratio : viewBox[2]);
    height = declaredHeight ?? (declaredWidth ? declaredWidth / ratio : viewBox[3]);
  }
  if (!hasViewBox) tag = setAttribute(tag, 'viewBox', `0 0 ${width} ${height}`);

  // Rasterised large so the shape stays sharp when the layer is scaled up.
  const fit = maxSide / Math.max(width, height);
  const outputWidth = Math.max(1, Math.round(width * fit));
  const outputHeight = Math.max(1, Math.round(height * fit));
  tag = setAttribute(setAttribute(tag, 'width', String(outputWidth)), 'height', String(outputHeight));
  return { markup: svg.replace(original, () => tag), width: outputWidth, height: outputHeight };
}
