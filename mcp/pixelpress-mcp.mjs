#!/usr/bin/env node
// PixelPress MCP server. Claude talks to it over stdio; an open PixelPress page connects to it over
// http://127.0.0.1 and runs the editing commands. No dependencies: needs Node 18 or later.
import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { claudePrompt, defaultBridgePort, hostedOrigins } from '../src/claude-prompt.js';

const VERSION = '1.1.0';
const PORT = Number(process.env.PIXELPRESS_MCP_PORT) || defaultBridgePort;
const EXTRA_ORIGINS = (process.env.PIXELPRESS_ORIGINS ?? '').split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean);
const MAX_MEDIA_BYTES = 150 * 1024 * 1024;
const POLL_WAIT = 25_000;
const PAGE_GONE = 40_000;
const log = (...parts) => process.stderr.write(`[pixelpress-mcp] ${parts.join(' ')}\n`);

const mediaTypes = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};

// ---------------------------------------------------------------- Pairing code

// The code is kept between runs so a PixelPress tab that connected once reconnects by itself.
async function pairingCode() {
  if (process.env.PIXELPRESS_MCP_CODE) return process.env.PIXELPRESS_MCP_CODE.trim().toUpperCase();
  const file = join(homedir(), '.pixelpress', 'mcp-code');
  try {
    const saved = (await readFile(file, 'utf8')).trim();
    if (/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(saved)) return saved;
  } catch { /* first run */ }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  const code = `${part()}-${part()}`;
  try {
    await mkdir(join(homedir(), '.pixelpress'), { recursive: true });
    await writeFile(file, code, { mode: 0o600 });
  } catch (error) {
    log('Could not save the pairing code:', error.message);
  }
  return code;
}

const CODE = await pairingCode();

// ---------------------------------------------------------------- Page bridge

const page = { id: null, lastSeen: 0, waiting: null, url: '' };
const queue = [];
const pending = new Map();
let bridgeError = '';
let failedCodes = 0;

const connected = () => Boolean(page.id) && Date.now() - page.lastSeen < PAGE_GONE;

function allowedOrigin(origin) {
  if (!origin) return false;
  if (EXTRA_ORIGINS.includes(origin) || hostedOrigins.includes(origin)) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    return (protocol === 'http:' || protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

function send(res, status, body, origin) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-PixelPress-Code, X-PixelPress-Page';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Private-Network'] = 'true';
  }
  res.writeHead(status, headers);
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function flush() {
  if (!page.waiting || !queue.length) return;
  const { res, origin, timer } = page.waiting;
  page.waiting = null;
  clearTimeout(timer);
  send(res, 200, queue.shift(), origin);
}

async function readBody(req, limit = 40 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const bridge = createServer(async (req, res) => {
  const origin = req.headers.origin;
  // Browsers always send Origin on cross-origin requests; requests without one (or from other sites) are refused.
  if (!allowedOrigin(origin)) return send(res, 403, { error: 'This website is not allowed to connect. Set PIXELPRESS_ORIGINS to allow it.' });
  if (req.method === 'OPTIONS') return send(res, 204, undefined, origin);
  if (req.headers['x-pixelpress-code'] !== CODE) {
    failedCodes += 1;
    await new Promise((done) => setTimeout(done, Math.min(5000, 250 * failedCodes)));
    return send(res, 401, { error: 'Wrong connection code.' }, origin);
  }
  failedCodes = 0;
  const pageId = String(req.headers['x-pixelpress-page'] ?? '');
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method === 'POST' && pathname === '/connect') {
      const body = await readBody(req, 64 * 1024);
      if (page.waiting) {
        send(page.waiting.res, 409, { error: 'Another PixelPress tab connected to Claude.' }, page.waiting.origin);
        clearTimeout(page.waiting.timer);
        page.waiting = null;
      }
      // A new or reloaded tab cannot finish commands sent to the old one.
      if (page.id && page.id !== pageId) {
        queue.length = 0;
        for (const [id, entry] of pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error('The PixelPress tab was reloaded or replaced before it finished. Call get_video to see what the editor has now.'));
          pending.delete(id);
        }
      }
      page.id = pageId;
      page.lastSeen = Date.now();
      page.url = String(body.url ?? '').slice(0, 300);
      log('PixelPress connected from', origin);
      return send(res, 200, { ok: true, version: VERSION }, origin);
    }
    if (pageId !== page.id) return send(res, 409, { error: 'Another PixelPress tab is connected to Claude.' }, origin);
    page.lastSeen = Date.now();
    if (req.method === 'GET' && pathname === '/poll') {
      if (page.waiting) {
        clearTimeout(page.waiting.timer);
        send(page.waiting.res, 204, undefined, page.waiting.origin);
      }
      const timer = setTimeout(() => {
        if (page.waiting?.res === res) page.waiting = null;
        send(res, 204, undefined, origin);
      }, POLL_WAIT);
      page.waiting = { res, origin, timer };
      req.on('close', () => {
        if (page.waiting?.res === res) {
          clearTimeout(timer);
          page.waiting = null;
        }
      });
      return flush();
    }
    if (req.method === 'POST' && pathname === '/reply') {
      const body = await readBody(req);
      const entry = pending.get(body.id);
      if (entry) {
        pending.delete(body.id);
        clearTimeout(entry.timer);
        if (body.ok) entry.resolve(body.result); else entry.reject(new Error(String(body.error || 'PixelPress could not do that.')));
      }
      return send(res, 200, { ok: true }, origin);
    }
    if (req.method === 'POST' && pathname === '/progress') {
      const body = await readBody(req, 64 * 1024);
      pending.get(body.id)?.onProgress?.(body);
      return send(res, 200, { ok: true }, origin);
    }
    return send(res, 404, { error: 'Not found' }, origin);
  } catch (error) {
    return send(res, 400, { error: error.message }, origin);
  }
});

