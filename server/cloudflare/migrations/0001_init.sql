-- Схема D1 (SQLite). Соответствует migrations/*.sql для Supabase; права и RLS
-- здесь не нужны: база доступна только Worker через привязку DB.
CREATE TABLE shq_invitations (
  id TEXT PRIMARY KEY, edit_token TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)),
  price INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0, paid_tier INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Список уже сохранённых в KV фотографий (ключ — SHA-256 содержимого).
CREATE TABLE shq_media (
  hash TEXT PRIMARY KEY, created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE shq_guests (
  code TEXT PRIMARY KEY, inv TEXT NOT NULL REFERENCES shq_invitations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, status TEXT, cnt INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated TEXT,
  details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX shq_guests_inv_created ON shq_guests(inv,created);
-- Только для чтения подтверждённых платежей прежней модели; новые не создаются.
CREATE TABLE shq_payments (
  id TEXT PRIMARY KEY, inv TEXT NOT NULL REFERENCES shq_invitations(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount > 0), tier INTEGER NOT NULL CHECK (tier BETWEEN 1 AND 4),
  provider_id TEXT UNIQUE, checkout_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','failed')),
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), confirmed_at TEXT
);
CREATE INDEX shq_payments_inv_status ON shq_payments(inv,status);
CREATE TABLE shq_invitation_slugs (
  inv TEXT PRIMARY KEY REFERENCES shq_invitations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 3 AND 70),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE shq_services (
  id TEXT PRIMARY KEY CHECK (id IN ('urgent','text','photo')),
  name_ru TEXT NOT NULL, name_kz TEXT NOT NULL,
  price INTEGER CHECK (price BETWEEN 0 AND 10000000), enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0, version TEXT NOT NULL
);
INSERT INTO shq_services(id,name_ru,name_kz,position,version) VALUES
  ('urgent','Срочное изготовление','Жедел дайындау',1,'00000000-0000-4000-8000-000000000001'),
  ('text','Помощь с текстом','Мәтінмен көмек',2,'00000000-0000-4000-8000-000000000002'),
  ('photo','Обработка фотографий','Фотосуреттерді өңдеу',3,'00000000-0000-4000-8000-000000000003');
CREATE TABLE shq_reviews (
  inv TEXT PRIMARY KEY REFERENCES shq_invitations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','hidden')),
  version TEXT NOT NULL, created_at TEXT NOT NULL, published_at TEXT
);
CREATE INDEX shq_reviews_moderation ON shq_reviews(status,created_at DESC,inv);
CREATE TABLE shq_order_notifications (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  inv TEXT NOT NULL REFERENCES shq_invitations(id) ON DELETE CASCADE,
  revision TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('telegram','whatsapp')),
  kind TEXT NOT NULL DEFAULT 'order' CHECK (kind IN ('order','rsvp')), payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','retry','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  locked_until TEXT, lease TEXT, provider_id TEXT, last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), sent_at TEXT,
  UNIQUE (inv,revision,channel)
);
CREATE INDEX shq_order_notifications_due ON shq_order_notifications(status,available_at);
CREATE TABLE shq_client_notifications (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  inv TEXT NOT NULL REFERENCES shq_invitations(id) ON DELETE CASCADE,
  revision TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel='whatsapp'),
  order_status TEXT NOT NULL, recipient TEXT NOT NULL, consented_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','retry','sent','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  locked_until TEXT, lease TEXT, provider_id TEXT, last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), sent_at TEXT,
  UNIQUE (inv,revision)
);
CREATE INDEX shq_client_notifications_due ON shq_client_notifications(status,available_at);

-- Уведомление организатору о новой или повторно отправленной заявке.
CREATE TRIGGER shq_queue_order_notifications AFTER UPDATE OF data ON shq_invitations
WHEN json_extract(NEW.data,'$._order.submittedAt') IS NOT NULL
 AND json_extract(NEW.data,'$._order.updatedAt') IS NOT json_extract(OLD.data,'$._order.updatedAt')
BEGIN
  INSERT OR IGNORE INTO shq_order_notifications(inv,revision,channel) VALUES
    (NEW.id,json_extract(NEW.data,'$._rev'),'telegram'),(NEW.id,json_extract(NEW.data,'$._rev'),'whatsapp');
END;

-- Уведомление организатору об ответе гостя, если оно включено в заявке.
CREATE TRIGGER shq_queue_guest_alerts_insert AFTER INSERT ON shq_guests
WHEN NEW.status IN ('yes','no')
BEGIN
  INSERT INTO shq_order_notifications(inv,revision,channel,kind,payload)
  SELECT NEW.inv,NEW.code||':'||coalesce(NEW.updated,NEW.created),c.value,'rsvp',
    json_object('name',NEW.name,'status',NEW.status,'cnt',NEW.cnt,'at',strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  FROM shq_invitations i, json_each('["telegram","whatsapp"]') c
  WHERE i.id=NEW.inv AND json_extract(i.data,'$._order.rsvpAlerts')=1 AND json_extract(i.data,'$._order.publishedAt') IS NOT NULL
  ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER shq_queue_guest_alerts_update AFTER UPDATE ON shq_guests
WHEN NEW.status IN ('yes','no') AND (NEW.status IS NOT OLD.status OR NEW.cnt IS NOT OLD.cnt OR NEW.note IS NOT OLD.note OR NEW.details IS NOT OLD.details)
BEGIN
  INSERT INTO shq_order_notifications(inv,revision,channel,kind,payload)
  SELECT NEW.inv,lower(hex(randomblob(16)))||NEW.code,c.value,'rsvp',
    json_object('name',NEW.name,'status',NEW.status,'cnt',NEW.cnt,'at',strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  FROM shq_invitations i, json_each('["telegram","whatsapp"]') c
  WHERE i.id=NEW.inv AND json_extract(i.data,'$._order.rsvpAlerts')=1 AND json_extract(i.data,'$._order.publishedAt') IS NOT NULL
  ON CONFLICT DO NOTHING;
END;

-- Уведомления клиенту: отменить устаревшие, затем поставить новое при действующем согласии.
CREATE TRIGGER shq_queue_client_notifications AFTER UPDATE OF data ON shq_invitations
WHEN json_extract(NEW.data,'$._order.submittedAt') IS NOT NULL AND (
     json_extract(NEW.data,'$._order.status') IS NOT json_extract(OLD.data,'$._order.status')
  OR json_extract(NEW.data,'$._order.notifications.whatsapp') IS NOT json_extract(OLD.data,'$._order.notifications.whatsapp')
  OR json_extract(NEW.data,'$._order.rejectionReason') IS NOT json_extract(OLD.data,'$._order.rejectionReason'))
BEGIN
  UPDATE shq_client_notifications SET status='skipped',last_error='STATUS_OR_CONSENT_CHANGED'
    WHERE inv=NEW.id AND status IN ('pending','retry');
  INSERT OR IGNORE INTO shq_client_notifications(inv,revision,order_status,recipient,consented_at)
  SELECT NEW.id,json_extract(NEW.data,'$._rev'),json_extract(NEW.data,'$._order.status'),
    json_extract(NEW.data,'$._order.notifications.whatsapp.phone'),json_extract(NEW.data,'$._order.notifications.whatsapp.consentedAt')
  WHERE json_extract(NEW.data,'$._order.notifications.whatsapp.enabled')=1
    AND json_extract(NEW.data,'$._order.notifications.whatsapp.consentVersion')='order-status-v1'
    AND length(json_extract(NEW.data,'$._order.notifications.whatsapp.phone')) BETWEEN 8 AND 15
    AND json_extract(NEW.data,'$._order.notifications.whatsapp.phone') NOT GLOB '*[^0-9]*'
    AND json_extract(NEW.data,'$._order.notifications.whatsapp.phone') NOT GLOB '0*'
    AND json_extract(NEW.data,'$._order.status') IN ('submitted','accepted','processing','discussion','changes','ready','rejected','published')
    AND json_extract(NEW.data,'$._rev') IS NOT NULL
    AND julianday(json_extract(NEW.data,'$._order.notifications.whatsapp.consentedAt')) IS NOT NULL;
END;
