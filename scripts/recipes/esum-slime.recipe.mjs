import fs from 'fs';
import path from 'path';
import { PNG } from 'pngjs';
import {
  assertSourcesExist,
  createAtomicPackWriter,
  createEmpty,
  extractLayerAlpha,
  loadRequiredPng,
} from '../rigkit/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SRC_DIR = path.join(ROOT, 'assets-src', 'esum-slime', 'parts');
const OUT_DIR = path.join(ROOT, 'public', 'characters', 'esum-slime');
const W = 864;
const H = 1152;

const REQUIRED = [
  '01_back_hair.png',
  '02_body_inner.png',
  '03_arms.png',
  '04_face_base.png',
  '05_nose_mouth.png',
  '06_eye_sclera.png',
  '11_brow.png',
  '12_13_hair_side.png',
  '14_hair_bangs.png',
  '15_headwear.png',
];

assertSourcesExist(SRC_DIR, REQUIRED);

function loadNative(file, label) {
  const png = loadRequiredPng(SRC_DIR, file, W, H);
  return extractLayerAlpha(png, { mode: 'native', label });
}

function splitX(png, splitAtX) {
  const right = createEmpty(W, H); // viewer's left (x < splitAtX) = character's _R
  const left = createEmpty(W, H);  // viewer's right (x >= splitAtX) = character's _L
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const dst = x < splitAtX ? right : left;
      dst.data[i] = png.data[i];
      dst.data[i + 1] = png.data[i + 1];
      dst.data[i + 2] = png.data[i + 2];
      dst.data[i + 3] = png.data[i + 3];
    }
  }
  return { right, left };
}

function splitY(png, splitAtY) {
  const top = createEmpty(W, H);
  const bottom = createEmpty(W, H);
  for (let y = 0; y < H; y++) {
    const dst = y < splitAtY ? top : bottom;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      dst.data[i] = png.data[i];
      dst.data[i + 1] = png.data[i + 1];
      dst.data[i + 2] = png.data[i + 2];
      dst.data[i + 3] = png.data[i + 3];
    }
  }
  return { top, bottom };
}

function buildAvatarFromMaster() {
  const masterPath = path.join(ROOT, 'assets-src', 'esum-slime', 'master_864x1152.png');
  const master = PNG.sync.read(fs.readFileSync(masterPath));
  const size = 256;
  const cx = 432;
  const cy = 225;
  const half = 150;
  const x0 = cx - half;
  const y0 = cy - half;
  const srcSize = half * 2;
  const avatar = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    const sy = Math.min(H - 1, Math.floor(y0 + (y / size) * srcSize));
    for (let x = 0; x < size; x++) {
      const sx = Math.min(W - 1, Math.floor(x0 + (x / size) * srcSize));
      const si = (sy * W + sx) * 4;
      const di = (y * size + x) * 4;
      avatar.data[di] = master.data[si];
      avatar.data[di + 1] = master.data[si + 1];
      avatar.data[di + 2] = master.data[si + 2];
      avatar.data[di + 3] = master.data[si + 3];
    }
  }
  return avatar;
}

const backHair = loadNative('01_back_hair.png', 'back_hair');
const bodyInner = loadNative('02_body_inner.png', 'body_inner');
const arms = loadNative('03_arms.png', 'arms');
const faceBase = loadNative('04_face_base.png', 'face_base');
const noseMouth = loadNative('05_nose_mouth.png', 'nose_mouth');
const sclera = loadNative('06_eye_sclera.png', 'eye_sclera');
const brow = loadNative('11_brow.png', 'brow');
const hairSide = loadNative('12_13_hair_side.png', 'hair_side');
const hairBangs = loadNative('14_hair_bangs.png', 'hair_bangs');
const headSlime = loadNative('15_headwear.png', 'prop_hat_slime');

const { right: armR, left: armL } = splitX(arms, 432);
const { top: nose, bottom: mouthClosed } = splitY(noseMouth, 263);
const { right: scleraR, left: scleraL } = splitX(sclera, 432);
const { right: browR, left: browL } = splitX(brow, 432);
const { right: hairSideR, left: hairSideL } = splitX(hairSide, 432);

const writer = createAtomicPackWriter(OUT_DIR, 'esum-slime', W, H);

writer.registerPart({
  id: 'back_hair',
  name: 'Back Hair',
  nameZh: '后发',
  group: 'hair',
  png: backHair,
  pivotPx: [432, 160],
  meshCols: 16,
  meshRows: 14,
});

