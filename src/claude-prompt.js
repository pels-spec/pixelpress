// Shared by the page (Connect Claude dialog) and the MCP server (make_video prompt).
export const defaultBridgePort = 47821;

export function claudePrompt(idea = '') {
  return `You can make videos in PixelPress with the pixelpress tools.

1. Call connection_status. If PixelPress is not connected, give me the port and code it returns and wait until I say I've connected.
2. Call editor_reference once to learn the sizes, presets, easings, blend modes and fonts.
3. If anything important is unclear (size, length, transparent background, text, media to use), ask me first. Otherwise choose sensible defaults.
4. Call new_video with the right size and length. Use replace: true only after I agree to discard the current video.
5. Build the video with add_media (local file paths or URLs I give you), add_layer for text and shapes, add_svg for vector graphics you draw yourself (icons, logos, shapes, illustrations), animate for keyframes, apply_preset for quick entrances and loops, and set_speed_zones for slow motion.
   Make it look polished with set_effects (glow, drop shadow, outline, gradients, color adjustments), add_light (glow, rays, lens flare, spotlight, vignette) and add_particles (sparkles, snow, bokeh, embers, confetti). Use light and particles sparingly so the text stays readable.
   Coordinates are the centre of the layer in composition pixels, times are in milliseconds, and layer 0 is the front.
6. Check the layout with preview_frame at a few key times and fix anything that overlaps, is cut off or is hard to read.
7. When I'm happy, call export_video to save it to my Library. Only download a file if I ask, in the format I ask for.

Keep text large enough to read on a phone, leave safe margins around the edges, and keep animations purposeful.

Here's the video I want:
${idea}`;
}

// Hosted copies of PixelPress the MCP server accepts without extra settings.
export const hostedOrigins = ['https://pixelpress-hos8.onrender.com'];
export const serverFile = 'pixelpress-mcp.mjs';

const isLocal = (origin) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

// Whether the server needs PIXELPRESS_ORIGINS to accept pages from this origin.
export const needsOriginSetting = (origin) => !isLocal(origin) && !hostedOrigins.includes(origin);

// A prompt that asks Claude to install and register the MCP server itself.
export function claudeSetupPrompt(origin) {
  const url = `${origin}/mcp/${serverFile}`;
  const env = needsOriginSetting(origin) ? ` with the environment variable PIXELPRESS_ORIGINS=${origin}` : '';
  const codeEnv = env ? ` -e PIXELPRESS_ORIGINS=${origin}` : '';
  const desktopEnv = env ? `, "env": { "PIXELPRESS_ORIGINS": "${origin}" }` : '';
  return `Please set up the PixelPress MCP server so you can make videos for me in PixelPress (${origin}).

1. Check that Node.js 18 or later is installed by running node --version. If it isn't, stop and tell me how to install it.
2. Create a folder named .pixelpress in my home directory and download ${url} into it as ${serverFile}.
3. Read the downloaded file before going on. It should be a single Node.js script with no dependencies that runs an MCP server over stdio and listens only on 127.0.0.1. If it is anything else, delete it, stop and tell me.
4. Register it as an MCP server named "pixelpress" that runs node with the file's absolute path${env}:
   - In Claude Code: claude mcp add --scope user${codeEnv} pixelpress -- node "<absolute path to ${serverFile}>"
   - In Claude Desktop: add "pixelpress": { "command": "node", "args": ["<absolute path to ${serverFile}>"]${desktopEnv} } under "mcpServers" in claude_desktop_config.json, keeping any servers already there. The file is in %APPDATA%\\Claude on Windows and ~/Library/Application Support/Claude on macOS.
   If you can't run commands or edit files here, give me the exact commands and file changes to make myself instead.
5. Tell me to restart Claude Desktop or start a new Claude Code session. After that, I'll open PixelPress, go to Video Editor → Motion → Claude, and ask you to connect.`;
}
