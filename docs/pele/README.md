# Диаграмма архитектуры

Карта показывает фактические основные части Payment Calendar и их связи на момент создания. Это обзор архитектуры, а не исчерпывающая схема БД, проверка работы или описание будущих функций. Действие «оплатить» в реестре демонстрационное: деньги в банк не отправляются.

## Диаграмма на GitHub

```mermaid
flowchart LR
  user([Пользователь]):::actor

  subgraph client["БРАУЗЕР · React + TypeScript / Vite"]
    direction TB
    ui["Экраны и состояние: календарь, заявки, реестры, справочники"]:::frontend
    apiClient["API facade и HTTP adapter · Bearer-токен в localStorage"]:::frontend
    ui --> apiClient
  end

  subgraph local["ЛОКАЛЬНАЯ КОНФИГУРАЦИЯ · Docker Compose"]
    nginx["Nginx · статика и прокси /api"]:::infra

    subgraph server["СЕРВЕР · Laravel API"]
      direction TB
      auth["Sanctum и роли · company_id в контроллерах"]:::security
      routes["API-маршруты и контроллеры"]:::backend
      payments["Платежи, поступления и справочники"]:::backend
      approval["PaymentWorkflow · отправка, решение, перенос"]:::backend
      calendar["BalanceForecast · остатки и кассовые разрывы"]:::backend
      registry["RegistryWorkflow · формирование и demo mark-paid"]:::backend
      history["PaymentHistory · события заявки и снимки"]:::backend
      auth --> routes
      routes --> payments
      routes --> approval
      routes --> calendar
      routes --> registry
      routes --> history
      approval --> history
      registry --> history
      registry --> calendar
    end

    subgraph storage["ХРАНЕНИЕ · PostgreSQL 16"]
      direction TB
      org["Компании, пользователи и токены"]:::data
      directory["Счета и справочники"]:::data
      transactions["Платежи и поступления"]:::data
      decisions["Решения согласования"]:::data
      registers["Реестры и состав платежей"]:::data
      audit["payment_history · до / после, исполнитель"]:::data
    end

    nginx -->|"прокси /api"| auth
    auth --> org
    payments --> transactions
    payments --> directory
    approval --> transactions
    approval --> decisions
    calendar -->|"читает"| transactions
    calendar -->|"читает"| directory
    registry --> registers
    registry --> transactions
    history --> audit
  end

  user -->|"работа в браузере"| ui
  nginx -->|"отдаёт статику"| ui
  apiClient -->|"HTTP /api по умолчанию"| nginx
  routes -->|"экспорт CSV"| user

  classDef actor fill:#7033b7,stroke:#d6a8ff,color:#ffffff,stroke-width:2px
  classDef frontend fill:#0d5369,stroke:#34d9f4,color:#ffffff,stroke-width:2px
  classDef infra fill:#68501a,stroke:#ffd45e,color:#ffffff,stroke-width:2px
  classDef security fill:#773256,stroke:#ff85bf,color:#ffffff,stroke-width:2px
  classDef backend fill:#343c85,stroke:#899cff,color:#ffffff,stroke-width:2px
  classDef data fill:#145c4d,stroke:#51edb3,color:#ffffff,stroke-width:2px
```

Этот блок и [architecture.mmd](architecture.mmd) содержат одну и ту же диаграмму: при изменениях синхронизируйте оба источника. Файл `.mmd` сохраняется для Pele.

## Открыть

1. Откройте [index.html](index.html) в браузере.
2. Нажмите «Открыть диаграмму» и выберите [architecture.mmd](architecture.mmd) из этой папки.
3. Для загрузки библиотеки Pele с jsDelivr нужен интернет. Широкую диаграмму можно прокручивать горизонтально.

Исходник можно также скопировать в [Pele Playground](https://pele.run/playground): Pele использует синтаксис Mermaid, а не собственный файловый формат. Тёмный фон задаётся страницей просмотра; в Playground он зависит от выбранной темы. Цвета блоков заданы в исходнике.

## Границы и основные потоки

- На схеме показан локальный Docker Compose, а не подтверждённая инфраструктура production: он включает `APP_DEBUG=true`, debug-меню, миграции и seed при запуске. Production-развёртывание здесь не определено. Vite dev server отдельно проксирует `/api` на локальный backend; адрес API можно изменить через `VITE_API_BASE_URL`.
- Login выдаёт токен Sanctum; клиент хранит его в localStorage и отправляет как Bearer. Защищённые маршруты используют проверку ролей, контроллеры ограничивают данные по `company_id`. Debug API доступен только при `app.debug`; флаг debug-меню клиента сам по себе серверной защитой не является.
- Черновик заявки (`draft`) отправляется на согласование (`on_approval`), затем получает решение `approved` или `rejected`. Согласованную заявку можно перенести по дате. В интерфейсе `on_approval` и `in_registry` отображаются как `approval` и `in-register`.
- Календарь рассчитывает остатки и кассовые разрывы в целых копейках. При создании реестра выбираются все согласованные заявки счёта на дату и проверяется прогноз остатка; отбора по приоритету нет. Экспорт выдаёт CSV; demo-оплата меняет статусы в БД, но не отправляет деньги в банк.
- `payment_history` хранит события заявки, исполнителя и снимки до/после, в том числе после удаления черновика. Решения согласования отдельно хранятся в `approvals`. Это не журнал всех действий приложения.

## Основания

- [Docker Compose](../../docker-compose.yml) и [конфигурация Nginx](../../frontend/nginx.conf) — сервисы и проксирование.
- [Экраны приложения](../../frontend/src/App.tsx), [состояние клиента](../../frontend/src/usePaymentCalendar.ts) и [API-клиент](../../frontend/src/apiFacade.ts).
- [Маршруты API](../../backend/routes/api.php), [авторизация](../../backend/app/Http/Controllers/AuthController.php), [заявки и история](../../backend/app/Http/Controllers/PaymentController.php), [контроллер календаря](../../backend/app/Http/Controllers/CalendarController.php) и [контроллер реестра](../../backend/app/Http/Controllers/RegistryController.php).
- [PaymentWorkflow](../../backend/app/Actions/PaymentWorkflow.php), [RegistryWorkflow](../../backend/app/Actions/RegistryWorkflow.php), [BalanceForecast](../../backend/app/Actions/BalanceForecast.php) и [PaymentHistory](../../backend/app/Actions/PaymentHistory.php).
- [Vite config](../../frontend/vite.config.ts), [HTTP adapter](../../frontend/src/httpAdapter.ts) и [backend entrypoint](../../backend/docker-entrypoint.sh).
- [Модель платежа](../../backend/app/Models/Payment.php) и [модель реестра](../../backend/app/Models/Registry.php).
- [README проекта](../../README.md) — назначение демонстрационной оплаты.

Обновляйте диаграмму при изменении структуры проекта. Связи объединяют однотипные обращения для читаемости и не являются полной моделью отношений таблиц.
