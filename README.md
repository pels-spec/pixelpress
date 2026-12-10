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

Click **Media** to add images (PNG, JPG, WebP, or SVG), animated GIFs, or videos (MP4, WebM, or MOV that the browser can play). You can also drop them onto the stage. Use **Text**, **Rectangle**, and **Ellipse** for other layers. A video longer than the composition makes the composition longer, up to two minutes. Drag a layer on the stage to move it, a corner handle to scale it, or the round handle to rotate it (hold Shift to snap to 15°). The timeline lists the layers from front to back. Drag a layer's name to change its stacking order, and use the eye and lock buttons to hide or lock it. Drag a layer's bar to move it in time, or drag the bar's ends to set when it appears and disappears.

To animate a property, select the layer, move the playhead, and click ◇ next to the property in the inspector or in the timeline. After a property has a keyframe, changing it at another time adds a keyframe there. Turn on **Auto-key** to add a keyframe for any property you change. Drag a keyframe to retime it. Hold Alt to turn off snapping. Double-click a track to add a keyframe. Click the curve between two keyframes to choose its easing: linear, ease in, ease out, ease in and out, overshoot, bounce, elastic, or hold. The **Animate** presets add common moves such as fades, slides, pop and bounce entrances, and spin, pulse, and float loops.

For a video or GIF layer, **Trim** sets where in the source it starts, **Speed** changes its playback rate, and **Loop** repeats it until the layer ends. **Match layer length** trims the layer bar to the end of the source. **Fit frame** and **Fill frame** size the layer to the composition.

To build a composite, put footage on layers and remove parts of it. In **Remove color**, choose **Remove a color** for green or blue screen. Click **Pick**, then click the background on the stage to sample it. Raise **Range** until the background disappears, use **Soften** to smooth the edges, and use **Spill** to remove the colored fringe. **Remove dark areas** drops a black background from effects such as fire, smoke, or light leaks. **Remove light areas** drops white paper behind line art or scans. **Blend** modes such as Screen, Add, and Multiply combine a layer with the layers below it. Video layers are silent in the preview and in the exported MP4.

Click ⟳ on a track to repeat or ping-pong its keyframes. Faded keyframes show the repeats. Set **Plays** on a selected keyframe to stop the loop after a number of plays. Drag across the **Speed** lane to make a section of the whole video play slower or faster. Choose its speed in the inspector. The time it adds or removes is shown as **plays** in the timeline toolbar.

Use **Space** to play or pause, **,** and **.** to step through frames, **Delete** to remove the selection, and **Ctrl+Z** and **Ctrl+Shift+Z** to undo and redo. **Save project** downloads a `.zip` file that includes the media, and **Open project** loads it again. Projects saved as `.json` by earlier versions still open. **Export MP4** renders every frame on the device. From the result, download the MP4, add it to the clip timeline, or open it in the Converter to make a GIF, WebP, or AVIF animation.

### Clips

Open **Clips** and add one or more MP4 or WebM files. Use the timeline to select, reorder, duplicate, or remove clips. Set a clip's in and out points, or use **Split at playhead** in the source preview. To remove a section in the middle, split at both ends and remove the resulting middle clip.

Crop each clip with pixel coordinates, add a text overlay, and choose a cut or crossfade between clips. Add a music file, set its volume, and choose whether to keep the original clip audio. **Render MP4** creates a local preview. Download it or use **Open in Converter** to make an animation. The editing timeline stays open while you switch tabs in PixelPress. Download the rendered file before closing or reloading the app.

Turn on **Edit landscape and portrait side by side** to use the same timeline for 16:9 and 9:16 versions. Play the source to preview both frames. Set the fit, position, crop, or text separately for the selected clip in each version. Choose one or more dimensions and formats for each layout, then render. Download the files individually or together as a ZIP. **Open in Converter** can turn an exported MP4 or WebM into a GIF, WebP, or AVIF animation.

## Local Library

PixelPress automatically saves the original and the output for each successful conversion. Open **Library** to preview either file, download it, or remove the saved conversion. Clearing the conversion queue leaves saved files in the Library.

Files are stored in IndexedDB in the browser profile you used to open PixelPress. The site and Windows launcher serve the application files. Image and video processing happens on the device. Use the same browser profile and app address to reopen its Library. Private browsing can discard stored files when the session ends. Clearing site data removes the Library.

## Building and deploying

Run `pnpm install --frozen-lockfile` and `pnpm build` from a fresh checkout. To deploy a Render Static Site, use the repository's root as the build root and publish `dist`. The app uses hash navigation for the Editor and Library.

### Windows launcher

After building the app, compile the Windows launcher with PowerShell. The executable serves the files in `dist`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\launcher\build.ps1
```

For a server without automatically opening the browser, run `& '.\Start PixelPress.exe' --no-browser` in PowerShell.
