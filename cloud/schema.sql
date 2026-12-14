-- StamDuif Cloud : base D1 "stamduif-cloud"
CREATE TABLE IF NOT EXISTS comptes(
  id TEXT PRIMARY KEY,           -- identifiant public du compte (aléatoire)
  secret_hash TEXT NOT NULL,     -- SHA-256 de la clé secrète (la clé n'est jamais stockée)
  cree INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,-- compteur des changements (curseur de synchronisation)
  vu INTEGER                     -- dernière synchronisation
);
CREATE TABLE IF NOT EXISTS enreg(
  compte TEXT NOT NULL,
  t TEXT NOT NULL,               -- table (pigeons, couples...)
  u TEXT NOT NULL,               -- identifiant unique de la fiche
  d TEXT,                        -- contenu (JSON)
  m INTEGER NOT NULL,            -- date de modification (ms)
  s INTEGER NOT NULL DEFAULT 0,  -- 1 = supprimée
  seq INTEGER NOT NULL,
  PRIMARY KEY(compte, t, u)
);
CREATE INDEX IF NOT EXISTS ix_enreg_seq ON enreg(compte, seq);
-- codes courts pour relier un téléphone (10 minutes, usage unique ; créée aussi par le Worker si absente)
CREATE TABLE IF NOT EXISTS codes_appairage(code TEXT PRIMARY KEY, compte TEXT NOT NULL, cle TEXT NOT NULL, expire INTEGER NOT NULL);
