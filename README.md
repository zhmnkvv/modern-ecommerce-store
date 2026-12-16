# Зерно — демонстрационный интернет-магазин

Учебный интернет-магазин кофе, чая и оборудования для заваривания.
Стек: **React 19 + Vite + TypeScript + Cloudflare Vite Plugin**, деплой на **Cloudflare Workers** (статический SPA).

## Возможности

- Главная страница: hero-блок, категории, каталог, блок «О магазине».
- Каталог из 18 товаров в 4 категориях с реальными фотографиями (Unsplash).
- Поиск по названию и описанию (без учёта регистра и «ё»).
- Фильтр по категориям и сортировка (популярность, цена ↑/↓, рейтинг, название).
- На телефоне: поиск и кнопка «Фильтры» прилипают под шапкой, фильтры открываются нижним листом.
- Окно с подробной информацией о товаре, выбором количества и блоком «С этим берут».
- Быстрое добавление кнопкой `+` прямо на фото товара, затем изменение количества там же.
- Корзина: добавление, удаление, изменение количества, автоматический пересчёт суммы и доставки, пустое состояние, отмена очистки. Сохраняется в `localStorage`. На телефоне — нижняя мини-панель с итогом.
- Светлая и тёмная темы: по умолчанию берётся системная, выбор пользователя сохраняется.
- Mobile first: отдельные раскладки для телефона, планшета и компьютера.
- Fallback для фото, если изображение не загрузилось.

## Дизайн-система

Направление **«Ремесленная обжарочная» (Craft Editorial)**: тёплая «бумага», терракотовый акцент,
заголовки Literata с засечками и интерфейс на Golos Text, единая тёплая обработка фото,
полноценные светлая («бумага и эспрессо») и тёмная («обжаренное зерно») темы.
Все токены — CSS-переменные в начале `src/styles.css`.

UI/UX-аудит, три предложенных направления, сравнение, выбор и результат внедрения —
в переписке с Claude: [docs/design-discussion.md](docs/design-discussion.md).

## Команды

```bash
npm install        # установка зависимостей
npm run dev        # dev-сервер (Vite + workerd через Cloudflare Vite Plugin)
npm run typecheck  # проверка TypeScript
npm test           # unit-тесты (Vitest)
npm run build      # production-сборка в dist/
npm run preview    # сборка и локальный просмотр в среде Cloudflare
npm run deploy     # сборка и ручной деплой через wrangler (нужен вход в Cloudflare)
```

## Структура

```
src/
  components/   UI-компоненты (шапка, каталог, карточка, окно товара, корзина…)
  data/         товары и категории
  hooks/        тема, нативные <dialog>
  lib/          логика корзины и каталога, форматирование, URL фото (+ тесты)
  state/        контекст корзины
  styles.css    дизайн-система и стили (CSS-переменные для тем)
vite.config.ts  Vite + React + Cloudflare Vite Plugin
wrangler.jsonc  конфигурация Worker (статические ассеты, SPA-режим)
```

## Деплой: GitHub → Cloudflare (Workers Builds)

Сборку и деплой выполняет Cloudflare Workers Builds при каждом push в `main`.
Подключение делается один раз в Cloudflare Dashboard:

1. **Workers & Pages → Create → Import a repository**, выбрать репозиторий
   `zhmnkvv/modern-ecommerce-store` (при первом подключении — авторизовать GitHub-приложение Cloudflare).
2. Настройки сборки:
   - **Project name**: `modern-ecommerce-store` (должно совпадать с `name` в `wrangler.jsonc`);
   - **Production branch**: `main`;
   - **Build command**: `npm run build`;
   - **Deploy command**: `npx wrangler deploy` (значение по умолчанию);
   - **Root directory**: оставить пустым.
   Поле **Build command** нельзя оставлять пустым: без `vite build` нет папки `dist/`
   и сгенерированного плагином `dist/wrangler.json`, и `wrangler deploy` падает.
3. Нажать **Deploy**. После этого каждый push в `main` запускает сборку и деплой,
   а статус сборки виден в GitHub у коммита и в Dashboard (**Deployments**).

> Используется Cloudflare Vite Plugin **v1** (`wrangler.jsonc` + `wrangler deploy`): именно эту связку
> Workers Builds поддерживает командой деплоя по умолчанию. Плагин v2 требует `cloudflare.config.ts`
> и деплой через CLI `cf`, а сборки плагина v2 wrangler задеплоить не может.

## Фотографии

Фото товаров загружаются с CDN Unsplash (`images.unsplash.com`) по
[лицензии Unsplash](https://unsplash.com/license): бесплатное использование без обязательной атрибуции.
В коде хранится только ID фотографии (`src/data/products.ts`).
Если понадобится не зависеть от внешнего CDN, файлы можно скачать в `public/images/`
и поменять `unsplashUrl()` в `src/lib/images.ts`. Лицензия Unsplash это разрешает.