writer.registerPart({
  id: 'arm_R',
  name: 'Right Arm',
  nameZh: '右臂',
  group: 'body',
  png: armR,
  pivotPx: [358, 360],
  meshCols: 10,
  meshRows: 14,
});

writer.registerPart({
  id: 'arm_L',
  name: 'Left Arm',
  nameZh: '左臂',
  group: 'body',
  png: armL,
  pivotPx: [506, 360],
  meshCols: 10,
  meshRows: 14,
});

writer.registerPart({
  id: 'body_inner',
  name: 'Body Inner',
  nameZh: '身体',
  group: 'body',
  png: bodyInner,
  pivotPx: [432, 560],
  meshCols: 16,
  meshRows: 36,
});

writer.registerPart({
  id: 'face_base',
  name: 'Face Base',
  nameZh: '脸部底色',
  group: 'head',
  png: faceBase,
  pivotPx: [432, 240],
  meshCols: 14,
  meshRows: 14,
});

writer.registerPart({
  id: 'nose',
  name: 'Nose',
  nameZh: '鼻子',
  group: 'face',
  png: nose,
  pivotPx: [432, 256],
  meshCols: 2,
  meshRows: 2,
});

writer.registerPart({
  id: 'eye_R_sclera',
  name: 'Right Sclera',
  nameZh: '右眼白',
  group: 'face',
  png: scleraR,
  pivotPx: [393, 240],
  meshCols: 8,
  meshRows: 4,
});

writer.registerPart({
  id: 'eye_L_sclera',
  name: 'Left Sclera',
  nameZh: '左眼白',
  group: 'face',
  png: scleraL,
  pivotPx: [471, 240],
  meshCols: 8,
  meshRows: 4,
});

writer.registerPart({
  id: 'mouth_closed',
  name: 'Mouth Closed',
  nameZh: '闭嘴',
  group: 'face',
  png: mouthClosed,
  pivotPx: [432, 272],
  meshCols: 8,
  meshRows: 4,
});

writer.registerPart({
  id: 'brow_R',
  name: 'Right Brow',
  nameZh: '右眉',
  group: 'face',
  png: browR,
  pivotPx: [393, 206],
  meshCols: 8,
  meshRows: 2,
});

writer.registerPart({
  id: 'brow_L',
  name: 'Left Brow',
  nameZh: '左眉',
  group: 'face',
  png: browL,
  pivotPx: [471, 206],
  meshCols: 8,
  meshRows: 2,
});

writer.registerPart({
  id: 'hair_side_R',
  name: 'Right Side Hair',
  nameZh: '右侧发',
  group: 'hair',
  png: hairSideR,
  pivotPx: [365, 190],
  meshCols: 10,
  meshRows: 14,
});

writer.registerPart({
  id: 'hair_side_L',
  name: 'Left Side Hair',
  nameZh: '左侧发',
  group: 'hair',
  png: hairSideL,
  pivotPx: [499, 190],
  meshCols: 10,
  meshRows: 14,
});

writer.registerPart({
  id: 'hair_bangs',
  name: 'Front Bangs',
  nameZh: '前刘海',
  group: 'hair',
  png: hairBangs,
  pivotPx: [432, 160],
  meshCols: 14,
  meshRows: 12,
});

writer.registerPart({
  id: 'prop_hat_slime',
  name: 'Head Slime',
  nameZh: '头顶史莱姆',
  group: 'accessory',
  png: headSlime,
  pivotPx: [434, 112],
  meshCols: 6,
  meshRows: 6,
});

writer.writeAvatar(buildAvatarFromMaster());

writer.commit({
  modelName: 'esum-slime-wip',
  version: '0.1.0-wip',
  headPivot: [432, 305],
  neckPivot: [432, 325],
  eyeLCenter: [471, 240],
  eyeRCenter: [393, 240],
  mouthCenter: [432, 272],
  bust: false,
});

fs.writeFileSync(
  path.join(OUT_DIR, 'LICENSE.md'),
  `# Esum — Slime Mascot (\`esum-slime\`)\n\n` +
    `- **Credit**: Original character created for Zimam.\n` +
    `- **License**: All rights reserved. Personal/project use for Zimam only; do not redistribute it or include it in a public Capsule character pack without Zimam's explicit permission.\n`,
  'utf8'
);

console.log('Packed esum-slime WIP into', OUT_DIR);
