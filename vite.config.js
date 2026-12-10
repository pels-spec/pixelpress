import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Serves mcp/pixelpress-mcp.mjs as one file (with src/claude-prompt.js inlined) at /mcp/pixelpress-mcp.mjs,
// so people using a hosted copy of PixelPress can download the MCP server.
const serverPath = '/mcp/pixelpress-mcp.mjs';
function mcpServerFile() {
  const server = readFileSync(new URL('./mcp/pixelpress-mcp.mjs', import.meta.url), 'utf8');
  const shared = readFileSync(new URL('./src/claude-prompt.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  const importLine = /^import \{[^}]*\} from '\.\.\/src\/claude-prompt\.js';\r?$/m;
  if (!importLine.test(server)) throw new Error('mcp/pixelpress-mcp.mjs no longer imports src/claude-prompt.js in the expected way.');
  return server.replace(importLine, () => `// ---- Inlined from src/claude-prompt.js\n${shared.trim()}\n// ----`);
}

const mcpServer = () => ({
  name: 'pixelpress-mcp-server',
  configureServer(server) {
    server.middlewares.use(serverPath, (req, res) => {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.end(mcpServerFile());
    });
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: serverPath.slice(1), source: mcpServerFile() });
  },
});

export default defineConfig({
  plugins: [react(), mcpServer()],
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg'],
  },
  worker: {
    format: 'es',
  },
});
