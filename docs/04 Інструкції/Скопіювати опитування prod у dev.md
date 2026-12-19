---
tags: [інструкція]
перевірено: 2026-12-19
---
# Скопіювати опитування prod → dev

Щоб на dev були справжні ігри, голоси й статистика.

**GitHub → Actions → «Copy polls prod → dev» → Run workflow.**

| Поле | Значення |
|---|---|
| `mode: merge` | додає й оновлює рядки prod на dev, **власні тестові опитування dev лишаються** |
| `mode: replace` | dev стає точною копією prod (зайве на dev видаляється) |
| `dry_run` | ⚠️ **за замовчуванням вимкнено, тобто звичайний запуск ЗАПИСУЄ в dev.** Щоб лише подивитись, що зміниться, увімкніть галочку |

- Копіюються лише `telegram_rating_polls` і `telegram_rating_votes`. Фідбек не копіюється, бо
  кожен новий його рядок викликав би DM від dev-бота.
- На prod лише читається. Скрипт сам відмовляється писати будь-куди, крім dev.
- Потрібні права в IAM-ролі деплою (`aws_infra/iam/github_actions_ttrpg_club`): якщо запуск
  падає з `AccessDeniedException … DescribeTable`, значить цей модуль Terraform не
  застосований (`terraform apply` у цій папці).
- Лише локально, з AWS-доступом: `node scripts/copy-polls-prod-to-dev.mjs --mode merge [--apply]`
  (без `--apply` лише показує).

## Джерело
`.github/workflows/copy-polls-prod-to-dev.yml`, `scripts/copy-polls-prod-to-dev.mjs`.
