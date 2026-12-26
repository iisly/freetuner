# freetuner

광고 없는 초경량 기타 튜너, 메트로놈, 기준음 제너레이터 PWA.

## 주요 기능

- **기타 튜너 (YIN 피치 검출)**: 저음 현(6번줄 E2, Drop D D2)에서도 안정적인 자기상관 기반 검출, 8개 프리셋(Standard, Chromatic, Drop D, Eb, D Standard, Open G, DADGAD, Open D), 줄별 잠금 및 기준음 미리듣기
- **메트로놈**: Web Audio API 하드웨어 클럭 기반 Lookahead 스케줄러, 탭 템포, 박자표(2/4, 3/4, 4/4, 5/4, 6/8), 강박/약박/묵음 토글, 세분화(1~4), 3종 사운드(Click, Wood, Soft)
- **기준음 / 드론**: 기타 개방현 바로 재생, 12음 크로매틱 패드(옥타브 2~6), Triangle/Sine 파형 및 볼륨 조절
- **편의 기능**: 화면 꺼짐 방지(Wake Lock), 정음 진동 피드백, A4 캘리브레이션(430~450Hz), `# / ♭` 표기 전환, 오프라인 PWA 지원

## 로컬 개발

```bash
npm install
npm run dev
```

## 테스트 및 빌드

```bash
npm test
npm run typecheck
npm run build
```

## GitHub Pages 배포

1. GitHub 저장소 생성 후 `main` 브랜치에 push 합니다.
2. 저장소 **Settings → Pages**에서 **Source**를 **GitHub Actions**로 선택합니다.
3. 이후 `main` 브랜치에 push할 때마다 `.github/workflows/deploy.yml`이 테스트, 빌드, 배포를 자동으로 수행합니다.

## 아이콘 재생성

```bash
node scripts/generate-icons.mjs
```
