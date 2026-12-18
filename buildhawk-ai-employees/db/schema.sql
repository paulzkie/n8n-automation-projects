-- BuildHawk AI Employee demo: schema
-- Mock Wunderbuild (wb_*) and Xero (xero_*) tables stand in for the real APIs.

DROP DATABASE IF EXISTS buildhawk_demo;
CREATE DATABASE buildhawk_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE buildhawk_demo;

CREATE TABLE clients (
  id INT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  owner_email VARCHAR(160) NOT NULL,
  -- Name (prefix) of this client's own Xero organisation; NULL = no Xero connection.
  xero_org_name VARCHAR(120) NULL
);

CREATE TABLE jobs (
  id INT PRIMARY KEY,
  client_id INT NOT NULL,
  job_no VARCHAR(20) NOT NULL,
  name VARCHAR(160) NOT NULL,
  contract_value DECIMAL(12,2) NOT NULL,
  site_manager_email VARCHAR(160) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  UNIQUE KEY (client_id, job_no),
  FOREIGN KEY (client_id) REFERENCES clients(id)
);

CREATE TABLE budget_lines (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  job_id INT NOT NULL,
  cost_code VARCHAR(10) NOT NULL,
  description VARCHAR(120) NOT NULL,
  budget_amount DECIMAL(12,2) NOT NULL,
  UNIQUE KEY (job_id, cost_code),
  FOREIGN KEY (job_id) REFERENCES jobs(id)
);

-- ---------- Mock Wunderbuild ----------
CREATE TABLE wb_purchase_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  job_id INT NOT NULL,
  po_no VARCHAR(20) NOT NULL,
  supplier VARCHAR(120) NOT NULL,
  cost_code VARCHAR(10) NOT NULL,
  description VARCHAR(255) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status ENUM('draft','issued','cancelled') NOT NULL DEFAULT 'draft',
  approval_ref VARCHAR(20) NULL,
  last_changed_by VARCHAR(60) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE wb_variations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  job_id INT NOT NULL,
  var_no VARCHAR(20) NOT NULL,
  description VARCHAR(255) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status ENUM('draft','sent_to_client','client_approved','declined') NOT NULL DEFAULT 'draft',
  approval_ref VARCHAR(20) NULL,
  last_changed_by VARCHAR(60) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE wb_progress_claims (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  job_id INT NOT NULL,
  claim_no VARCHAR(20) NOT NULL,
  stage VARCHAR(60) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status ENUM('draft','submitted','paid') NOT NULL DEFAULT 'draft',
  approval_ref VARCHAR(20) NULL,
  last_changed_by VARCHAR(60) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------- Mock Xero (read only for every bot) ----------
CREATE TABLE xero_bills (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  job_id INT NOT NULL,
  cost_code VARCHAR(10) NOT NULL,
  supplier VARCHAR(120) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  bill_date DATE NOT NULL
);

CREATE TABLE xero_bank_transactions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  account_name VARCHAR(80) NOT NULL,
  description VARCHAR(160) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  txn_date DATE NOT NULL
);

-- ---------- Bot platform ----------
CREATE TABLE sops (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  bot VARCHAR(30) NOT NULL,
  code VARCHAR(20) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL
);

CREATE TABLE tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ref VARCHAR(20) NOT NULL UNIQUE,
  client_id INT NOT NULL,
  job_id INT NULL,
  from_bot VARCHAR(30) NOT NULL,
  to_bot VARCHAR(30) NOT NULL,
  type VARCHAR(40) NOT NULL,
  summary VARCHAR(255) NOT NULL,
  payload JSON NULL,
  status ENUM('open','waiting_approval','done','rejected') NOT NULL DEFAULT 'open',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE approvals (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ref VARCHAR(20) NOT NULL UNIQUE,
  client_id INT NOT NULL,
  job_id INT NOT NULL,
  task_ref VARCHAR(20) NULL,
  proposed_by VARCHAR(30) NOT NULL,
  action_type ENUM('create_po','create_variation','create_claim') NOT NULL,
  target_system VARCHAR(30) NOT NULL DEFAULT 'wunderbuild',
  payload JSON NOT NULL,
  summary VARCHAR(255) NOT NULL,
  flags VARCHAR(255) NOT NULL DEFAULT '',
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  decided_by VARCHAR(80) NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE email_drafts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  from_bot VARCHAR(30) NOT NULL,
  to_addr VARCHAR(160) NOT NULL,
  subject VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  status ENUM('draft') NOT NULL DEFAULT 'draft',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE audit_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  ts DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  client_id INT NULL,
  actor_bot VARCHAR(30) NOT NULL,
  db_user VARCHAR(60) NULL,
  event VARCHAR(40) NOT NULL,
  target VARCHAR(80) NULL,
  detail TEXT NULL,
  approval_ref VARCHAR(20) NULL,
  approved_by VARCHAR(80) NULL
);

DELIMITER //

-- The database records which login made each change; a bot cannot claim to be another bot.
CREATE TRIGGER audit_stamp BEFORE INSERT ON audit_log FOR EACH ROW
  SET NEW.db_user = SUBSTRING_INDEX(USER(), '@', 1)//

-- The change log is append-only.
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log is append-only'//
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log is append-only'//

CREATE TRIGGER po_stamp_ins BEFORE INSERT ON wb_purchase_orders FOR EACH ROW
  SET NEW.last_changed_by = SUBSTRING_INDEX(USER(), '@', 1)//
CREATE TRIGGER po_stamp_upd BEFORE UPDATE ON wb_purchase_orders FOR EACH ROW
  SET NEW.last_changed_by = SUBSTRING_INDEX(USER(), '@', 1)//
CREATE TRIGGER var_stamp_ins BEFORE INSERT ON wb_variations FOR EACH ROW
  SET NEW.last_changed_by = SUBSTRING_INDEX(USER(), '@', 1)//
CREATE TRIGGER var_stamp_upd BEFORE UPDATE ON wb_variations FOR EACH ROW
  SET NEW.last_changed_by = SUBSTRING_INDEX(USER(), '@', 1)//
CREATE TRIGGER claim_stamp_ins BEFORE INSERT ON wb_progress_claims FOR EACH ROW
  SET NEW.last_changed_by = SUBSTRING_INDEX(USER(), '@', 1)//
CREATE TRIGGER claim_stamp_upd BEFORE UPDATE ON wb_progress_claims FOR EACH ROW
  SET NEW.last_changed_by = SUBSTRING_INDEX(USER(), '@', 1)//

DELIMITER ;
