import { chromium } from 'playwright';
import { serve } from '/home/user/thunderhead/scripts/serve.mjs';
const server = await serve(0);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
const page = await browser.newPage();
page.on('console', (m) => console.log('console:', m.text()));
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js`);
console.log(await page.evaluate(async () => {
  const g = await import('/lab/engine/graph/index.js'), n = await import('/lab/engine/graph/nodes/_test-nodes.js');
  n.registerTestNodes(); (await import("/lab/engine/graph/device.js")).onLost((g, why) => console.log("LOST", JSON.stringify(why), new Error().stack));
  const canvas = document.createElement('canvas'); document.body.append(canvas);
  const photo = await g.openPhoto({ id: 'vp', kind: 'raf', w: 700, h: 500, phase: [0, 0] }, { sink: 't.output' });
  const seen = [], vp = photo.viewport(canvas, { onStage: (s) => seen.push(JSON.stringify(s)) });
  vp.show({ gain: 1 }, { zoom: 1, cx: 350, cy: 250, w: 300, h: 200 }, 'best');
  for (let k = 0; k < 300 && vp.stage().shown !== 'best'; k++) await new Promise((r) => setTimeout(r, 10));
  return seen.slice(-6).join('\n');
}));
await browser.close(); server.close();
