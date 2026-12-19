---
tags: [розгортання, ci]
перевірено: 2026-12-19
---
# Середовища, гілки і CI

## Гілки → середовища

| Гілка | Середовище | Що відбувається при пуші |
|---|---|---|
| `develop` | dev (`dev.dnaclub.com.ua`) | Деплой одразу, **паралельно** з CI. Зламати dev можна |
| `main` | prod (`dnaclub.com.ua`) | Деплой стартує **лише після зеленого CI** |

Кожен деплой бере змінні з GitHub Environment (`development` / `production`):
`LAMBDA_FUNCTION_NAME`, `FRONTEND_BUCKET`, `CLOUDFRONT_DISTRIBUTION_ID`, `VITE_API_BASE_URL`,
`VITE_TELEGRAM_BOT_USERNAME`, `VITE_AVATAR_CDN_BASE_URL`. Секрет `AWS_DEPLOY_ROLE_ARN` спільний
(одна роль OIDC на обидва стеки, `aws_infra/iam/github_actions_ttrpg_club`).

## Воркфлоу (`ttrpg_website2/.github/workflows`)

| Файл | Коли запускається | Що робить |
|---|---|---|
| `ci.yml` | push у `develop`, кожен pull request, і як виклик із деплоїв | typecheck, lint, тести, обидві збірки |
| `deploy-backend.yml` | push у `develop`/`main`, якщо змінено `backend/**` чи `shared/**` | збірка, zip, `update-function-code` |
| `deploy-frontend.yml` | те саме для `frontend/**`/`shared/**`; **і щоночі о 03:17 UTC** (з `main`) | збірка з пререндером, `s3 sync`, інвалідація CloudFront |
| `copy-polls-prod-to-dev.yml` | вручну | [[Скопіювати опитування prod у dev]] |

**Ворота для проду.** На `main` обидва деплої спершу викликають `ci.yml` (job `checks`) і деплоять,
лише якщо він пройшов. На `develop` `checks` пропускається. Перевірено на тимчасовій гілці:
зламаний тест зупиняє деплой, зелений пропускає. На `main` `ci.yml` не має власного запуску на
push, бо деплої самі його викликають (інакше перевірки йшли б двічі).

## Тести
Vitest, один запуск на весь монорепозиторій (`npm test`): `shared`, `backend`, `frontend`.
Часовий пояс у тестах зафіксований (фронтенд `America/Los_Angeles`, бекенд `UTC`), щоб помилки з
датами не ховались на машині в Києві. Бекенд-тести використовують підроблені DynamoDB і
Telegram (`backend/test/fake*.ts`).
⚠️ У `ttrpg_poll_bot` тестів немає, а `aws_infra` не має CI.

## Інші репозиторії
- `ttrpg_poll_bot`: push у `develop`/`main` оновлює 3 Lambda відповідного середовища.
- **Розклад.** У кожному середовищі є одне правило EventBridge
  (`aws_infra/lambda/ttrpg_club_api_*/treasurer_report_schedule.tf`): 1-го числа о 08:00 UTC
  воно викликає API-Lambda з `{"task": "monthlyTreasurerReport"}` ([[Скарбник]]). 08:00 UTC
  це 10:00 за Києвом узимку і 11:00 влітку. Правило створює лише `terraform apply`.
- `aws_infra`: **без CI**. Зміни застосовує людина вручну (`terraform apply` у потрібній папці).
  Коміт у `master` робиться лише за прямою вказівкою власника.

## Релізи й теги
- Реліз = pull request `develop` → `main`, мердж **«Create a merge commit»**.
- Теги анотовані: застосунок `vX.Y.Z` на `main`, інфраструктура `vX.Y.Z_ttrpg_website` на
  `master`. Останні: `v1.1.0` і `v1.1.0_ttrpg_website` (2026-12-19).
- Покрокова інструкція: [[Зробити реліз]].

## Джерело
`ttrpg_website2/.github/workflows/*`, `ttrpg_poll_bot/.github/workflows/deploy.yml`,
`ttrpg_website2/README.md` (розділ Deployment).
