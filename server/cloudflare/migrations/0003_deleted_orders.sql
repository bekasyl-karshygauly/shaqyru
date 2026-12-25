-- Заявки, которые удалили сами клиенты. Организатор видит запись в кабинете, пока
-- не уберёт её; через 30 дней её удаляет расписание. Телефона и почты здесь нет:
-- клиент удалил их вместе с приглашением, и это обещано на странице /privacy.
CREATE TABLE shq_deleted_orders (
  id TEXT PRIMARY KEY,
  names TEXT NOT NULL, client TEXT NOT NULL,
  status TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, price INTEGER,
  submitted_at TEXT, deleted_at TEXT NOT NULL
);
CREATE INDEX shq_deleted_orders_deleted_at ON shq_deleted_orders(deleted_at);
