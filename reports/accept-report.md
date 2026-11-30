# 알고 감수하고 닫기 · review-must 셈 · 스킬 두 구절 보고

- 브랜치 `bjw202/finback`, 기준 main f18a382. 커밋만, 푸시·합치기 안 함. hbo-tube 는 읽기만.
- 근거: coach 보고 `review-m9m10-fable-2026-11-30.md` (d)(e)(a)(b), `review-m9m10-astra-2026-11-30.md`, hbo-tube `.rail/log.jsonl` 1174~1180줄.

## 쉬운 말 요약

주인이 장면을 "안 됨"이라 한 뒤 "고치지 않고 그대로 두기"로 정하면, 이제 레일이 코드를 되돌리지 않고 같은 리허설로 장면 판정을 한 번 더 받습니다. 첫 "안 됨"은 기록에 그대로 남고, 다시 묻는 질문 끝에 "고치지 않기로 한 것"이 보입니다. 결정 답 없이 판정을 다시 적거나 다시 물으려 하면 여전히 막습니다. 빼기 후보 계산은 리뷰 기록에 고칠 것(must)이 있던 마일스톤에서 `review-must` 를 후보로 올리지 않고, 같은 실패 반복을 끊는 `stop:same_failure` 는 보험으로 옮겼습니다. 실행 코드는 9줄 늘었고(3,386 → 3,395), 스킬은 줄 수 그대로(145)입니다.

## 1. 알고 감수하고 닫기

- `scripts/lib/scene.mjs:33` `accepted(st)`: 지금 판정이 fail 이고, 마지막 `scene_check` 뒤에 `human_answer`(kind `decide`)가 있고, 그 사이 `step_start` 가 없으면 그 답을 돌려준다.
- `scene.mjs:102` 다시 적기 예외(판정은 질문 하나에 한 줄은 그대로). `scene.mjs:110` 새 판정에 `accepted: { fail: <첫 안 됨의 본 것>, decide: <결정 답> }`. 첫 안 됨은 사건 기록(`scene_check` fail)에 남는다.
- `scene.mjs:30` 다시 묻는 장면 질문 끝(미룬 리뷰 must `deferredText` 와 같은 자리)에 "고치지 않기로 한 것: <결정 질문 첫 문장> → 답 "<답>"".
- `scripts/lib/ask.mjs:18` 판정이 적힌 뒤 결정 답 없는 `ask --scene` 거절. 그래서 `answerScene` 이 질문을 먼저 지운 뒤 거절하는 길(답만 남고 판정이 안 적힘)이 막힌다.
- `scripts/lib/status.mjs:179` 안 됨 뒤 다음 할 일: 결정 전이면 "고칠 안과 그대로 두기를 `ask "D-xx: …" --kind decide` 로", 결정 답 뒤면 "고치지 않기로 했으면 `ask --scene`, 고치기로 했으면 `reopen`"(고치는 길은 지금처럼 기기 증거 관문). `status.mjs:170` 다시 연 장면 질문도 "답 기다리기".
- 시험 `tests/rail-accept.test.mjs`: "안 됨 → 결정 질문 "그대로 두기" 답 → …", "결정 답 없이(또는 결정이 아닌 질문의 답만으로) … 거절", "결정 답 뒤에 step-start 가 있었으면 … 받지 않는다".

## 2. review-must 셈

- `scripts/lib/parts.mjs:13` 기능 확인의 must 셈을 폴더를 받는 `mustIn(dir)` 으로 바꿔, `parts.mjs:21` `review-must` 에 `found: mustIn(.rail/review)`. must 가 있던 마일스톤은 막음 0 이어도 후보가 아니다(`usage` 칸 "찾음n").
- `parts.mjs:31` `INSURANCE_DEFAULT` 에 `stop:same_failure`, `templates/.rail/config.json:9` 도. 옛 config 의 `insurance` 에 없으면 `scripts/install.mjs:146` 이 한 줄 알림(설치 도구 +1줄).
- 시험: `rail-accept.test.mjs` "막은 일이 없어도 그 마일스톤 리뷰 기록에 must 가 …", "리뷰 기록이 없거나 must 가 모두 0 이면 …"; `rail-trim.test.mjs:110`(same_failure 는 기본 보험, 보험에서 빼면 후보 가능); `install.test.mjs:177`.
- 같은 꼴(찾음 셈 없이 막음만 세는 부품)로 남은 것: `stop:human`, `stop:busy`(자율 멈춤 규칙, 막을 때만 기록). `gate:close`·`guard-tests`·`stop-check` 는 보험이라 후보 계산에 들지 않고, `gate:order` 는 fixed. 고칠지는 coach 판단.

