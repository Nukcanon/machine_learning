// 속도·방향 CNN 학습

// ---------------------------------------------------------
// 1. 사진 불러오기
// ---------------------------------------------------------
// 사진을 모델에 넣을 크기로 바꿈. 자율주행에서도 똑같이 사용
function prepare(photo) {
  return shrink(photo, 160, 120);
}

const folder = await photos.choose('speed');
let data = await photos.load(folder, prepare); // 찍은 시간 순서

// 정지 사진(속도 0, 꺾기 0)은 [정지도 배우기]를 켜고 32장 이상일 때만 학습
const isStop = (photo) => photo.speed === 0 && photo.steer === 0;
const stops = data.filter(isStop).length;
if (!cfg.learn_stop || stops < 32) data = data.filter((photo) => !isStop(photo));
if (cfg.learn_stop && stops < 32) screen.warn(`정지 사진을 ${32 - stops}장 더 모으세요. 이번에는 정지를 빼고 학습합니다.`);

// ---------------------------------------------------------
// 2. 학습, 검증, 시험으로 나누기
// ---------------------------------------------------------
// 이어 찍은 사진은 서로 거의 같으므로, 시간 순서대로 50구간으로 나눠 구간째로 떼어 놓음
const train = [], valid = [], test = [];
data.forEach((photo, i) => {
  const part = Math.floor(i * 50 / data.length) % 10;
  if (part < 8) train.push(photo);
  else if (part === 8) valid.push(photo);
  else test.push(photo);
});
print(`학습 ${train.length}장, 검증 ${valid.length}장, 시험 ${test.length}장`);

// ---------------------------------------------------------
// 3. 모델
// ---------------------------------------------------------
const { conv2d, dense, dropout, flatten, rescaling } = tf.layers;
const model = tf.sequential({ layers: [
  rescaling({ scale: 1 / 127.5, offset: -1, inputShape: [120, 160, 3] }), // 0~255를 -1~1로 바꿔 학습을 안정시킴
  conv2d({ filters: 16, kernelSize: 5, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 24, kernelSize: 5, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 32, kernelSize: 5, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 48, kernelSize: 3, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 48, kernelSize: 3, activation: 'relu' }),
  flatten(),
  dropout({ rate: 0.2 }),
  dense({ units: 100, activation: 'relu' }),
  dropout({ rate: 0.1 }),
  dense({ units: 50, activation: 'relu' }),
  dense({ units: 2 }), // 꺾는 정도, 속도
] });

// ---------------------------------------------------------
// 4. 학습
// ---------------------------------------------------------
// 종류를 고르는 것이 아니라 숫자를 맞히므로 평균 제곱 오차를 사용
const trainer = new Trainer(model, { rate: cfg.speed_rate, goal: 'number' });

// 좌우로 뒤집고 꺾는 방향도 반대로
const mirror = (photo) => ({ ...photo, image: flipLeftRight(photo.image), steer: -photo.steer });

for (let epoch = 1; epoch <= cfg.speed_epochs && !controls.finish; epoch++) {
  trainer.rate = cfg.speed_rate;

  // 뒤집은 사진까지 보도록 한 에폭에 두 번씩 학습
  const list = cfg.speed_mirror ? [...train, ...train] : train;
  for (const batch of makeBatches(list, cfg.speed_batch)) {
    if (controls.finish) break; // [학습 마치기]
    await trainer.step(batch.map((photo) => {
      if (cfg.speed_mirror && Math.random() < 0.5) photo = mirror(photo);
      return { ...photo, image: moveAndZoom(photo.image, 0) }; // 옆으로 옮기면 정답이 달라지므로 위아래로만
    }));
  }

  // 학습하지 않은 사진으로 검증
  const result = await trainer.check(valid);
  screen.epoch(epoch, result);

  if (result.checkScore <= cfg.speed_target / 100) { print('목표 차이에 도달했습니다.'); break; }
  if (trainer.waited >= cfg.speed_patience) { print('더 나아지지 않아 학습을 마칩니다.'); break; }
}

trainer.useBest(); // 검증 오차가 가장 작았던 때의 모델로

// ---------------------------------------------------------
// 5. 저장과 채점
// ---------------------------------------------------------
await models.save(model, 'SPEED');

const answers = await trainer.predict(test);
const average = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
['steer', 'speed'].forEach((key, i) => {
  const gap = average(test.map((photo, n) => Math.abs(answers[n][i] - photo[key]))) * 100;
  const middle = average(train.map((photo) => photo[key]));
  const base = average(test.map((photo) => Math.abs(middle - photo[key]))) * 100;
  print(`${key === 'steer' ? '꺾는 정도' : '속도'}의 차이: ${gap.toFixed(1)}%  (사진을 보지 않고 평균만 답하면 ${base.toFixed(1)}%)`);
});
screen.score(test, answers);
