ALTER TABLE `payments` MODIFY `status` ENUM('initializing','pending','failed','abandoned','review_required','succeeded','refunded') NOT NULL DEFAULT 'initializing';
CREATE TABLE `refunds` (
 `id` CHAR(36) NOT NULL, `paymentId` CHAR(36) NOT NULL,
 `reference` VARCHAR(64) NOT NULL, `idempotencyKey` CHAR(36) NOT NULL,
 `amount` BIGINT UNSIGNED NOT NULL, `reason` VARCHAR(500) NOT NULL,
 `status` ENUM('submitting','unknown','pending','processing','needs_attention','failed','processed') NOT NULL DEFAULT 'submitting',
 `providerId` VARCHAR(20) NULL, `leaseUntil` DATETIME(3) NULL, `checkedAt` DATETIME(3) NULL,
 `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
 PRIMARY KEY (`id`), UNIQUE INDEX `refunds_paymentId_key` (`paymentId`),
 UNIQUE INDEX `refunds_reference_key` (`reference`), UNIQUE INDEX `refunds_providerId_key` (`providerId`),
 INDEX `refunds_status_checkedAt_idx` (`status`,`checkedAt`),
 CONSTRAINT `refunds_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT `refunds_amount_check` CHECK (`amount` > 0 AND `amount` <= 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `payment_audit` (
 `id` CHAR(36) NOT NULL, `paymentId` CHAR(36) NOT NULL, `actorId` CHAR(36) NULL,
 `action` VARCHAR(40) NOT NULL, `note` VARCHAR(500) NOT NULL,
 `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (`id`), INDEX `payment_audit_paymentId_createdAt_id_idx` (`paymentId`,`createdAt`,`id`),
 CONSTRAINT `payment_audit_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
