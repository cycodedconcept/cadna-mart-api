CREATE TABLE `operator_audit` (
 `id` CHAR(36) NOT NULL, `operationId` CHAR(36) NOT NULL,
 `sellerId` CHAR(36) NOT NULL, `action` VARCHAR(40) NOT NULL,
 `approvalReference` VARCHAR(160) NOT NULL, `operatorReference` VARCHAR(160) NOT NULL,
 `reason` VARCHAR(160) NOT NULL, `buildId` CHAR(40) NOT NULL, `inputHash` CHAR(64) NOT NULL,
 `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (`id`), UNIQUE INDEX `operator_audit_operationId_key` (`operationId`),
 INDEX `operator_audit_sellerId_createdAt_id_idx` (`sellerId`,`createdAt`,`id`),
 CONSTRAINT `operator_audit_sellerId_fkey` FOREIGN KEY (`sellerId`) REFERENCES `sellers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
