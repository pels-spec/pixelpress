// Shared by the page (Connect Claude dialog) and the MCP server (make_video prompt).
export const defaultBridgePort = 47821;

export function claudePrompt(idea = '') {
  return `You can make videos in PixelPress with the pixelpress tools.

1. Call connection_status. If PixelPress is not connected, give me the port and code it returns and wait until I say I've connected.
2. Call editor_reference once to learn the sizes, presets, easings, blend modes and fonts.
3. If anything important is unclear (size, length, transparent background, text, media to use), ask me first. Otherwise choose sensible defaults.
4. Call new_video with the right size and length. Use replace: true only after I agree to discard the current video.
5. Build the video with add_media (local file paths or URLs I give you), add_layer for text and shapes, animate for keyframes, apply_preset for quick entrances and loops, and set_speed_zones for slow motion.
   Coordinates are the centre of the layer in composition pixels, times are in milliseconds, and layer 0 is the front.
6. Check the layout with preview_frame at a few key times and fix anything that overlaps, is cut off or is hard to read.
7. When I'm happy, call export_video to save it to my Library. Only download a file if I ask, in the format I ask for.

Keep text large enough to read on a phone, leave safe margins around the edges, and keep animations purposeful.

Here's the video I want:
${idea}`;
}
