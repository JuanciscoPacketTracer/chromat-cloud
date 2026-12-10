-- Panel de monitoreo: índices para series/KPIs y tombstones de borrado operativo.
--
-- ADR-0011: el operador puede eliminar capturas basura. El borrado es físico,
-- pero conserva identidad, hash de imagen, motivo y responsable en
-- monitoring_event_deletions para que la ingesta siga siendo idempotente y la
-- operación quede auditada.

CREATE INDEX idx_events_source_occurred
  ON monitoring_events (source_id, occurred_at);

CREATE INDEX idx_events_source_status
  ON monitoring_events (source_id, status, occurred_at);

CREATE INDEX idx_alerts_source_created
  ON monitoring_alerts (source_id, created_at);

CREATE TABLE IF NOT EXISTS monitoring_event_deletions (
  source_id CHAR(36) NOT NULL,
  event_id CHAR(36) NOT NULL,
  occurred_at DATETIME(3) NULL,
  image_sha256 CHAR(64) NULL,
  reason VARCHAR(200) NULL,
  deleted_by CHAR(36) NULL,
  deleted_at DATETIME(3) NOT NULL,
  PRIMARY KEY (source_id, event_id),
  INDEX idx_event_deletions_deleted (deleted_at),
  CONSTRAINT fk_event_deletions_source
    FOREIGN KEY (source_id) REFERENCES monitoring_sources (source_id)
) ENGINE=InnoDB;

INSERT IGNORE INTO schema_migrations (version)
VALUES ("017_event_deletion_analytics");
