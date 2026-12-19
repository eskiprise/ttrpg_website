---
tags: [система, дані]
перевірено: 2026-12-19
---
# Таблиці DynamoDB

12 таблиць на кожне середовище, імена `ttrpg_club_<dev|prod>_<назва>`. Описані в Terraform:
`aws_infra/dynamodb/ttrpg_club/{dev,prod}/main.tf` (один стан Terraform на середовище).
Окремої таблиці «ігри» **немає**: гра це рядок опитування з Telegram, ключ `pollId`.

| Таблиця | Ключ | Хто пише | Хто читає |
|---|---|---|---|
| `users` | `userId` (Telegram id рядком) | API: вхід створює рядок, профіль, ролі | API |
| `signup_requests` | `requestId` (+ `status-index`) | API: форма «Хочу зіграти», підтвердження адміном | API; **stream** → бот `notifySignup` (DM адміну) |
| `game_systems` | `systemId` | API (адмін) | API (публічно) |
| `club_media` | `mediaId` | API (адмін) | API (публічно) |
| `game_comments` | `pollId` + `commentId` | API (учасники), видалення адміном | API |
| `settings` | `pk`: три окремі рядки (див. нижче) | API | API |
| `telegram_rating_polls` | `pollId` (+ `creatorUserId-index`) | **бот** (`/rate`), API (Mini App створює опитування; адмін редагує/видаляє гру) | API, бот |
| `telegram_rating_votes` | `pollId` + `telegramUserId` (+ `telegramUserId-index`) | **бот** (відповідь на опитування); API лише видаляє при видаленні гри | API, бот |
| `telegram_feedback` | `pollId` + `feedbackId` | API (форма фідбеку в Mini App) | API (майстер бачить свій); **stream** → бот `notifyFeedback` |
| `telegram_xp_ledger` | `telegramUserId` + `sourceId` | **бот** | лише бот |
| `telegram_player_level` | `telegramUserId` | **бот** | API |
| `telegram_achievements` | `telegramUserId` + `achievementId` | **бот** | API |

## Що важливо знати
- ✅ У `settings` три окремі рядки, а не один: `SETTINGS` (перемикач анонімізації для гостей),
  `TREASURER` (щомісячний внесок, `monthlyFee`) і `TREASURER_REPORT` (за який місяць уже
  надіслали повідомлення скарбникам, `sentFor`). Рядки окремі навмисно: Lambda не має права
  `UpdateItem`, а `PutItem` замінює рядок цілком, тож спільний рядок стирав би чужі поля.
- ✅ **Голос = наявність рядка** у `telegram_rating_votes`. Знятий голос видаляє рядок. Тому
  «хто грав» завжди відповідає поточним голосам. Натомість XP і лічильники в
  `telegram_player_level` голос, який зняли, не скасовують ([[Гейміфікація - нюанси]]).
- ✅ **«Хто був майстром»** це `creatorUserId` у рядку опитування. Адмін може його змінити
  (`PATCH /admin/game-log/{pollId}`), і сайт покаже нового майстра, але вже нараховане XP
  це не змінює.
- ✅ Імена гравців і майстрів **копіюються в рядки опитувань і голосів** (`firstName`,
  `creatorFirstName` тощо). Сторінки гри не потребують таблиці `users`. Люди без акаунта на
  сайті теж видні в історії.
- ✅ **Видалення гри** адміном стирає опитування, голоси, фідбек і коментарі, але **не
  чіпає** `xp_ledger`, `player_level` і `achievements`.
- ✅ Lambda API має право лише `GetItem`, `PutItem`, `DeleteItem`, `Query`, `Scan`. Немає
  `BatchGetItem`, `BatchWriteItem`, `UpdateItem`. Тому код часто робить багато окремих викликів.
- ✅ На прод-таблицях увімкнено point-in-time recovery.
- ✅ Нові рядки в `signup_requests` і `telegram_feedback` запускають Lambda бота через
  DynamoDB Streams. **Ніколи не вставляйте тестові рядки у ці таблиці на prod**: кожен
  викличе повідомлення в Telegram (саме тому копіювання prod→dev не чіпає фідбек).

## Джерело
`aws_infra/dynamodb/ttrpg_club/prod/main.tf`, `backend/src/lib/dynamo.ts`,
`backend/src/handlers/resources/gameLog.ts` (видалення гри), `ttrpg_poll_bot/lambda_handler.py`.
