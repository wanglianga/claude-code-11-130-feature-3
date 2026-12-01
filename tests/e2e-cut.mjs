/**
 * Browser acceptance for the guillotine cut workbench, against the real built
 * app (headless Chromium via Playwright). Not part of `npm test`; run with
 * `npm run build && npm run test:e2e:cut`.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('缺少可选依赖 playwright。先运行：npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const PORT = 4293;
const exe =
  process.env.CHROME_PATH ||
  (existsSync('/tmp/hs/chrome-linux/headless_shell') ? '/tmp/hs/chrome-linux/headless_shell' : undefined);
if (process.env.LD_LIBRARY_PATH && exe && exe.startsWith('/tmp/hs')) {
  process.env.LD_LIBRARY_PATH = `/tmp/sysroot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/lib/x86_64-linux-gnu:${process.env.LD_LIBRARY_PATH}`;
}
// In a rootless container the Playwright headless shell's shared libraries are
// fetched with `apt-get download` and unpacked under /tmp/chrome-libs/root.
const localChromeLibs = ['/tmp/chrome-libs/root/usr/lib/x86_64-linux-gnu', '/tmp/chrome-libs/root/lib/x86_64-linux-gnu']
  .filter((p) => existsSync(p));
if (localChromeLibs.length > 0) {
  process.env.LD_LIBRARY_PATH = [...localChromeLibs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}
const chromeLaunch = {
  ...(exe ? { executablePath: exe } : {}),
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
};

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
      } catch {
        /* not ready */
      }
      if (Date.now() - start > timeoutMs) return reject(new Error(`服务器未在 ${timeoutMs}ms 内就绪`));
      setTimeout(tick, 200);
    };
    tick();
  });
}

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.cwd(),
  stdio: ['ignore', 'pipe', 'pipe'],
  env: process.env,
});
server.stderr.on('data', (d) => process.stderr.write(d));

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  await waitForServer(`http://127.0.0.1:${PORT}/`);
  const browser = await chromium.launch(chromeLaunch);
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 940 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(`console: ${msg.text()}`);
  });

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.canvas-shell svg');

  // Switch to the guillotine workbench.
  await page.locator('.view-switch button', { hasText: '贯穿裁切' }).click();
  await page.waitForSelector('.cut-canvas-shell svg');
  check('切换到贯穿裁切工作台并渲染母板', true);

  // 4×4 scenario is the default; plan it.
  await page.getByRole('button', { name: /生成 \/ 重新规划/ }).click();
  await page.waitForSelector('.cut-verdict.optimal');
  const verdict = (await page.locator('.cut-verdict').innerText()).replace(/\s+/g, ' ');
  check('4×4 规划标记为已证最优', verdict.includes('已证最优'), verdict.slice(0, 100));
  check('4×4 总切割长度为 8', verdict.includes('总切割长度') && /8\b/.test(verdict), verdict);
  check('4×4 刀数为 3', /刀数\s*3/.test(verdict), verdict);
  check('独立检查器核验通过', verdict.includes('核验通过'), verdict);
  const opRows = await page.locator('.cut-ops tbody tr').count();
  check('工序清单列出 3 刀', opRows === 3, `${opRows} 行`);

  // Walk through the whole tree using the "下一刀" button.
  await page.getByRole('button', { name: '开始演练', exact: true }).click();
  await page.waitForSelector('.cut-frontier');
  for (let i = 0; i < 3; i += 1) {
    await page.getByRole('button', { name: '下一刀', exact: true }).click();
    await page.waitForTimeout(80);
  }
  const walkText = (await page.locator('.cut-frontier').innerText()).replace(/\s+/g, ' ');
  const sideText = (await page.locator('section:has(h2:text("切树演练"))').innerText()).replace(/\s+/g, ' ');
  check('演练 3 刀后报告完成', sideText.includes('演练完成'), sideText.slice(0, 120));
  check('四件零件全部成为成品', ['R1', 'R2', 'R3', 'R4'].every((id) => sideText.includes(id)), walkText.slice(0, 100));
  const doneRows = await page.locator('.cut-ops tbody tr.done').count();
  check('工序清单三刀均标记已切', doneRows === 3, `${doneRows} 行已切`);

  // Undo one cut: the last operation goes back to pending.
  await page.getByRole('button', { name: '撤销一刀', exact: true }).click();
  await page.waitForTimeout(80);
  const doneAfterUndo = await page.locator('.cut-ops tbody tr.done').count();
  check('撤销一刀后只剩 2 刀已切', doneAfterUndo === 2, `${doneAfterUndo} 行已切`);
  // Reset clears the walk-through.
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await page.waitForTimeout(80);
  const doneAfterReset = await page.locator('.cut-ops tbody tr.done').count();
  check('重置后无已切刀', doneAfterReset === 0, `${doneAfterReset} 行已切`);

  // The ring layout must be rejected with evidence.
  await page.getByRole('button', { name: /6×6 五件环排/ }).click();
  await page.getByRole('button', { name: /生成 \/ 重新规划/ }).click();
  await page.waitForSelector('.cut-verdict.impossible');
  const impossible = (await page.locator('.cut-verdict').innerText()).replace(/\s+/g, ' ');
  check('环排布局被拒绝（无法贯穿分离）', impossible.includes('无法贯穿分离'), impossible.slice(0, 120));
  const evidenceRows = await page.locator('.cut-evidence tbody tr').count();
  check('证据表列出全部穿件候选切线', evidenceRows > 0, `${evidenceRows} 条`);
  check('环排无法开始演练', await page.getByRole('button', { name: '开始演练', exact: true }).isDisabled());

  // Missing part validation: remove every part row.
  const removeButtons = page.locator('.cut-part-row button.danger');
  const removeCount = await removeButtons.count();
  for (let i = 0; i < removeCount; i += 1) {
    await page.locator('.cut-part-row button.danger').first().click();
  }
  await page.getByRole('button', { name: /生成 \/ 重新规划/ }).click();
  await page.waitForSelector('.cut-verdict.invalid');
  const invalid = (await page.locator('.cut-verdict').innerText());
  check('缺件时返回校验错误而非成功', invalid.includes('缺件'), invalid.replace(/\s+/g, ' ').slice(0, 80));

  // Restore the 4×4 scenario and confirm plan invalidation on edit.
  await page.getByRole('button', { name: /4×4 四件铺满/ }).click();
  await page.getByRole('button', { name: /生成 \/ 重新规划/ }).click();
  await page.waitForSelector('.cut-verdict.optimal');
  // Change the board width; the old plan must be flagged stale.
  await page.getByLabel('母板宽').fill('5');
  await page.waitForSelector('.banner.warn');
  const staleBanner = (await page.locator('.banner.warn').innerText()).replace(/\s+/g, ' ');
  check('尺寸更改后旧计划提示失效', staleBanner.includes('计划已失效'), staleBanner);

  // SVG export of the current plan.
  await page.getByRole('button', { name: /生成 \/ 重新规划/ }).click();
  await page.waitForSelector('.cut-verdict.optimal');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.getByRole('button', { name: '导出 SVG 切树' }).click(),
  ]);
  const dir = mkdtempSync(join(tmpdir(), 'cut-'));
  const svgPath = join(dir, 'cut.svg');
  await download.saveAs(svgPath);
  const { readFileSync } = await import('node:fs');
  const svgText = readFileSync(svgPath, 'utf8');
  check('导出 SVG 含切树、工序清单与指纹', svgText.includes('工序清单') && svgText.includes('切树') && svgText.includes('guillotine-cut-planner'), `${svgText.length} 字节`);

  check('无运行期 JS 错误', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  await browser.close();
} catch (err) {
  console.error(err);
  results.push({ name: '运行异常', pass: false, detail: String(err) });
} finally {
  server.kill('SIGTERM');
}

const failed = results.filter((r) => !r.pass);
writeFileSync(join(process.cwd(), 'e2e-cut-report.json'), JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length === 0 ? 0 : 1);
