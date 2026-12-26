// 《琉璃旱海》Glass Drought — deterministic dossier builder (Node 22).
// Copies the four storyboard screenshots into MAKEFUN_OUTPUT_DIR and writes
// dossier.json describing the entry. No clock, no randomness, sorted keys:
// two runs over the same tree produce byte-identical output.

import './vendor/makefun-game.ts';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(root, 'out');

const SCREENSHOTS = [
  { file: '1-cover.jpg', title: '封面 · 青瓮半醒', shows: '黄昏峡谷中帆驮车前景主体、熔光河床、半青的青瓮光柱与玻璃门' },
  { file: '2-crossing.jpg', title: '穿越 · 赤峡在望', shows: '低机位紧跟帆驮车穿越阶梯崖壁峡谷、扬尘与晶簇、远方赤峡' },
  { file: '3-picking.jpg', title: '采种 · 紫晶埠', shows: '帆驮车停靠紫色巨晶旁、采集爆发光环与光尘、巨晶光柱' },
  { file: '4-awakened.jpg', title: '苏醒 · 五瓮光河', shows: '黄昏俯瞰五瓮复色、五道光柱与相连的熔光河床网络' },
];

const SOURCE_FILES = [
  'game/index.html',
  'game/src/world.js',
  'game/src/render.js',
  'game/src/main.js',
  'game/src/audio.js',
  'serve.ts',
  'shots.json',
];

async function describe(relPath: string) {
  const abs = join(root, relPath);
  const body = await readFile(abs);
  const info = await stat(abs);
  return {
    path: relPath,
    bytes: info.size,
    sha256: createHash('sha256').update(body).digest('hex'),
  };
}

function jpegSize(body: Buffer): { width: number; height: number } {
  // Walk JPEG markers to the start-of-frame segment for dimensions.
  let offset = 2;
  while (offset + 9 < body.length) {
    if (body[offset] !== 0xff) break;
    const marker = body[offset + 1];
    const length = body.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: body.readUInt16BE(offset + 5), width: body.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return { width: 0, height: 0 };
}

async function main() {
  await mkdir(join(outDir, 'screenshots'), { recursive: true });

  const screenshots = [];
  for (const shot of SCREENSHOTS) {
    const rel = 'screenshots/' + shot.file;
    const body = await readFile(join(root, rel));
    const size = jpegSize(body);
    await copyFile(join(root, rel), join(outDir, rel));
    screenshots.push({
      file: rel,
      title: shot.title,
      shows: shot.shows,
      width: size.width,
      height: size.height,
      bytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
    });
  }

  const sources = [];
  for (const rel of SOURCE_FILES) sources.push(await describe(rel));

  const dossier = {
    game: '《琉璃旱海》Glass Drought',
    tagline: '驾帆驮车，送雨种，唤醒五瓮',
    genre: 'open-world driving collection',
    seed: 20261224,
    world: {
      sizeMetres: 2048,
      urns: ['青瓮', '赤峡', '琥珀', '紫晶埠', '月白'],
      crystalClusters: 5,
      route: 'glowing riverbed spline through every cluster and urn',
    },
    loop: [
      'drive the sail-cart along the glowing riverbed (WASD)',
      'collect a rain seed at the crystal cluster (E)',
      'deliver it to the urn heart (E); the basin reglazes and its pillars light',
      'the glass gate sinks after 青瓮; five urns join the river network',
    ],
    tech: {
      renderer: 'hand-written WebGL2, instanced crystals, no libraries',
      network: 'zero network requests in game/',
      audio: 'WebAudio synthesized wind and bells, deferred context',
      deterministic: 'seeded world generation; dossier double-run identical',
    },
    screenshots,
    sources,
    credit: '概念原案：Grok（xAI）',
  };

  const text = JSON.stringify(dossier, null, 2) + '\n';
  await writeFile(join(outDir, 'dossier.json'), text);
  console.log('dossier written to ' + join(outDir, 'dossier.json'));
  console.log('sha256 ' + createHash('sha256').update(text).digest('hex'));
}

await main();
