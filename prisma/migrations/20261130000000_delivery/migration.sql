-- AlterTable
ALTER TABLE `products` ADD COLUMN `sellerId` CHAR(36) NULL;

-- AlterTable
ALTER TABLE `orders` ADD COLUMN `deliveryFee` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN `deliveryRequestId` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `sellers` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(80) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `pickupAddress` VARCHAR(500) NOT NULL,
    `city` VARCHAR(120) NOT NULL,
    `state` VARCHAR(120) NOT NULL,
    `instructions` TEXT NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `sellers_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_pricing` (
    `id` VARCHAR(20) NOT NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `rules` JSON NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_requests` (
    `id` CHAR(36) NOT NULL,
    `customerId` CHAR(36) NOT NULL,
    `items` JSON NOT NULL,
    `destination` JSON NOT NULL,
    `quote` JSON NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `expiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `delivery_requests_customerId_createdAt_idx`(`customerId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shipments` (
    `id` CHAR(36) NOT NULL,
    `orderId` CHAR(36) NOT NULL,
    `sellerId` CHAR(36) NOT NULL,
    `snapshot` JSON NOT NULL,
    `status` ENUM('pending', 'shipped', 'delivered') NOT NULL DEFAULT 'pending',
    `carrier` VARCHAR(120) NULL,
    `trackingReference` VARCHAR(120) NULL,
    `shippedAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `updatedBy` CHAR(36) NULL,

    UNIQUE INDEX `shipments_orderId_sellerId_key`(`orderId`, `sellerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `orders_deliveryRequestId_key` ON `orders`(`deliveryRequestId`);

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_sellerId_fkey` FOREIGN KEY (`sellerId`) REFERENCES `sellers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_deliveryRequestId_fkey` FOREIGN KEY (`deliveryRequestId`) REFERENCES `delivery_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_requests` ADD CONSTRAINT `delivery_requests_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE `orders` ADD CONSTRAINT `orders_delivery_fee_safe` CHECK (`deliveryFee` <= 9007199254740991);