bridge.on('error', (error) => {
  bridgeError = error.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use, probably by another copy of the PixelPress MCP server. Close it, or set PIXELPRESS_MCP_PORT to another port and use that port in PixelPress.`
    : `The PixelPress bridge could not start: ${error.message}`;
  log(bridgeError);
});
bridge.listen(PORT, '127.0.0.1', () => log(`Waiting for PixelPress on http://127.0.0.1:${PORT} with code ${CODE}`));

function notConnectedMessage() {
  if (bridgeError) return bridgeError;
  return [
    'PixelPress is not connected.',
    'Ask the user to open PixelPress, go to Video Editor → Motion, click "Claude" in the toolbar, and enter:',
    `  Port: ${PORT}`,
    `  Code: ${CODE}`,
    'Then try again.',
  ].join('\n');
}

function callPage(tool, args, { timeout = 60_000, onProgress } = {}) {
  if (!connected()) return Promise.reject(new Error(notConnectedMessage()));
  const id = randomBytes(8).toString('hex');
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`PixelPress did not answer within ${Math.round(timeout / 1000)} seconds. Check that its tab is still open.`));
    }, timeout);
    pending.set(id, { resolve: resolvePromise, reject, timer, onProgress });
    queue.push({ id, tool, args });
    flush();
  });
}

// ---------------------------------------------------------------- Media input

