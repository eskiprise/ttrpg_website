---
tags: [інструкція]
перевірено: 2026-12-19
---
# Додати API-маршрут

API Gateway тримає **явний список маршрутів**, тому недостатньо додати код.

1. **Код**: хендлер у `backend/src/handlers/resources/…` і рядок у таблиці `routes` у
   `backend/src/handlers/api.ts` (ключ виду `"GET /treasurer/players"`).
2. **Тести**: `backend/test/*` (є підроблені DynamoDB/Telegram).
3. **Terraform**: додати той самий ключ у `route_keys` у
   `aws_infra/lambda/ttrpg_club_api_dev/api_gateway.tf` **і** `…_prod/api_gateway.tf`.
4. **`terraform apply`** в обох папках. Робить власник репозиторію інфраструктури.
5. Лише потім пушити код. Інакше нова функція не працює, а dev зламаний, поки маршрут не застосують.
6. Закомітити зміни `aws_infra` у `master` (за проханням власника).

## Як перевірити, чи маршрут уже є
```bash
curl -s https://<api>/some/new/route
```
- `{"message":"Not Found"}` — відповів **API Gateway**, маршруту немає (потрібен apply).
- `{"error":"No route for …"}` — запит дійшов до Lambda, тож шлюз маршрут знає, а Lambda
  ще стара або такого маршруту в ній нема.
- `{"error":"Authentication required"}` — усе працює, потрібен токен.

## Джерело
`backend/src/handlers/api.ts`, `aws_infra/lambda/ttrpg_club_api_*/api_gateway.tf`.
