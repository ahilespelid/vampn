# Новая веб-админка vampn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** перенести утверждённый макет в `/admin` и сделать на сервере коды доступа и настройки подключения.

**Architecture:** Filament остаётся. Новые правила живут в `app/Services`, страницы их только вызывают. Старые страницы сохраняют адреса, меню собирает их вкладками.

**Tech Stack:** PHP 8, Laravel, Filament 5, Livewire, MySQL. Новых пакетов нет.

**Spec:** `docs/superpowers/specs/2026-12-26-admin-redesign-design.md`

## Global Constraints
- Настройки по умолчанию повторяют нынешнее поведение.
- Адреса страниц и ответы API приложений не меняются, только добавляются.
- Код доступа: `VAMP-XXXX-XXXX`, один раз, срок `null|1|3|12` месяцев, не больше 10 неверных попыток в час.
- Не коммитить и не выкладывать без просьбы владельца.

## Review Focus
- Один код вводят двое одновременно: доступ получает только один.
- Бесплатный доступ человеку, который ждал оплаты: ключ действительно включается.
- Чек «после проверки» отклонён: прежний оплаченный срок человека не теряется.
- У почты несколько ключей: в «Людях» одна строка, поиск находит по любому ключу.
- vampn не ответил: страницы открываются, показана ошибка, а не «готово».

---

### Task 1: Настройки и коды доступа
**Files:** Create `database/migrations/2026_12_26_200000_vampn_access_codes.php`, `app/Support/Settings.php`, `app/Services/AccessCodes.php`, `app/Http/Controllers/Api/CodesController.php`, `tests/Feature/AccessCodeTest.php`. Modify `routes/api.php`, `app/Services/Subscriptions.php`.

**Produces:** `Settings::get(string): string`, `Settings::set(string, string): void` (`self_signup` 1, `receipt` now|check, `key_limit` 3, `new_key_cell` 0);
`AccessCodes::issue(?string $note, ?int $months, string $by): object`, `cancel(int $id): void`, `redeem(string $code, string $email): array`;
`Subscriptions::open(string $email, ?int $months, CarbonImmutable $now, string $note): list<string>`; `POST /v1/codes/redeem {code}`.

- [ ] Тесты: код открывает бесплатный доступ и включает ключ; код на срок; второй ввод 409; отменённый 404; 11-я неверная попытка 429; суперадмину и бесплатному 409.
- [ ] Реализация, тесты зелёные.

### Task 2: Настройки действуют
**Files:** Modify `AuthController`, `OrdersController::receipt`, `Services/Orders.php`, `KeysController::create`, `KeyPool`. Test `tests/Feature/ConnectSettingsTest.php`.

- [ ] Тесты: закрытая регистрация не заводит новую почту и не выдаёт это в ответе; `receipt=check` оставляет `pending` до `verify`, срок с дня проверки; отказ не трогает прежний срок; лимит ключей и сервер применяются.
- [ ] Реализация, прежние `SubscriptionTest` и `KeysSharingTest` зелёные.

### Task 3: Меню, вкладки, стиль
**Files:** Create `app/Filament/Support/Tabs.php`, `resources/views/filament/tabs.blade.php`, шрифты в `public/vampn/fonts`. Modify `AdminPanelProvider`, `vampn-theme.blade.php`, свойства меню у страниц и ресурсов. Test `AdminPanelTest`.

- [ ] Тест: в меню ровно шесть пунктов, на `/admin/hosting` видны вкладки Серверов, сцены города нет нигде, кроме входа.
- [ ] Реализация.

### Task 4: Люди и карточка
**Files:** Create `app/Filament/Support/People.php`, `app/Filament/Pages/PeoplePage.php`, `resources/views/filament/moon.blade.php`. Modify `UserResource`, `ViewUser`. Test `tests/Feature/AdminPeoplePageTest.php`.

**Produces:** `People::query(): Builder` (один `users` на почту), `People::state(User): string`, `People::moon(User, int): HtmlString`.

- [ ] Тесты: два ключа - одна строка; поиск по второму ключу; фильтры; в карточке действия с каждым ключом.
- [ ] Реализация.

### Task 5: Подключение и ключи
**Files:** Create `app/Filament/Pages/ConnectPage.php`, `app/Filament/Support/IssueAccess.php`, `resources/views/filament/connect.blade.php`. Test `tests/Feature/AdminConnectTest.php`.

**Produces:** `IssueAccess::action(): Action` (`issue`), используется в Обзоре, Подключении и Людях.

- [ ] Тесты: выпуск на почту бесплатно и на срок; выпуск кодом; отмена кода; сохранение настроек; ошибка vampn не показывает успех.
- [ ] Реализация.

### Task 6: Обзор, Оплаты, Серверы, Журнал
**Files:** Modify `Dashboard`, `OrderResource`, `ListOrders`. Create `app/Filament/Widgets/Attention.php`, `Money.php`. Test `AdminPanelTest`.

- [ ] Тесты: чек и кончающийся срок видны в «Требует внимания»; сумма месяца без отклонённых.
- [ ] Реализация, полный прогон, проверка экранов на 1440 и 375 точках.