## 3. 스킬 두 구절 (새 줄 없음)

- (가) `skills/rail/SKILL.md:18`(모든 갈래에 걸리는 줄): 고칠 안·후보·추천을 보이기 전에(버그도) 앞 결정·깨진 가정·한도와 대 보고, 기획서 "누가 무엇을" 줄의 사람이 다음번에도 혼자 같은 결과를 얻는지, 따로 해 줘야 할 일이 있으면 추천에 적기. `:22` 의 '지금'을 고른 뒤의 같은 말은 뺌.
- (나) `skills/rail-milestone/workers.md:8`: 방법은 자세히 적지 않고(적힌 길이 기본값이 됨) 깨지면 안 되는 사용자 행동을 잴 수 있는 완료 기준으로. `skills/rail-milestone/SKILL.md:16` 표의 완료 기준에도 같은 예(안내를 여닫은 뒤 이미 있던 앞으로 칸이 그대로).

## 리허설 (`~/orca/rehearsal/tiny-accept`, 레일 d24d81a)

기획서·step 표(기능 ✅, 마지막 리뷰 ✅)와 must 2건이 `fixed` 인 리뷰 기록을 만들고 상태를 milestone 단계로 둔 뒤, 그다음은 모두 실제 명령으로 했습니다(`advance check` → 리허설 2/2 → `ask --scene` → `answer`).

- (a) 통과. "안 됨. 본 것: hi 뒤에 이름이 안 붙는다" → `ask 'D-01: … ① 이름 칸 더하기 ② 그대로 두기' --kind decide` → `answer "2"` → `ask --scene` 의 질문 끝에 `고치지 않기로 한 것: D-01: hi 뒤에 이름이 안 붙는 것을 어떻게 할까요 → 답 "2"` → "됨. 본 것: …" → `[장면 확인] M1 pass` → `advance close` 통과. 사건 기록에 `scene_check` fail·pass 두 줄, pass 와 `milestone_closed` 에 `accepted: {"fail":"hi 뒤에 이름이 안 붙는다","decide":"2"}`.
- (b) 통과. 결정 전 `scene M1 --result pass` 는 "판정이 이미 적혀 있습니다 (fail) …" 로 코드 1, `ask --scene` 도 코드 1.
- (c) 통과. 닫힌 마일스톤이 셋이어야 후보를 뽑으므로 사건 기록 앞에 빈 닫힘 둘(M0·M00)을 잠시 덧대어 `usage`: `review-must ?/0 찾음1`, 빼기 후보 `feature-check, verify`(review-must 없음). 대조로 리뷰 기록을 잠시 치우면 `review-must` 가 후보에 뜸. `stop:same_failure` 는 `[보험]`. 덧댄 줄과 치운 파일은 되돌림.

## 크기 (`wc -l`)

| 묶음 | 앞 | 뒤 |
|---|---|---|
| 실행 코드(입구·모듈·훅) | 3,386 | 3,395 (+9: scene +7, ask +1, status +1, 그 밖 0. parts 는 셈을 같이 써서 0) |
| 설치 도구 | 150 | 151 |
| 스킬 | 145 | 145 |
| 시험 | 330개 | 336개 (맥에서 335 통과, 1 건너뜀, 실패 0 — 직접 실행) |

목표 +15 안이라 뺄 곳은 찾지 않았습니다. Windows 에서는 돌려 보지 못했습니다. 새 코드에 OS 별 경로·명령은 없습니다(경로는 `path.join`, 시험은 기존 도우미).

## 고정 물음

- (가) 마일스톤 열 번 뒤: 장치가 있으면 고치지 않기로 한 안 됨마다 기획서에 결정 줄 하나(D-xx, 접으면 `docs/decisions/`)와 사건 기록의 `scene_check` 두 줄(fail, `accepted` 붙은 pass)이 남고, 코드·리허설은 다시 돌지 않습니다. 없으면 리더가 막혀 `reopen` 으로 빈 고침을 돌리거나(검증·리허설 다시 약 25분) 판정 없이 우회해, 기록에 "고치지 않기로 함"이 어디에도 안 남습니다. 리뷰 must 셈은 기록·기획서 모양을 바꾸지 않고 `[덜어내기]` 줄만 바르게 합니다.
- (나) 새 기록을 읽는 쪽: `accepted` 는 사람이 닫기 뒤 `milestone_closed` 를 볼 때와 coach 회고(감수한 안 됨이 쌓이는지)가 읽습니다. 레일 코드는 다시 묻기 판정에 사건 기록만 씁니다. "찾음n" 은 닫을 때 `[덜어내기]` 줄과 `usage` 로 주인·리더가 읽습니다.
