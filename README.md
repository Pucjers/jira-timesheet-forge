# Time Report for Jira (внутрішня безкоштовна апка)

Безкоштовний внутрішній **звітний** застосунок для **Jira Cloud** на **Atlassian Forge**.
Користувачі логують години прямо в задачах Jira (нативні ворклоги), а ця апка **збирає
це у зведені таблиці (півоти) з фільтрами** — для PM-звітності. Апка **тільки читає**
дані Jira, нічого не пише.

## Що вміє

- 📊 **2D зведена таблиця (півот)**: рядки × колонки з будь-яких вимірів —
  користувач, проєкт, задача, тип задачі, parent/епік, мітка, компонент, день/тиждень/місяць.
  Типово: **користувач × проєкт** (скільки кожен затрекав на кожному проєкті).
- 🔎 **Фільтри**: проєкти (мульти), користувачі (мульти / All users), конкретні задачі
  (issue keys), текст у коментарі, діапазон дат. Зверху — чіпи застосованих фільтрів.
- 🧮 Підсумки по рядках, колонках і загальний; кількість задач.
- ⬇️ **Експорт** півота в CSV (відкривається в Excel).
- 🌐 Глобальна сторінка (Apps → Time Report) **і** 🗂️ сторінка в кожному проєкті
  (там усе автоматично обмежене цим проєктом).

## Структура

```
manifest.yml              # модулі globalPage + projectPage, read-only scopes, resolver
src/                      # бекенд (Forge resolver, TypeScript)
  index.ts                # точка входу (handler)
  resolvers/
    index.ts              # резолвери: getMyself, getProjects, getUsers, getReport
    jira.ts               # обгортки над Jira REST v3 (read-only, requestJira asUser)
    collect.ts            # збір ворклогів за фільтрами (JQL + добір)
    reports.ts            # побудова 2D півота (rows × cols)
static/timetracker/       # фронтенд (Custom UI: Vite + React + TS)
  src/views/              # FilterSidebar, MultiSelect, PivotTable
```

## Передумови (вже встановлено на цій машині)

- Node.js LTS, npm
- Forge CLI (`npm i -g @forge/cli`)
- Docker Desktop — **лише** для `forge tunnel` (живий локальний дев). Для `forge deploy` не потрібен.

## Перший запуск (ваші кроки — потрібен ваш Atlassian акаунт)

1. **Логін** (відкриє інструкцію зі створення API token):
   ```powershell
   forge login
   ```
2. **Зареєструвати апку** — згенерує справжній `app.id` і впише його в `manifest.yml`:
   ```powershell
   forge register
   ```
3. **Зібрати UI і задеплоїти**:
   ```powershell
   npm run deploy        # = build:ui + forge deploy
   ```
4. **Встановити на сайт**. Спершу рекомендується безкоштовний dev-сайт
   (створити: https://go.atlassian.com/cloud-dev), а вже потім корпоративний:
   ```powershell
   forge install                      # обрати Jira і вказати <your>.atlassian.net
   ```
5. Відкрити в Jira: **Apps → Time Tracker** (глобально) або вкладку **Time Tracker**
   усередині будь-якого проєкту.

## Живий дев-цикл

```powershell
forge tunnel        # потрібен Docker; зміни видно одразу без deploy
```
Без Docker просто повторюйте `npm run deploy` після змін.

## Оновлення після змін у коді

```powershell
npm run deploy
forge install --upgrade
```

## Дозволи (scopes)

`read:jira-work`, `read:jira-user`, `read:me` — **тільки читання**. Жодних write-прав і
storage. Усі виклики Jira йдуть **від імені користувача** (`asUser`), тож рідні права Jira
зберігаються (PM бачить лише те, що йому дозволено в Jira). При першому відкритті Jira
попросить надати згоду.

## Примітки

- Апка приватна (не публікується в Marketplace) — для внутрішнього вжитку без ліцензійних обмежень.
- У Jira немає прямого ендпоінта «ворклоги за період», тому дані збираються через
  JQL (`worklogDate`/`worklogAuthor`/`project`/`issueKey`) + добір ворклогів по знайдених задачах.
- Групування по **мітці/компоненту** рахує години задачі під кожною її міткою — сума по
  колонках може перевищувати загальну (у UI про це є підказка). «Total» завжди точний.
