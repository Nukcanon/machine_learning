// 속도·방향 주행

// ---------------------------------------------------------
// 1. 모델
// ---------------------------------------------------------
const model = await models.choose('SPEED');

// ---------------------------------------------------------
// 2. 사진 맞추기
// ---------------------------------------------------------
// 카메라 화면 맞추기
function adjust(photo) {
  if (cfg.flip_h) photo = flipLeftRight(photo);
  if (cfg.flip_v) photo = flipUpDown(photo);
  return cover(photo, cfg.top, cfg.bottom, cfg.left, cfg.right);
}

// 사진을 모델에 넣을 크기로 바꿈. 학습할 때와 똑같이
function prepare(photo) {
  return shrink(photo, 160, 120);
}

// ---------------------------------------------------------
// 3. 자동차 명령
// ---------------------------------------------------------
// 꺾기: 왼쪽 -1 ~ 오른쪽 1, 속도: 뒤 -1 ~ 앞 1
function carCommand(steer, speed) {
  const x = Math.round(Math.min(Math.max(steer, -1), 1) * 100);
  const y = Math.round(Math.min(Math.max(speed, -1), 1) * 100);
  if (x === 0 && y === 0) return 'stop';

  // 앞의 방향과 속도는 예전 펌웨어용, 뒤의 x와 y는 새 펌웨어가 사용
  if (Math.abs(x) > 30 && y >= 0) return `${x > 0 ? 'R' : 'L'},${Math.abs(x) * 7},${x},${y}`;
  return `${y < 0 ? 'B' : 'F'},${Math.abs(y) * 7},${x},${y}`;
}

// ---------------------------------------------------------
// 4. 판단하기
// ---------------------------------------------------------
async function judge(photo) {
  const start = performance.now();
  let [steer, speed] = await predict(model, prepare(photo));
  if (speed < 0.08 && Math.abs(steer) <= 0.3) [steer, speed] = [0, 0]; // 아주 느리고 거의 곧으면 정지 (펌웨어는 작은 속도에도 바퀴를 굴림)
  steer = Math.min(Math.max(steer * cfg.steer_scale / 100, -1), 1);
  speed = Math.min(Math.max(speed * cfg.speed_scale / 100, 0), 1);
  screen.result([steer, speed], performance.now() - start);

  if (controls.driving) car.send(carCommand(steer, speed));
  else car.send('stop');
}

// ---------------------------------------------------------
// 5. 자율주행
// ---------------------------------------------------------
await car.connect();

while (true) {
  const photo = adjust(await car.photo()); // 가장 최근 사진 한 장
  screen.show(photo);
  await judge(photo);
}