async function loadMediaArg(args) {
  if (args.path) {
    const path = String(args.path).startsWith('file:') ? fileURLToPath(args.path) : resolve(String(args.path));
    if (!isAbsolute(path)) throw new Error('Give an absolute file path.');
    const type = mediaTypes[extname(path).toLowerCase()];
    if (!type) throw new Error(`Only images (PNG, JPG, WebP, GIF, SVG) and videos (MP4, WebM, MOV) can be added. ${basename(path)} is not one of them.`);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new Error(`There is no file at ${path}.`);
    if (info.size > MAX_MEDIA_BYTES) throw new Error(`${basename(path)} is larger than 150 MB.`);
    return { name: basename(path), type, data: (await readFile(path)).toString('base64') };
  }
  if (args.url) {
    let url;
    try { url = new URL(String(args.url)); } catch { throw new Error('That URL is not valid.'); }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https URLs can be downloaded.');
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Downloading ${url.href} failed with HTTP ${response.status}.`);
    const declared = Number(response.headers.get('content-length'));
    if (declared > MAX_MEDIA_BYTES) throw new Error('That file is larger than 150 MB.');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_MEDIA_BYTES) throw new Error('That file is larger than 150 MB.');
    const fromPath = mediaTypes[extname(url.pathname).toLowerCase()];
    const header = (response.headers.get('content-type') ?? '').split(';')[0].trim();
    const type = Object.values(mediaTypes).includes(header) ? header : fromPath;
    if (!type) throw new Error(`${url.href} is not an image or video PixelPress can use (it was ${header || 'an unknown type'}).`);
    const extension = Object.entries(mediaTypes).find(([, value]) => value === type)[0];
    const name = decodeURIComponent(basename(url.pathname)) || 'download';
    return { name: extname(name) ? name : `${name}${extension}`, type, data: buffer.toString('base64') };
  }
  if (args.data) {
    const type = String(args.mimeType ?? '');
    if (!Object.values(mediaTypes).includes(type)) throw new Error('Give mimeType as one of: ' + [...new Set(Object.values(mediaTypes))].join(', '));
    const data = String(args.data).replace(/^data:[^,]*,/, '');
    if (data.length * 0.75 > MAX_MEDIA_BYTES) throw new Error('That file is larger than 150 MB.');
    return { name: String(args.filename || `media${Object.entries(mediaTypes).find(([, value]) => value === type)[0]}`), type, data };
  }
  throw new Error('Give one of path, url, or data (base64) for the media.');
}

// ---------------------------------------------------------------- Tools

const num = (description, extra = {}) => ({ type: 'number', description, ...extra });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const layerRef = str('Layer id or exact layer name (see get_video).');
const propsSchema = {
  type: 'object',
  additionalProperties: true,
  description: 'Layer properties. Common: x, y (centre, in composition pixels), width, height, scale (%), rotation (degrees), opacity (0-100), blur (px), blend. '
    + 'Text: text, fontSize, fontWeight, fontFamily, color. Rectangle: fill, radius. Ellipse: fill. '
    + 'Any layer: glow, glowColor, glowIntensity, shadowBlur, shadowX, shadowY, shadowColor, shadowOpacity, strokeWidth, strokeColor, fillTo, gradientAngle, brightness, contrast, saturation, hue (see set_effects). '
    + 'Light: lightKind, color, intensity, softness, rayCount, seed. Particles: particleKind, color, count, particleSize, speed, seed. '
    + 'Image/video: key (none|color|dark|light), keyColor, keyTolerance, keySoftness, keySpill. Video: trim (ms into source), rate (playback speed), loopMedia (boolean). '
    + 'Setting an animated property here removes its keyframes and makes it constant.',
};
const timing = {
  start: num('When the layer appears, in ms from the start of the video.'),
  end: num('When the layer disappears, in ms.'),
};

const tools = [
  {
    name: 'connection_status',
    description: 'Check whether a PixelPress tab is connected. If not, returns the port and code the user must enter in PixelPress (Video Editor → Motion → Claude). Call this first.',
    inputSchema: { type: 'object', properties: {} },
    local: true,
  },
  {
    name: 'editor_reference',
    description: 'List the size presets, animation presets, easing curves, blend modes, fonts, colour-key modes, export formats and property limits the editor supports.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'new_video',
    description: 'Start a new video, replacing the one in the editor. Give a size preset or width and height. If the current video has layers, this fails unless replace is true: ask the user before discarding their work.',
    inputSchema: {
      type: 'object',
      properties: {
        name: str('Video name, used for the saved file.'),
        size: str('Size preset: "1920x1080" (Full HD), "1280x720" (HD), "3840x2160" (4K), "1080x1920" (Vertical 9:16), "1080x1350" (Portrait 4:5), "1080x1080" (Square).'),
        width: num('Custom width in pixels (16-4096). Overrides size.'),
        height: num('Custom height in pixels (16-4096). Overrides size.'),
        duration: num('Length in ms (200-120000). Default 5000.'),
        fps: { type: 'number', enum: [24, 25, 30, 50, 60], description: 'Frame rate. Default 30.' },
        background: str('Background colour as #rrggbb. Used for MP4 when the background is transparent.'),
        transparent: { type: 'boolean', description: 'Transparent background (exports WebM, MOV, GIF or WebP with alpha).' },
        replace: { type: 'boolean', description: 'Discard the current video if it has layers.' },
      },
    },
  },
  {
    name: 'get_video',
    description: 'Read the whole video: composition settings, every layer (front to back) with its id, timing, properties and keyframes, media details, and speed zones.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'set_composition',
    description: 'Change the video settings: name, size, length, frame rate, background colour or transparency.',
    inputSchema: {
      type: 'object',
      properties: {
        name: str('Video name.'), width: num('Width in px.'), height: num('Height in px.'), duration: num('Length in ms.'),
        fps: { type: 'number', enum: [24, 25, 30, 50, 60] }, background: str('#rrggbb'), transparent: { type: 'boolean' },
      },
    },
  },
  {
    name: 'add_layer',
    description: 'Add a text, rectangle or ellipse layer. New layers go in front unless index is given (0 = front).',
    inputSchema: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['text', 'rect', 'ellipse'] },
        name: str('Layer name.'),
        text: str('Text for a text layer. Use \\n for line breaks.'),
        props: propsSchema,
        ...timing,
        index: num('Stacking position, 0 = front.'),
      },
    },
  },
  {
    name: 'add_media',
    description: 'Upload an image, GIF or video to the page and add it as a layer. Give an absolute local file path, an http(s) URL, or base64 data with mimeType. '
      + 'Media is fitted inside the frame (fit: "contain"), fills it ("cover"), or keeps its pixel size ("none"). A video longer than the composition makes the composition longer (up to 2 minutes).',
    inputSchema: {
      type: 'object',
      properties: {
        path: str('Absolute path of a file on this computer.'),
        url: str('http or https URL of an image or video.'),
        data: str('Base64 file contents (alternative to path or url).'),
        mimeType: str('MIME type when using data, e.g. image/png.'),
        filename: str('File name when using data.'),
        name: str('Layer name. Defaults to the file name.'),
        fit: { type: 'string', enum: ['contain', 'cover', 'none'], description: 'Default: images and GIFs use 60% of the frame; videos use contain.' },
        props: propsSchema,
        ...timing,
        index: num('Stacking position, 0 = front.'),
      },
    },
  },
  {
    name: 'add_svg',
    description: 'Draw a vector graphic: give SVG markup you write (logos, icons, shapes, illustrations, badges, patterns, gradients, paths) and it becomes an image layer. '
      + 'The <svg> needs a viewBox (e.g. viewBox="0 0 400 300") or numeric width and height. Use inline fills, strokes, gradients (linearGradient/radialGradient) and filters; '
      + 'scripts, foreignObject and links to other files are removed. It is rendered large so it stays sharp when scaled. To change an SVG later, remove the layer and add a new one. '
      + 'Glow, shadow, adjustments and animation all work on it afterwards.',
    inputSchema: {
      type: 'object',
      required: ['svg'],
      properties: {
        svg: str('Complete SVG markup starting with <svg>.'),
        name: str('Layer name.'),
        fit: { type: 'string', enum: ['contain', 'cover', 'none'], description: 'Default: 60% of the frame. contain fits inside the frame, cover fills it.' },
        props: propsSchema,
        ...timing,
        index: num('Stacking position, 0 = front.'),
      },
    },
  },
  {
    name: 'add_light',
    description: 'Add a light effect layer. kind: glow (soft light blob), rays (light beams from a point, rotate it with the spin preset), flare (lens flare with streak and ghosts), '
      + 'spotlight (darkens everything outside a lit area; move it with animate x/y), vignette (darkened frame edges). Glow, rays and flare add light to what is behind them, so put them in front of the layers they should light. '
      + 'Size with props width/height, place with x/y, tune with intensity, softness, color (and rayCount, seed for rays). Animate opacity or intensity to pulse or fade, x/y to sweep.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['glow', 'rays', 'flare', 'spotlight', 'vignette'], description: 'Default glow.' },
        color: str('#rrggbb. Light color, or the shade color of a spotlight/vignette (default black).'),
        name: str('Layer name.'),
        props: propsSchema,
        ...timing,
        index: num('Stacking position, 0 = front.'),
      },
    },
  },
  {
    name: 'add_particles',
    description: 'Add a particle layer that fills an area: sparkles (twinkling stars), snow (falling), bokeh (soft drifting discs), embers (rising sparks), confetti (falling colored pieces). '
      + 'Always repeatable: a frame looks the same every time. Tune with props count (1-500), particleSize, speed (100 = normal), color (not confetti), seed (different layout), width/height (area).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['sparkles', 'snow', 'bokeh', 'embers', 'confetti'], description: 'Default sparkles.' },
        color: str('#rrggbb particle color.'),
        name: str('Layer name.'),
        props: propsSchema,
        ...timing,
        index: num('Stacking position, 0 = front.'),
      },
    },
  },
  {
    name: 'set_effects',
    description: 'Add or change glow, shadow, outline, gradient and color adjustments on any layer (text, shapes, SVG, images, video). Give a style for a quick look, and/or specific values. '
      + 'style: neon (bright glow in the layer\'s color), soft-glow (wide white halo), drop-shadow, outline. color sets the style\'s accent color. '
      + 'glow = glow radius in px with glowColor and glowIntensity 0-100; shadowBlur, shadowX, shadowY, shadowColor, shadowOpacity 0-100; strokeWidth (px) and strokeColor for text and shapes; '
      + 'gradientFrom + gradientTo (colors) with gradientAngle (0 = left to right, 90 = top to bottom) for text and shapes (gradientTo "none" removes it); brightness, contrast, saturation (100 = unchanged) and hue (-180 to 180). '
      + 'clear: true removes all effects first. Glow, strokeWidth and the adjustments can be animated with animate.',
    inputSchema: {
      type: 'object',
      required: ['layer'],
      properties: {
        layer: layerRef,
        style: { type: 'string', enum: ['neon', 'soft-glow', 'drop-shadow', 'outline'] },
        color: str('Accent color for the style, #rrggbb.'),
        clear: { type: 'boolean', description: 'Remove every effect from the layer before applying these.' },
        glow: num('Glow radius in px (0-200). 0 turns it off.'),
        glowColor: str('#rrggbb'),
        glowIntensity: num('0-100, how strong the glow is.'),
        shadowBlur: num('Shadow blur in px (0-200).'),
        shadowX: num('Shadow offset right, px.'),
        shadowY: num('Shadow offset down, px.'),
        shadowColor: str('#rrggbb'),
        shadowOpacity: num('0-100.'),
        strokeWidth: num('Outline width in px (0-100), for text and shapes.'),
        strokeColor: str('#rrggbb'),
        gradientFrom: str('Gradient start color #rrggbb (the layer\'s own color).'),
        gradientTo: str('Gradient end color #rrggbb, or "none".'),
        gradientAngle: num('Degrees; 0 = left to right, 90 = top to bottom.'),
        brightness: num('100 = unchanged (0-300).'),
        contrast: num('100 = unchanged (0-300).'),
        saturation: num('100 = unchanged, 0 = grey (0-300).'),
        hue: num('Hue rotation in degrees (-180 to 180).'),
      },
    },
  },
  {
    name: 'update_layer',
    description: 'Change a layer: name, constant property values, timing, visibility, lock, or stacking position. Use animate for values that change over time.',
    inputSchema: {
      type: 'object',
      required: ['layer'],
      properties: {
        layer: layerRef, name: str('New name.'), text: str('New text for a text layer.'), props: propsSchema, ...timing,
        visible: { type: 'boolean' }, locked: { type: 'boolean' }, index: num('Move to this stacking position, 0 = front.'),
      },
    },
  },
  {
    name: 'animate',
    description: 'Set keyframes for one property of a layer. Times are in ms on the composition timeline. Each keyframe\'s ease shapes the motion from it to the next keyframe. '
      + 'loop "repeat" or "pingpong" repeats the keyframed section (repeat = extra cycles, 0 = until the layer ends). Animatable: x, y, width, height, scale, rotation, opacity, blur, plus fontSize (text) and radius (rectangles).',
    inputSchema: {
      type: 'object',
      required: ['layer', 'property', 'keyframes'],
      properties: {
        layer: layerRef,
        property: str('Property to animate.'),
        keyframes: {
          type: 'array',
          items: {
            type: 'object', required: ['time', 'value'],
            properties: {
              time: num('ms'), value: num('Value at this time.'),
              ease: { type: 'string', enum: ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back-out', 'bounce', 'elastic', 'hold'] },
            },
          },
          description: 'Keyframes. An empty list removes the animation.',
        },
        merge: { type: 'boolean', description: 'Keep existing keyframes and add or replace these. Default false (replace all).' },
        loop: { type: 'string', enum: ['none', 'repeat', 'pingpong'] },
        repeat: num('Extra loop cycles; 0 = loop until the layer ends.'),
      },
    },
  },
  {
    name: 'apply_preset',
    description: 'Add a ready-made animation to a layer starting at a time: fade-in, fade-out, slide-up, slide-in, pop-in, drop-in (bounce), spin, pulse, float, shake.',
    inputSchema: {
      type: 'object', required: ['layer', 'preset'],
      properties: { layer: layerRef, preset: str('Preset id.'), time: num('Start time in ms. Default 0, or the layer start.') },
    },
  },
  {
    name: 'remove_layer',
    description: 'Delete a layer.',
    inputSchema: { type: 'object', required: ['layer'], properties: { layer: layerRef } },
  },
  {
    name: 'set_speed_zones',
    description: 'Replace the speed zones. A zone plays a section of the timeline slower (speed < 1, slow motion) or faster (speed > 1). Allowed speeds: 0.1, 0.25, 0.5, 0.75, 1.5, 2, 3, 4. Zones cannot overlap. An empty list removes them.',
    inputSchema: {
      type: 'object', required: ['zones'],
      properties: {
        zones: {
          type: 'array',
          items: { type: 'object', required: ['start', 'end', 'speed'], properties: { start: num('ms'), end: num('ms'), speed: num('Playback speed.') } },
        },
      },
    },
  },
  {
    name: 'preview_frame',
    description: 'Render one frame of the video as an image so you can check the layout. time is on the output timeline, in ms.',
    inputSchema: {
      type: 'object',
      properties: { time: num('Output time in ms. Default 0.'), maxSize: num('Longest side of the image in px (64-1280). Default 640.') },
    },
  },
  {
    name: 'undo',
    description: 'Undo the last change in the editor.',
    inputSchema: { type: 'object', properties: { steps: num('How many changes to undo. Default 1.') } },
  },
  {
    name: 'export_video',
    description: 'Render the video and save it to the PixelPress Library (MP4, or WebM when the background is transparent). Can take a few minutes for long or large videos. '
      + 'Set download to also download a file in a format the user asked for.',
    inputSchema: {
      type: 'object',
      properties: { download: { type: 'string', enum: ['mp4', 'webm', 'mov', 'gif', 'webp'], description: 'Also download the video in this format.' } },
    },
  },
];

const prompts = [{
  name: 'make_video',
  title: 'Make a video in PixelPress',
  description: 'Guide Claude through building a video in the connected PixelPress editor.',
  arguments: [{ name: 'idea', description: 'What the video should show, its size and length.', required: false }],
}];

async function callTool(name, args = {}, progressToken) {
  if (name === 'connection_status') {
    return text(connected()
      ? `PixelPress is connected${page.url ? ` (${page.url})` : ''}. You can use the other tools.`
      : notConnectedMessage());
  }
  const tool = tools.find((item) => item.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}.`);
  let pageArgs = args;
  if (name === 'add_media') {
    const { path, url, data, mimeType, filename, ...rest } = args;
    pageArgs = { ...rest, file: await loadMediaArg({ path, url, data, mimeType, filename }) };
  }
  const onProgress = progressToken === undefined ? undefined : ({ message, progress }) => {
    write({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress: Math.round((progress ?? 0) * 100), total: 100, message } });
  };
  const timeout = name === 'export_video' ? 20 * 60_000 : name === 'add_media' ? 180_000 : 60_000;
  const result = await callPage(name, pageArgs, { timeout, onProgress });
  if (name === 'preview_frame' && result?.image) {
    return { content: [{ type: 'image', data: result.image, mimeType: 'image/png' }, { type: 'text', text: result.note ?? '' }] };
  }
  return text(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}

