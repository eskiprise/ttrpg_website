---
tags: [система, сайт]
перевірено: 2026-12-19
---
# Сайт: сторінки і API

## Сторінки (frontend/src/App.tsx)

| Адреса | Хто бачить | Що це |
|---|---|---|
| `/`, `/about` | усі | Головна, про клуб |
| `/game-masters`, `/game-masters/:userId` | усі | Майстри й сторінка майстра |
| `/game-systems`, `/game-systems/:systemId` | усі | Ігрові системи |
| `/game-log`, `/game-log/:pollId` | усі (імена тільки учасникам) | Історія ігор, голоси, коментарі |
| `/statistics` | усі | Статистика клубу |
| `/signup`, `/login` | усі | Заявка «Хочу зіграти», вхід через Telegram |
| `/profile` | увійшов | Власний профіль |
| `/admin` | адмін | Заявки, учасники й ролі, системи, ігри, медіа, перемикач анонімізації |
| `/treasurer` | скарбник, адмін | [[Скарбник]] |
| `/telegram/*` | усі в Telegram | Mini App (окремий код, завантажується окремим шматком) |

Сторінки публічної частини **пререндеряться** під час збирання (для пошуку), а фронтенд
уночі перезбирається (03:17 UTC), щоб знімки даних не старіли.

## Mini App (`/telegram/*`)
Відкривається тільки з бота (`/stats`, кнопка під опитуванням). Екрани: моя статистика і
рівень, досягнення, ігри (які грав / які проводив / усі), деталі гри, таблиця лідерів,
створення опитування, форма фідбеку, мій отриманий фідбек.

## API
Одна Lambda, маршрутизація за `routeKey` у `backend/src/handlers/api.ts`. API Gateway теж
має **явний список маршрутів** у Terraform, тому новий маршрут потребує `terraform apply`
([[Додати API-маршрут]]).

| Група | Маршрути | Доступ |
|---|---|---|
| Публічні | `GET /health`, `GET /game-systems(/:id)`, `GET /media`, `GET /game-masters(/:id)`, `GET /game-log(/:id)`, `GET /statistics` | усі (деякі відповіді різні для гостя й учасника) |
| Вхід, заявка | `POST /auth/telegram`, `POST /signup` | усі |
| Учасник | `GET /members`, `GET /me`, `PATCH /me/profile`, `POST /me/avatar-upload-url`, `POST /game-log/:id/comments` | сесія |
| Скарбник | `GET /treasurer/players?month=YYYY-MM` (список і внесок) | скарбник або адмін |
| Скарбник | `PATCH /treasurer/settings` (зберегти внесок) | скарбник або адмін |
| Скарбник | `POST /treasurer/report/send-to-me` (надіслати собі список у Telegram) | скарбник або адмін |
| Адмін | `/admin/*`: системи, медіа, редагування й видалення ігор, коментарі, заявки, перемикач, користувачі й ролі | адмін |
| Mini App | `POST /telegram/stats`, `polls`, `feedback`, `feedback/eligibility`, `feedback/mine`, `games/played`, `games/conducted`, `games/all`, `games/:pollId/voters`, `leaderboard`, `achievements` | initData + членство в чаті ([[Доступи і ролі]]) |
| Лише dev | `POST /auth/dev-login` | коли заданий `DEV_LOGIN_SECRET`; на prod маршруту немає взагалі |

Публічні GET-відповіді мають `Cache-Control: public, max-age=60` і `Vary: Origin, Authorization`.

## Джерело
`frontend/src/App.tsx`, `backend/src/handlers/api.ts`, `frontend/src/pages/telegram/TelegramRoutes.tsx`,
`.github/workflows/deploy-frontend.yml`.
