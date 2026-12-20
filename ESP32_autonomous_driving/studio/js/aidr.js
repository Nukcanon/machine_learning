// 단독 주행용 모델 파일. 펌웨어의 cnn.h가 읽는 형식: 'AIDR', 가중치 개수, 검사 값, 가중치(float32)
import { crc32 } from './zip.js';

// 층마다 [가중치 모양(세로, 가로, 입력, 출력)], 치우침
export const LAYERS = [[5, 5, 1, 12], [3, 3, 12, 24], [3, 3, 24, 32], [2560, 48], [48, 4]];
const COUNT = LAYERS.reduce((sum, shape) => sum + shape.reduce((a, b) => a * b) + shape.at(-1), 0);
const wrong = () => new Error('단독 주행용 모델이 아닙니다. [단독 주행용 CNN 학습]으로 만든 모델을 고르세요.');

// 출력을 맨 앞으로 옮긴다(펌웨어가 읽는 순서). back이면 되돌린다.
function turn(from, outputs, back = false) {
  const inputs = from.length / outputs, to = new Float32Array(from.length);
  for (let o = 0; o < outputs; o++) {
    for (let i = 0; i < inputs; i++) {
      if (back) to[i * outputs + o] = from[o * inputs + i];
      else to[o * inputs + i] = from[i * outputs + o];
    }
  }
  return to;
}

// weights: [가중치, 치우침, 가중치, 치우침, ...] 순서의 { shape, data }
export function toFile(weights) {
  if (weights.length !== LAYERS.length * 2 || LAYERS.some((shape, i) => String(weights[i * 2].shape) !== String(shape))) {
    throw new Error('모델의 층 구조가 펌웨어와 다릅니다. 합성곱 12·24·32, 완전연결 48·4로 맞추세요.');
  }
  const all = new Float32Array(COUNT);
  let at = 0;
  weights.forEach(({ shape, data }, i) => { all.set(i % 2 ? data : turn(data, shape.at(-1)), at); at += data.length; });
  const body = new Uint8Array(all.buffer), file = new Uint8Array(12 + body.length), head = new DataView(file.buffer);
  file.set(new TextEncoder().encode('AIDR'));
  head.setInt32(4, COUNT, true);
  head.setUint32(8, crc32(body), true);
  file.set(body, 12);
  return file.buffer;
}

export function fromFile(buffer) {
  const file = new Uint8Array(buffer), head = new DataView(file.buffer, file.byteOffset);
  if (file.length !== 12 + COUNT * 4 || new TextDecoder().decode(file.subarray(0, 4)) !== 'AIDR' || head.getInt32(4, true) !== COUNT) throw wrong();
  const body = file.slice(12);
  if (crc32(body) !== head.getUint32(8, true)) throw new Error('모델 파일이 손상되었습니다. 다시 내보내거나 다른 모델을 고르세요.');
  const all = new Float32Array(body.buffer), weights = [];
  let at = 0;
  const take = (size) => all.slice(at, at += size);
  for (const shape of LAYERS) {
    weights.push({ shape, data: turn(take(shape.reduce((a, b) => a * b)), shape.at(-1), true) });
    weights.push({ shape: [shape.at(-1)], data: take(shape.at(-1)) });
  }
  return weights;
}

// 보드에 올릴 때 카메라 화면 설정(뒤집기, 가리기)을 끼워 넣는다.
export function pack(buffer, mask) {
  fromFile(buffer);
  const view = new Int32Array([mask.flip_h, mask.flip_v, mask.top, mask.bottom, mask.left, mask.right].map(Number));
  const file = new Uint8Array(buffer.byteLength + 24);
  file.set(new Uint8Array(buffer, 0, 12));
  file.set(new Uint8Array(view.buffer), 12);
  file.set(new Uint8Array(buffer, 12), 36);
  return file;
}
