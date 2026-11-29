-- Administrative governance: account state, business lifecycle fields, and the
-- explicitly recorded professional verification of a Chartered Accountant.
--
-- MySQL DDL is not transactional, so a release can stop halfway through this
-- file and leave the schema partially migrated with nothing recorded in
-- __drizzle_migrations. Every statement is therefore guarded against
-- information_schema and is safe to re-run: recovery adds only what is still
-- missing instead of aborting on a duplicate column, index or constraint.

-- Captured before the column exists. The backfill must only ever touch profiles
-- that predate governance: a profile created afterwards legitimately starts
-- unverified until an administrator records the manual check, so a re-run must
-- never silently mark it verified.
SET @governance_backfill_pending := (
  SELECT COUNT(*) = 0
    FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'caProfiles'
     AND COLUMN_NAME = 'verifiedAt'
);
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'accountStatus') = 0,
  'ALTER TABLE `users` ADD COLUMN `accountStatus` enum(''active'',''suspended'') NOT NULL DEFAULT ''active''',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
       AND (INDEX_NAME = 'users_email_idx'
            OR (COLUMN_NAME = 'email' AND SEQ_IN_INDEX = 1))) = 0,
  'CREATE INDEX `users_email_idx` ON `users` (`email`)',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'businesses' AND COLUMN_NAME = 'pan') = 0,
  'ALTER TABLE `businesses` ADD COLUMN `pan` varchar(16)',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'businesses' AND COLUMN_NAME = 'status') = 0,
  'ALTER TABLE `businesses` ADD COLUMN `status` enum(''active'',''suspended'',''deactivated'') NOT NULL DEFAULT ''active''',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'businesses'
       AND (INDEX_NAME = 'businesses_gstin_idx'
            OR (COLUMN_NAME = 'gstin' AND SEQ_IN_INDEX = 1))) = 0,
  'CREATE INDEX `businesses_gstin_idx` ON `businesses` (`gstin`)',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'caProfiles' AND COLUMN_NAME = 'verifiedAt') = 0,
  'ALTER TABLE `caProfiles` ADD COLUMN `verifiedAt` timestamp NULL',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'caProfiles' AND COLUMN_NAME = 'verifiedByUserId') = 0,
  'ALTER TABLE `caProfiles` ADD COLUMN `verifiedByUserId` int NULL',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'caProfiles' AND COLUMN_NAME = 'verificationNote') = 0,
  'ALTER TABLE `caProfiles` ADD COLUMN `verificationNote` varchar(500)',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE()
       AND TABLE_NAME = 'caProfiles'
       AND CONSTRAINT_NAME = 'ca_profiles_verified_by_fk'
       AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `caProfiles` ADD CONSTRAINT `ca_profiles_verified_by_fk` FOREIGN KEY (`verifiedByUserId`) REFERENCES `users` (`id`)',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
-- Profiles that were granted by an administrator before verification was
-- recorded are treated as historically verified. Runs only on the pass that
-- introduced the column, so later pending profiles are never auto-verified.
SET @ddl := IF(
  @governance_backfill_pending = 1,
  'UPDATE `caProfiles` SET `verifiedAt` = `createdAt`, `verificationNote` = ''Verification recorded during the governance migration for an administrator-granted profile.'' WHERE `verifiedAt` IS NULL',
  'SELECT 1'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
