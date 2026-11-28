# Lovecember Advelendar

Общий адвент-календарь для двоих на декабрь 2026. Первое нажатие на пустую дату открывает поле для подарка. Кнопка «Запечатать» сохраняет одну строку, а следующее нажатие на эту дату открывает подарок. Открытые подарки можно перечитать. Все даты доступны сразу.

GitHub Pages отдаёт страницу, а Supabase хранит подарки и их состояние. Оба телефона используют одну ссылку и один ключ. Страница обновляет данные при возвращении во вкладку и каждые 15 секунд, пока она открыта. В памяти вкладки сохраняется только ключ входа до её закрытия или выхода из календаря.

## Подключить базу

1. Создайте проект в Supabase с включённым Data API. Выполните [supabase/setup.sql](supabase/setup.sql) в SQL Editor. Скрипт создаёт приватные таблицы и функцию календаря. Повторный запуск сохраняет подарки. [Настройка Data API](https://supabase.com/docs/guides/api).
2. На своём Mac откройте Терминал и сгенерируйте ключ и его SHA-256. Подойдёт установленный `openssl`.

   ```sh
   LOVECEMBER_KEY=$(openssl rand -hex 32)
   printf 'Ключ для вас и Марго: %s\n' "$LOVECEMBER_KEY"
   printf '%s' "$LOVECEMBER_KEY" | openssl dgst -sha256
   unset LOVECEMBER_KEY
   ```

3. Сохраните первую строку с ключом в менеджере паролей и передайте ключ Марго. Из второй строки возьмите только 64 шестнадцатеричных символа хеша после `=`. Вставьте хеш вместо `ВСТАВЬТЕ_ХЕШ` и выполните запрос в SQL Editor. Этот же запрос меняет ключ и сохраняет подарки.

   ```sql
   INSERT INTO lovecember_private.access (singleton, key_hash)
   VALUES (true, decode('ВСТАВЬТЕ_ХЕШ', 'hex'))
   ON CONFLICT (singleton) DO UPDATE SET key_hash = EXCLUDED.key_hash;
   ```

4. В настройках Supabase скопируйте URL проекта вида `https://<project-ref>.supabase.co` и **Publishable key** с префиксом `sb_publishable_`. Эти два значения используются на странице. Общий ключ календаря и серверные `sb_secret_` / `service_role` храните вне репозитория. [API-ключи Supabase](https://supabase.com/docs/guides/getting-started/api-keys).

## Опубликовать в GitHub Pages

1. Загрузите проект в GitHub-репозиторий в ветку `main`, сохранив папку `.github`. На GitHub Free для Pages нужен публичный репозиторий. Тексты подарков хранятся в Supabase и доступны через общий ключ календаря. [Доступность GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages).
2. В репозитории откройте **Settings → Secrets and variables → Actions → Variables** и создайте две переменные репозитория.

   | Имя | Значение |
   | --- | --- |
   | `SUPABASE_URL` | URL проекта из Supabase |
   | `SUPABASE_PUBLISHABLE_KEY` | Публичный ключ из Supabase |

3. В **Settings → Pages → Build and deployment → Source** выберите **GitHub Actions**. Затем откройте **Actions → Publish Lovecember → Run workflow** и выберите `main`. В следующих обновлениях страницы workflow запускается при пуше в `main`. [Публикация через GitHub Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
4. Возьмите ссылку в **Settings → Pages**, откройте её на обоих телефонах и введите общий ключ. Для проверки запечатайте подарок на одном телефоне и откройте его на другом. Если вы уже на странице, переключитесь на неё снова или дождитесь фонового обновления.

## Запустить и проверить локально

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory site
```

Откройте `http://127.0.0.1:8080`. Для проверки с реальной базой укажите её URL и публичный ключ в [site/config.mjs](site/config.mjs). В GitHub Actions файл заполняется автоматически из переменных репозитория.

Проверка клиента на Node.js 20 или новее.

```sh
node --test tests/api.test.mjs
```

Для проверки сервера выполните [tests/calendar.sql](tests/calendar.sql) в SQL Editor тестового проекта Supabase после `setup.sql`. Тест проверяет доступ, запечатывание, повторное открытие и видимость подарка в новом сеансе. Тестовая транзакция откатывается.
