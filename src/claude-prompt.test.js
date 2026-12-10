import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeSetupPrompt, needsOriginSetting } from './claude-prompt.js';

test('the setup prompt points at the hosted server file and only sets origins when needed', () => {
  const hosted = claudeSetupPrompt('https://pixelpress-hos8.onrender.com');
  assert.match(hosted, /download https:\/\/pixelpress-hos8\.onrender\.com\/mcp\/pixelpress-mcp\.mjs/);
  assert.doesNotMatch(hosted, /PIXELPRESS_ORIGINS/);
  assert.equal(needsOriginSetting('http://localhost:5179'), false);
  assert.equal(needsOriginSetting('http://127.0.0.1:43172'), false);
  const other = claudeSetupPrompt('https://video.example.com');
  assert.match(other, /PIXELPRESS_ORIGINS=https:\/\/video\.example\.com/);
  assert.match(other, /"env": \{ "PIXELPRESS_ORIGINS": "https:\/\/video\.example\.com" \}/);
});
