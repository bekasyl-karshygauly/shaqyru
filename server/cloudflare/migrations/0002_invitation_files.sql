-- Фото и музыка каждого приглашения, в том числе заменённые позже. Когда
-- приглашение удаляют, inv становится NULL: по этим строкам removeOrphans()
-- в media.js удаляет файлы из KV и повторяет попытку, если хранилище не ответило.
CREATE TABLE shq_invitation_files (
  inv TEXT REFERENCES shq_invitations(id) ON DELETE SET NULL,
  file TEXT NOT NULL,
  UNIQUE (inv,file)
);
CREATE INDEX shq_invitation_files_file ON shq_invitation_files(file);

-- Адреса файлов встречаются и в согласованном варианте внутри заявки, поэтому
-- просматриваются все строки приглашения.
CREATE TRIGGER shq_list_files_insert AFTER INSERT ON shq_invitations
BEGIN
  INSERT OR IGNORE INTO shq_invitation_files(inv,file)
  SELECT NEW.id,substr(atom,10) FROM json_tree(NEW.data) WHERE type='text' AND atom GLOB '/uploads/*';
END;
CREATE TRIGGER shq_list_files_update AFTER UPDATE OF data ON shq_invitations
BEGIN
  INSERT OR IGNORE INTO shq_invitation_files(inv,file)
  SELECT NEW.id,substr(atom,10) FROM json_tree(NEW.data) WHERE type='text' AND atom GLOB '/uploads/*';
END;

-- Приглашения, созданные до этой миграции.
INSERT OR IGNORE INTO shq_invitation_files(inv,file)
SELECT i.id,substr(f.atom,10) FROM shq_invitations i,json_tree(i.data) f WHERE f.type='text' AND f.atom GLOB '/uploads/*';
