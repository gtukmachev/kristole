# Домены и переезд на kristole.com

## Что уже есть

- **30.11.2026 куплены kristole.com и kristole.app** в Cloudflare Registrar на личный аккаунт Григория (ни на что рабочее не завязаны). Проверка, что название свободно, лежит в [naming-report.md](naming-report.md).
- Игра пока живёт на https://gtukmachev.github.io/kristole/ (GitHub Pages, деплой через Actions по тегу релиза).
- **Переезд отложен.** Домены наши, торопиться некуда.

Не забыть: включить автопродление обоих доменов и 2FA на аккаунте Cloudflare. Если доход потом будет оформлен на жену (см. [01-legal-and-money.md](01-legal-and-money.md)), владельца доменов можно сменить бесплатно.

## План переезда (когда решим)

Цель: игра открывается по адресу **https://kristole.com**, а kristole.app и старый адрес github.io ведут туда же.

### 1. DNS kristole.com (Cloudflare → kristole.com → DNS → Records)

Удалить записи-«парковки», если они есть. Добавить эти, у всех **Proxy status: DNS only** (серое облако), иначе GitHub не выпустит HTTPS-сертификат:

| Type | Name | Content |
|---|---|---|
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| AAAA | `@` | `2606:50c0:8000::153` |
| AAAA | `@` | `2606:50c0:8001::153` |
| AAAA | `@` | `2606:50c0:8002::153` |
| AAAA | `@` | `2606:50c0:8003::153` |
| CNAME | `www` | `gtukmachev.github.io` |

(Перед переездом сверить адреса с документацией GitHub Pages: «Managing a custom domain».)

### 2. Подтвердить домен в GitHub

Защищает от того, чтобы кто-то другой привязал kristole.com к своим Pages. Идти в настройки **аккаунта** github.com → Settings → Pages → Add a domain → `kristole.com`. GitHub выдаст TXT-запись `_github-pages-challenge-gtukmachev`, её добавить в Cloudflare и нажать Verify. Это можно сделать заранее, независимо от переезда.

### 3. kristole.app → редирект на kristole.com (Cloudflare)

1. kristole.app → DNS: `A @ 192.0.2.1` и `A www 192.0.2.1`, **Proxied** (оранжевое облако). Адрес фиктивный, запросы перехватит Cloudflare.
2. Rules → Redirect Rules → Create rule:
   - When: All incoming requests;
   - Then: Dynamic, `concat("https://kristole.com", http.request.uri.path)`;
   - 301, «Preserve query string» включено.

### 4. Код (делает Claude)

- `vite.config.ts`: `base` в production сменить с `/kristole/` на `/`. От него зависят ассеты и разбор глубоких ссылок (`src/scenes/BootScene.ts`, `import.meta.env.BASE_URL`). `404.html` (копия `index.html`, шаг `build` в `package.json`) продолжит работать для ссылок вида `/2/3`.
- `public/manifest.webmanifest` трогать не нужно: там относительные `./`.
- README: адрес игры и пример глубокой ссылки поменять на `https://kristole.com/...`.

### 5. Включение — всё одновременно

Новая сборка с `base: '/'` и привязка домена должны выйти вместе. Иначе либо kristole.com откроется без ассетов, либо сломается старый адрес.

1. Проверить, что DNS из шага 1 уже работает: `dig kristole.com +short` показывает адреса GitHub.
2. Выпустить релиз с изменениями из шага 4 (по правилам проекта деплой идёт только через релиз).
3. Сразу привязать домен к Pages репозитория: `gh api -X PUT repos/gtukmachev/kristole/pages -f cname=kristole.com`. Когда GitHub выпустит сертификат (от нескольких минут до часа), включить HTTPS: `-F https_enforced=true`.
4. Проверить: https://kristole.com, глубокая ссылка https://kristole.com/2/3, https://www.kristole.com, https://kristole.app, старый https://gtukmachev.github.io/kristole/ (должен перенаправлять), установка PWA на телефоне.

Установленная раньше PWA со старого адреса — это отдельное «приложение» с другим origin. Сохранения игроков (IndexedDB) на новый адрес **не переедут**. Пока игроков мало, это не страшно, но лучше переехать до того, как игру начнут широко раздавать.

## Потом

- Имя пакета для сторов: `com.kristole.game` (см. naming-report).
- Почта на домене (например, hello@kristole.com) через Cloudflare Email Routing, бесплатно с пересылкой на gmail. Пригодится для аккаунтов в сторах и на площадках.
