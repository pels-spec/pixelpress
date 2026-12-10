# PixelPress

PixelPress runs in the browser. Run `pnpm install --frozen-lockfile` and `pnpm dev` from a fresh checkout to work on it locally.

If you have the built Windows version, double-click **Start PixelPress.exe** to open the app in your default browser. Keep its console window open while using the app.

The launcher runs on Windows with .NET Framework 4.x and serves the app at `http://127.0.0.1:43172/`. The stable address lets your browser reopen the same Library after a restart. Node.js is not required to run the app. Keep `Start PixelPress.exe` alongside the `dist` folder when moving or copying it.

## Resizing images

Click **Convert image** or **Convert video** on a file to process it by itself. For a batch, use the queue checkboxes and click **Convert selected**. **Clear selection** lets you start with an empty selection. You can apply bulk settings to the checked files or adjust each file individually.

Set Width and/or Height in pixels. Blank dimensions preserve the original size. One dimension scales proportionally. With **Keep aspect ratio** checked, two dimensions define a box the output fits inside. Uncheck it to set an exact width and height. The output dimensions appear below the controls.

JPG, PNG, and WebP files can be converted to WebP or AVIF. GIF files are converted to looping animated WebP, preserving their frames, timing, and transparency. WebP is selected automatically for GIF input because the app's AVIF encoder only produces still images.

GIF conversion checks the source frame dimensions and total work before decoding. For very large animations, use a shorter GIF or reduce the output size.

Edit **Download filename** before converting to use that name in the Library, or before downloading from the queue to change the download name. PixelPress adds the output extension and keeps duplicate names unique inside ZIP downloads.

## Converting videos

Open an MP4 or WebM and choose GIF, WebP, or AVIF for an animated output. The **Video clip** controls set the start, length, and frame rate. Leave length blank to convert through the end of the video. Animations are silent, and animated AVIF uses opaque frames. Reducing the clip length, dimensions, or frame rate makes conversion faster and generally produces a smaller file.

