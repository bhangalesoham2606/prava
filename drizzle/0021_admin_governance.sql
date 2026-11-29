-- Administrative governance: account state, business lifecycle fields, and the
-- explicitly recorded professional verification of a Chartered Accountant.

ALTER TABLE `users`
  ADD COLUMN `accountStatus` enum('active','suspended') NOT NULL DEFAULT 'active';
--> statement-breakpoint
CREATE INDEX `users_email_idx` ON `users` (`email`);
--> statement-breakpoint

ALTER TABLE `businesses`
  ADD COLUMN `pan` varchar(16);
--> statement-breakpoint
ALTER TABLE `businesses`
  ADD COLUMN `status` enum('active','suspended','deactivated') NOT NULL DEFAULT 'active';
--> statement-breakpoint
CREATE INDEX `businesses_gstin_idx` ON `businesses` (`gstin`);
--> statement-breakpoint

ALTER TABLE `caProfiles`
  ADD COLUMN `verifiedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `caProfiles`
  ADD COLUMN `verifiedByUserId` int NULL;
--> statement-breakpoint
ALTER TABLE `caProfiles`
  ADD COLUMN `verificationNote` varchar(500);
--> statement-breakpoint
ALTER TABLE `caProfiles`
  ADD CONSTRAINT `ca_profiles_verified_by_fk`
  FOREIGN KEY (`verifiedByUserId`) REFERENCES `users` (`id`);
--> statement-breakpoint

-- Profiles that were granted by an administrator before verification was
-- recorded are treated as historically verified. New profiles start pending
-- until an administrator records the manual check.
UPDATE `caProfiles`
SET `verifiedAt` = `createdAt`,
    `verificationNote` = 'Verification recorded during the governance migration for an administrator-granted profile.'
WHERE `verifiedAt` IS NULL;
