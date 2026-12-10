# Мониторинг и алерты

Prometheus собирает метрики каждые 15 с, Alertmanager шлёт алерты в Telegram и/или на почту (`ALERT_*` в `infra/.env`), Grafana показывает дашборд «Жедел Сату Орталығы». Все три слушают только `127.0.0.1` — смотреть через SSH-туннель (`ssh -L 3001:127.0.0.1:3001 -L 9090:127.0.0.1:9090 user@server`).

Правила: `infra/monitoring/alerts.yml`. Проверка синтаксиса: `docker run --rm -v $PWD/infra/monitoring:/m --entrypoint promtool prom/prometheus:v3.5.0 check rules /m/alerts.yml`.

## Откуда берутся метрики

| Источник | Что даёт |
|---|---|
| `api:3000/metrics` (каждая копия, внутри сети Docker; наружу Caddy его не отдаёт) | Запросы и время ответа, `jso_outbox_pending/dead`, `jso_outbox_oldest_pending_seconds`, `jso_ledger_reconciliation_ok` (1 = сошлась, 0 = нет, −1 = не запускалась), `jso_ledger_reconciliation_age_seconds`, `jso_worker_heartbeat_age_seconds`, `jso_app_info{version,mode}`; режим «до ТОО»: `jso_receipts_on_review`, `jso_receipts_overdue`, `jso_manual_payouts_todo`, `jso_manual_payouts_overdue`, `jso_bank_balance_check_age_seconds` (с последней сверки остатка по выписке; до первой сверки — с первого подтверждённого перевода; −1 — переводов ещё не было; метрики нет, если оплата не по реквизитам) |
| blackbox-exporter | Сайт, админка и `/health` открываются снаружи по HTTPS, срок сертификата |
| node-exporter | Диск, память, синхронизация часов |
| `backup` (файл метрик) | Время последней удачной полной копии, архива WAL, выгрузки на второе хранилище, копии файлов, проверки восстановления |

Метрики не содержат персональных данных (проверяется тестом `apps/api/test/ops.int.test.ts`).

## Алерты и что делать

| Алерт | Когда | Что делать |
|---|---|---|
| **SiteDown** | Сайт/админка/health не открываются снаружи 2 мин | `docker compose ps`; если caddy остановлен — `up -d caddy`; проверить DNS и сертификат (`docker compose logs caddy --tail 100`) |
| **ApiReplicaDown** | Одна копия API не отвечает 2 мин | Сайт работает на второй копии. `docker compose logs api --tail 200`, `docker compose up -d api` |
| **ApiNoReplicas** | Ни одной копии API 1 мин | Сайт лежит. Логи API; чаще всего база или Redis недоступны: `docker compose ps postgres redis` |
| **CertificateExpiresSoon** | Сертификат истекает < 14 дней | Caddy продлевает сам за 30 дней. Значит, не может: проверить порт 80 и DNS, `docker compose logs caddy` |
| **ApiErrors** | > 2% ответов 5xx за 5 мин | `docker compose logs api --since 15m | grep '"level":50'`. Если после обновления — откат ([update-rollback.md](update-rollback.md)) |
| **ApiSlow** | p95 > 1 с 10 мин | Нагрузка или медленные запросы: Grafana → «Время ответа», `docker stats` |
| **WorkerDown** | Нет heartbeat от worker > 2 мин | **Срочно**: стоят таймеры торгов, сроки сделок, SMS, возвраты. `docker compose ps worker`, `logs worker`, `up -d worker`. Во время торгов — пауза торгов в админке до восстановления (`operator-auction.md`) |
| **OutboxBacklog** | Событие ждёт отправки > 5 мин | Worker жив, но провайдер (SMS/платежи) не отвечает. Логи worker: ошибки провайдера. События повторятся сами |
| **OutboxDeadLetters** | Есть события со статусом DEAD | Событие не доставлено после всех попыток. `SELECT id, type, last_error FROM outbox_events WHERE status='DEAD'`; после исправления причины: `UPDATE outbox_events SET status='PENDING', attempts=0, next_attempt_at=now() WHERE id=...` |
| **LedgerReconciliationFailed** | Ночная сверка денег не сошлась | **Выплаты остановлены автоматически** (и новые заявки, и одобрение). Порядок разбора — [operator-money.md](operator-money.md) |
| **LedgerReconciliationMissing** | Сверка не запускалась > 26 ч | Worker не работал ночью: проверить `docker compose ps worker`. Текущее состояние сверки видно сразу в админке «Финансы»; записанная сверка пройдёт следующей ночью |
| **LedgerReconciliationNeverRan** | Свежая установка, а сверки нет уже 26 ч | Сверка запускается ночью после 03:00 по Алматы. Значит, worker не работал или сверка падает: `docker compose logs worker | grep -i reconcil` |
| **ReceiptsOverdue** | Чек на проверке дольше срока («Срок проверки чека, ч», по умолчанию 2 ч) 5 мин | Плательщик уже получил SMS о задержке. Проверяющий открывает «Чеки» → «Просрочены» и решает по выписке ([operator-payments-manual.md](operator-payments-manual.md), раздел 10). Если проверяющих нет на месте — владелец назначает другого админа |
| **ManualPayoutsOverdue** | Одобренная выплата не отправлена в срок («Срок ручной выплаты, ч», по умолчанию 24 ч) | «Выплаты» → «К отправке»: отправить из банка и отметить «Отправлено» или «Не прошло» ([operator-payments-manual.md](operator-payments-manual.md), раздел 8) |
| **BankStatementCheckStale** | Остаток по выписке не вводили больше двух суток, хотя деньги переводом уже приходили | «Финансы» → «Сверка с банком»: ввести остаток на конец дня ([operator-payments-manual.md](operator-payments-manual.md), раздел 9). Расхождение останавливает выплаты (алерт сверки и SMS владельцу) |
| **DiskAlmostFull** | < 15% места | `docker system df`; чистка старых образов `docker image prune`; копии старше `BACKUP_RETENTION_DAYS` удаляются сами |
| **ClockNotSynchronised / ClockOffset** | NTP не синхронизирован / расхождение > 0,5 с | `timedatectl status`, `systemctl restart systemd-timesyncd`. Таймер торгов зависит от точного времени |
| **MemoryLow** | < 10% памяти 10 мин | `docker stats`; уменьшить `PG_SHARED_BUFFERS` или добавить памяти |
| **BackupBaseMissing** | Полной копии базы нет > 26 ч | `docker compose logs backup --since 24h`; вручную: `docker compose exec backup backup-base.sh` |
| **WalArchiveStale** | WAL не архивировался 10 мин | Восстановление «на момент сбоя» сейчас невозможно. `docker compose logs postgres | grep archive`; место на диске |
| **OffsiteCopyStale** | Копии не уходят на второе хранилище 15 мин | Проверить `OFFSITE_S3_*`, доступ к хранилищу: `docker compose exec backup rclone lsd offsite:` |
| **FilesCopyStale** | Копия файлов не обновлялась 2 ч | `docker compose logs backup | grep files` |
| **RestoreDrillStale** | Еженедельная проверка восстановления не проходила > 8 дней | Отчёт: `docker compose exec backup cat /backups/drill/last-report.txt`; запустить вручную: `docker compose exec backup restore-drill.sh` |

Все команды `docker compose` выполняются в `infra/` с `-f docker-compose.prod.yml`.