PixelPress loads its video encoder from the local app files and processes the video in a browser worker. [FFmpeg WebAssembly](https://github.com/ffmpegwasm/ffmpeg.wasm)

## Video Editor

The Video Editor has two modes: **Motion** creates an animated video from images, text, and shapes. **Clips** edits existing videos.

### Motion

Click **New** to start a video. Choose a size (Full HD, HD, 4K, vertical 9:16, portrait 4:5, square, or a custom width and height), the length, and the frame rate. Turn on **Transparent background** to make a video with no background, such as an overlay or a lower third. The stage shows a checkerboard where the video is transparent. You can change the name, size, and background later in the **Composition** panel when no layer is selected.

Click **Media** to add images (PNG, JPG, WebP, or SVG), animated GIFs, or videos (MP4, WebM, or MOV that the browser can play). You can also drop them onto the stage. Use **Text**, **Rectangle**, and **Ellipse** for other layers. A video longer than the composition makes the composition longer, up to two minutes. Drag a layer on the stage to move it, a corner handle to scale it, or the round handle to rotate it (hold Shift to snap to 15°). The timeline lists the layers from front to back. Drag a layer's name to change its stacking order, and use the eye and lock buttons to hide or lock it. Drag a layer's bar to move it in time, or drag the bar's ends to set when it appears and disappears.

To animate a property, select the layer, move the playhead, and click ◇ next to the property in the inspector or in the timeline. After a property has a keyframe, changing it at another time adds a keyframe there. Turn on **Auto-key** to add a keyframe for any property you change. Drag a keyframe to retime it. Hold Alt to turn off snapping. Double-click a track to add a keyframe. Click the curve between two keyframes to choose its easing: linear, ease in, ease out, ease in and out, overshoot, bounce, elastic, or hold. The **Animate** presets add common moves such as fades, slides, pop and bounce entrances, and spin, pulse, and float loops.

For a video or GIF layer, **Trim** sets where in the source it starts, **Speed** changes its playback rate, and **Loop** repeats it until the layer ends. **Match layer length** trims the layer bar to the end of the source. **Fit frame** and **Fill frame** size the layer to the composition.

To build a composite, put footage on layers and remove parts of it. In **Remove color**, choose **Remove a color** for green or blue screen. Click **Pick**, then click the background on the stage to sample it. Raise **Range** until the background disappears, use **Soften** to smooth the edges, and use **Spill** to remove the colored fringe. **Remove dark areas** drops a black background from effects such as fire, smoke, or light leaks. **Remove light areas** drops white paper behind line art or scans. **Blend** modes such as Screen, Add, and Multiply combine a layer with the layers below it. Video layers are silent in the preview and in the exported video.

Click ⟳ on a track to repeat or ping-pong its keyframes. Faded keyframes show the repeats. Set **Plays** on a selected keyframe to stop the loop after a number of plays. Drag across the **Speed** lane to make a section of the whole video play slower or faster. Choose its speed in the inspector. The time it adds or removes is shown as **plays** in the timeline toolbar.

Use **Space** to play or pause, **,** and **.** to step through frames, **Delete** to remove the selection, and **Ctrl+Z** and **Ctrl+Shift+Z** to undo and redo. **Save project** downloads a `.zip` file that includes the media, and **Open project** loads it again. Projects saved as `.json` by earlier versions still open. **Export video** renders every frame on the device and saves the result to your **Library**. It does not download anything. A video with a solid background saves as MP4, and a transparent video saves as WebM. To get a file, choose a format under **Download as** and click **Download**:

- **MP4** (H.264) plays everywhere. A transparent video gets its background color.
- **WebM** (VP8) keeps transparency in Chrome, Edge, Firefox, and most editing apps.
- **MOV** (ProRes 4444) is a large, high-quality file for Premiere Pro, Final Cut Pro, and DaVinci Resolve. It keeps transparency.
- **GIF** is limited to 800 px and 25 FPS. Its transparency has hard edges.
- **Animated WebP** is limited to 800 px. It is smaller than a GIF and has smooth transparency.

Formats other than the saved one are rendered again when you download them. From the result, you can also add the video to the clip timeline or open it in the Converter.

### Clips

Open **Clips** and add one or more MP4 or WebM files. Use the timeline to select, reorder, duplicate, or remove clips. Set a clip's in and out points, or use **Split at playhead** in the source preview. To remove a section in the middle, split at both ends and remove the resulting middle clip.

Crop each clip with pixel coordinates, add a text overlay, and choose a cut or crossfade between clips. Add a music file, set its volume, and choose whether to keep the original clip audio. **Render MP4** creates the video and saves it to your Library. Download it or use **Open in Converter** to make an animation. The editing timeline stays open while you switch tabs in PixelPress.

Turn on **Edit landscape and portrait side by side** to use the same timeline for 16:9 and 9:16 versions. Play the source to preview both frames. Set the fit, position, crop, or text separately for the selected clip in each version. Choose one or more dimensions and formats for each layout, then render. Download the files individually or together as a ZIP. **Open in Converter** can turn an exported MP4 or WebM into a GIF, WebP, or AVIF animation.

## Making videos with Claude

PixelPress includes an MCP server that lets Claude build videos in the Motion editor. Claude can start a video at any size, upload your images, GIFs, and videos from file paths or URLs, add text and shapes, draw SVG graphics, add glow, shadow, outline and gradient effects, add lights (soft glows, rays, lens flares, spotlights, vignettes) and particles (sparkles, snow, bokeh, embers, confetti), set keyframes, apply animation presets, add slow-motion sections, check frames, and export the result to your Library. The server is a single file with no dependencies and needs Node.js 18 or later.

Every copy of PixelPress serves the server at `/mcp/pixelpress-mcp.mjs`, for example `https://pixelpress-hos8.onrender.com/mcp/pixelpress-mcp.mjs`. The build creates this file from `mcp/pixelpress-mcp.mjs` and `src/claude-prompt.js`.

1. In PixelPress, go to **Video Editor → Motion** and click **Claude**.
2. Set up the server in one of these ways:
   - **Let Claude set it up:** Copy the setup prompt into Claude Code, or into Claude Desktop if it can edit files or run commands. Claude checks for Node.js, downloads the server to a `.pixelpress` folder in your user folder, reads it, and adds it to its settings. If Claude can't make the changes itself, it gives you the steps.
   - **Claude Desktop:** Download the server, save it as `C:\Users\YOUR-NAME\.pixelpress\pixelpress-mcp.mjs` (on a Mac, `/Users/YOUR-NAME/.pixelpress/pixelpress-mcp.mjs`), and add the configuration from the dialog in **Settings → Developer → Edit config**.
   - **Claude Code:** Download the server to the same place and run the `claude mcp add` command from the dialog.
3. Restart Claude Desktop, or start a new Claude Code session.
4. Ask Claude to connect to PixelPress. It gives you a code. Enter the code in the dialog and click **Connect**. If your browser asks whether the site can reach devices on your local network, choose **Allow**. The code is saved in `~/.pixelpress/mcp-code`, so the tab reconnects by itself after a reload or when Claude restarts.
5. Copy the video prompt from the dialog into Claude and add a description of the video you want. In Claude Desktop, you can also choose the **make_video** prompt from the PixelPress server.

The page and the server talk only over `127.0.0.1`. The server accepts pages from `localhost`, `127.0.0.1` (including the Windows launcher), and `https://pixelpress-hos8.onrender.com`. For a copy hosted elsewhere, the dialog and setup prompt add `PIXELPRESS_ORIGINS` with that site's address. Use Chrome, Edge, or Firefox with a hosted copy. Set `PIXELPRESS_MCP_PORT` to use a port other than 47821, and enter the same port in the dialog. Only one tab can be connected at a time. To change which hosted address the server allows by default, edit `hostedOrigins` in `src/claude-prompt.js`.

Claude reads media files from your computer only when you ask it to add them, and the server accepts only image and video files up to 150 MB. The files go to the PixelPress tab, not to Claude. Claude does receive the frames it previews and a description of the video's layers and text.

The tools are `connection_status`, `editor_reference`, `new_video`, `get_video`, `set_composition`, `add_layer`, `add_media`, `add_svg`, `add_light`, `add_particles`, `set_effects`, `update_layer`, `animate`, `apply_preset`, `remove_layer`, `set_speed_zones`, `preview_frame`, `undo`, and `export_video`. `new_video` does not discard a video that has layers unless Claude passes `replace`, so Claude asks before replacing your work. `export_video` saves to the Library and downloads a file only when you ask for a format.

## Local Library

PixelPress automatically saves the original and the output for each successful conversion, and every video you export from the Video Editor. Open **Library** to preview either file, download it, or remove the saved conversion. Clearing the conversion queue leaves saved files in the Library.

Files are stored in IndexedDB in the browser profile you used to open PixelPress. The site and Windows launcher serve the application files. Image and video processing happens on the device. Use the same browser profile and app address to reopen its Library. Private browsing can discard stored files when the session ends. Clearing site data removes the Library.

## Building and deploying

Run `pnpm install --frozen-lockfile` and `pnpm build` from a fresh checkout. To deploy a Render Static Site, use the repository's root as the build root and publish `dist`. The app uses hash navigation for the Editor and Library.

### Windows launcher

After building the app, compile the Windows launcher with PowerShell. The executable serves the files in `dist`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\launcher\build.ps1
```

For a server without automatically opening the browser, run `& '.\Start PixelPress.exe' --no-browser` in PowerShell.
