-- AlterTable
ALTER TABLE `orders` ADD COLUMN `paidAt` DATETIME(3) NULL,
    ADD COLUMN `paymentStatus` ENUM('unpaid', 'paid') NOT NULL DEFAULT 'unpaid';

-- CreateTable
CREATE TABLE `payments` (
    `id` CHAR(36) NOT NULL,
    `orderId` CHAR(36) NOT NULL,
    `reference` VARCHAR(64) NOT NULL,
    `amount` BIGINT UNSIGNED NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'NGN',
    `mode` VARCHAR(4) NOT NULL,
    `status` ENUM('initializing', 'pending', 'failed', 'abandoned', 'review_required', 'succeeded') NOT NULL DEFAULT 'initializing',
    `authorizationUrl` VARCHAR(2048) NULL,
    `transactionId` VARCHAR(20) NULL,
    `initToken` CHAR(36) NULL,
    `initLeaseUntil` DATETIME(3) NULL,
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `payments_orderId_key`(`orderId`),
    UNIQUE INDEX `payments_reference_key`(`reference`),
    UNIQUE INDEX `payments_transactionId_key`(`transactionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE `payments`
  ADD CONSTRAINT `payments_amount_safe` CHECK (`amount` BETWEEN 1 AND 9007199254740991),
  ADD CONSTRAINT `payments_currency_ngn` CHECK (`currency` = 'NGN'),
  ADD CONSTRAINT `payments_mode_valid` CHECK (`mode` IN ('test', 'live'));
