-- Stop all old mail workers before applying. Legacy rows are quarantined by default.
-- Existing columns/records and ciphertext are preserved. Old producers default to ambiguous/legacy.
ALTER TABLE `mail_jobs`
 ADD COLUMN `state` ENUM('pending','processing','retry_scheduled','provider_accepted','permanently_failed','ambiguous','cancelled') NOT NULL DEFAULT 'ambiguous',
 ADD COLUMN `category` VARCHAR(40) NOT NULL DEFAULT 'legacy',
 ADD COLUMN `provider` VARCHAR(16) NULL,
 ADD COLUMN `providerMessageId` VARCHAR(254) NULL,
 ADD COLUMN `requestSnapshot` TEXT NULL,
 ADD COLUMN `transportIdentity` CHAR(64) NULL,
 ADD COLUMN `validityHash` CHAR(64) NULL,
 ADD COLUMN `firstSubmittedAt` DATETIME(3) NULL,
 ADD COLUMN `submissionStartedAt` DATETIME(3) NULL,
 ADD COLUMN `leaseUntil` DATETIME(3) NULL,
 ADD COLUMN `claimId` CHAR(36) NULL,
 ADD COLUMN `failureCode` VARCHAR(64) NULL,
 ADD COLUMN `acceptedAt` DATETIME(3) NULL,
 ADD COLUMN `terminalAt` DATETIME(3) NULL,
 ADD COLUMN `uncertain` BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX `mail_jobs_state_availableAt_idx` ON `mail_jobs` (`state`,`availableAt`);
CREATE INDEX `mail_jobs_state_leaseUntil_idx` ON `mail_jobs` (`state`,`leaseUntil`);
CREATE INDEX `mail_jobs_provider_providerMessageId_idx` ON `mail_jobs` (`provider`,`providerMessageId`);
CREATE TABLE `mail_provider_controls` (
 `provider` VARCHAR(16) NOT NULL,
 `paused` BOOLEAN NOT NULL DEFAULT false,
 `failureCode` VARCHAR(64) NULL,
 `updatedAt` DATETIME(3) NOT NULL,
 PRIMARY KEY (`provider`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