const text = (value) => ({ content: [{ type: 'text', text: value }] });

// ---------------------------------------------------------------- MCP over stdio

const supportedVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function handle(message) {
  const { id, method, params = {} } = message;
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: supportedVersions.includes(params.protocolVersion) ? params.protocolVersion : supportedVersions[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'pixelpress', title: 'PixelPress', version: VERSION },
        instructions: 'Tools for building videos in the PixelPress editor open in the user\'s browser. Call connection_status first. Use the make_video prompt for the full workflow.',
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: tools.map(({ local, ...tool }) => tool) };
    case 'tools/call':
      try {
        return await callTool(params.name, params.arguments ?? {}, params._meta?.progressToken);
      } catch (error) {
        return { ...text(error.message), isError: true };
      }
    case 'prompts/list':
      return { prompts };
    case 'prompts/get':
      if (params.name !== 'make_video') throw Object.assign(new Error(`Unknown prompt ${params.name}`), { code: -32602 });
      return {
        description: prompts[0].description,
        messages: [{ role: 'user', content: { type: 'text', text: claudePrompt(params.arguments?.idea ?? '') } }],
      };
    default:
      if (id === undefined) return undefined;
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

const lines = createInterface({ input: process.stdin });
lines.on('line', async (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  if (message.id === undefined) return handle(message).catch(() => {});
  try {
    const result = await handle(message);
    write({ jsonrpc: '2.0', id: message.id, result });
  } catch (error) {
    write({ jsonrpc: '2.0', id: message.id, error: { code: error.code ?? -32603, message: error.message } });
  }
});
lines.on('close', () => process.exit(0));

