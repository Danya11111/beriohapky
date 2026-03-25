import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const files = [
  'src/bot/commands/start.ts',
  'src/bot/commands/menu.ts',
  'src/bot/handlers/message.handler.ts',
  'src/bot/menu/menu.builder.ts',
];

describe('telegram url guardrails', () => {
  it('critical bot URL builders use shared telegram-links helper', () => {
    for (const rel of files) {
      const abs = join(ROOT, rel);
      const content = readFileSync(abs, 'utf-8');
      expect(content).toContain("from '../../utils/telegram-links'");
      expect(content.includes("config.telegram.webappUrl.replace(/\\/$/, '')")).toBe(false);
    }
  });

  it('backend should not build raw t.me start links manually', () => {
    const targets = [
      'src/api/controllers/admin.controller.ts',
      'src/config/customer-data.ts',
    ];
    for (const rel of targets) {
      const content = readFileSync(join(ROOT, rel), 'utf-8');
      if (rel.endsWith('admin.controller.ts')) {
        expect(content).toContain('buildTelegramStartLink');
        expect(content.includes('https://t.me/${')).toBe(false);
      }
    }
  });
});
