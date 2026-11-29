# 옛 역할(시험·구현·리뷰) 빼기 보고

## 쉬운 요약

예전 방식의 세 역할(시험 작업자, 구현 작업자, 리뷰 작업자)을 레일에서 뺐습니다. 이 역할은 옛 레일 2.x 를 자기 사본으로 쓰는 session-viewer 만 썼고, session-viewer 는 건드리지 않았습니다. 시험 역할만 쓰던 "시험 기준선"(커밋 전 새 시험을 잠그는 목록 파일)도 함께 빠져서, 실행 코드는 3,474줄에서 3,386줄로 88줄 줄었습니다. 앞 판의 3,442줄보다도 56줄 적습니다. 옛 역할 이름이 남은 설정을 가진 레포에 설치하면, 예산 알림과 같은 꼴로 한 줄만 알립니다. 막힌 것은 없습니다.

## 지운 것 (HEAD 8b72320 기준 파일:줄)

| 파일:줄 | 무엇 |
|---|---|
| `scripts/lib/baseline.mjs:1-30` (파일 전체) | 시험 기준선 찍기·읽기 |
| `scripts/lib/plan.mjs:23-25` | `isTestRole`·`isImplRole`·`isReviewRole` |
| `scripts/lib/plan.mjs:80` | `inScope` (기준선만 썼음) |
| `scripts/lib/steps.mjs:2-3, 56-82, 87` | 시험 step 끝의 기준선 찍기, 다른 step 끝의 "기준선 뒤 바뀐 시험" 경고 |
| `scripts/lib/status.mjs:23` | `roleFlag` 의 `test`·`review`·`impl` 갈래 |
| `scripts/lib/status.mjs:25` | 안내 자리표시 `<…|test|impl|review|…>` |
| `scripts/lib/status.mjs:32` | 구현 줄의 "(tests/·fixtures/ 변경 없음)" |
| `scripts/lib/status.mjs:35-36` | 시험 step 은 커밋하지 않는다는 안내 |
| `scripts/lib/status.mjs:129` | 리뷰 기록 안내를 `isReviewRole`(/리뷰/) 대신 마지막 리뷰(`final-review`)에만 |
| `scripts/lib/status.mjs:133` | 표 만들기 안내의 "(예전 방식 시험·구현·리뷰도 쓸 수 있다)" |
| `scripts/lib/worktree.mjs:8, 13, 19` | `MAKER_ROLES` 의 `impl`·`test`, 기록 목록의 기준선 |
| `scripts/lib/workers.mjs:123` | 사용법 글의 `test|impl|review` |
| `scripts/lib/core.mjs:6, 22` | `F.baseline` |
| `hooks/lib.mjs:3, 55, 63-72` | `BASELINE`, `baselineFiles` |
| `hooks/guard-tests.mjs:3-4, 6, 8, 14, 17-22, 36, 162` | 기준선 잠금(`inBaseline`), 안내의 "구현 작업자" |
| `hooks/stop-check.mjs:9, 30` | 지문에서 기준선 빼기 |
| `skills/rail-milestone/workers.md:10, 19, 20` | "구현 step 이면", 예전 방식 시험 줄, 리뷰 줄(마지막 리뷰 줄에 합침) |
| `tests/rail-v1-1.test.mjs` 기준선 묶음 | 시험 3개(기준선 찍기, 기준선 잠금, 기준선 뒤 바뀐 시험 경고) |
| `tests/rail-v2-9.test.mjs:126,138-141` | 시험 step 끝의 기준선 확인 줄(시험 자체는 남김) |
| `tests/rail-v2-2.test.mjs:31`, `tests/rail-trim.test.mjs:80` | 안 쓰는 도우미, 구현 줄 문구 확인 |
| 문서 | `README.md`(역할 목록, 기준선 두 곳), `HOW-IT-WORKS.md`(step-done 줄, 마지막 리뷰 줄, 파일표, 기록 파일표, 훅표, 설치 3절, 리뷰 결과, 10절 크기), `templates/docs/RAIL.md`(기준선 파일) |

## 남긴 것과 까닭

- `final-review`(마지막 리뷰)와 `.rail/review/<step>.json`, `reviewProblems`, 부품 `review-must`: 지금 쓰는 역할입니다.
- `codexRoles`·`workerModels`: 지금 역할(`final-review`, `check` 등)에 씁니다. 옛 이름이 남으면 그 이름만 읽히지 않습니다.
- 시험 잠금 훅: git 이 추적하는 시험 파일은 그대로 잠급니다. 빠진 것은 시험 step 이 찍던 기준선 쪽뿐인데, 지금 역할은 기준선을 만들지 않으므로 잠금이 약해지지 않습니다.
- 시험 자료의 맡는 쪽 칸 "구현"·"시험"과 `--role test`·`impl` (예: `rail-autonomy`, `rail-v2`, `rail-stale`): 레일이 따로 읽지 않는 아무 이름표로 쓰입니다. 역할 갈래를 시험하지 않으므로 그대로 두었습니다.
- `worker start` 는 옛 이름을 거절하지 않습니다. 거절하면 줄이 늘고, 모르는 역할은 이미 일반 작업자로 돕니다.
- 옛 레포에 커밋 안 된 `.rail/test-baseline.json` 이 남아 있으면 설치의 진행 중 검사가 새 파일로 셉니다. 기준선은 보통 커밋되고 그 역할은 session-viewer 만 썼으므로 따로 막지 않았습니다.

## 설치 알림

`codexRoles` 배열이나 `workerModels` 객체 안에 `"test"`·`"impl"`·`"review"` 가 있으면 한 줄을 냅니다. 예산 알림과 한 줄짜리 반복문으로 묶어 `install.mjs` 는 150줄 그대로입니다. 직접 설치해 본 출력:

```
[알림] 이 판에서 예산 규칙(autonomy.budget)은 빠졌습니다. 그 칸은 읽지 않으니 지워도 됩니다.
[알림] 이 판에서 옛 역할(test·impl·review)은 빠졌습니다. codexRoles·workerModels 의 그 이름은 읽지 않으니 지워도 됩니다.
```

`verify` 이름이 `"test"` 이거나 `checkCommand` 가 `npm test` 인 설정에는 알리지 않습니다(시험으로 확인).

## 크기 (`wc -l`)

| 묶음 | 전 | 후 |
|---|---|---|
| 실행 코드(`scripts/rail.mjs`·`scripts/lib/*.mjs`·`hooks/*.mjs`) | 3,474 | **3,386** (−88) |
| 스킬(`skills/*/*.md`) | 147 | **145** (−2) |
| 설치 도구 | 150 | 150 |

## 시험

`npm test` 맥에서 직접 실행: 330개 중 329개 통과, 1개 건너뜀(Windows 전용), 실패 0. 지운 시험 3개, 더한 시험 1개(설치 알림). Windows 에서는 돌려 보지 않았습니다. 바뀐 코드는 빼기만 했고 새 경로·셸 처리는 없습니다.
