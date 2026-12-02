ALTER TABLE `orders` ADD COLUMN `paymentExpiresAt` DATETIME(3) NULL, ADD COLUMN `stockReleasedAt` DATETIME(3) NULL, ADD COLUMN `reconciledAt` DATETIME(3) NULL;
CREATE INDEX `orders_status_paymentStatus_reconciledAt_idx` ON `orders` (`status`, `paymentStatus`, `reconciledAt`);
