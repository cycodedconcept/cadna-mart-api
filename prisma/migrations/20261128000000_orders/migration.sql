-- CreateTable
CREATE TABLE `orders` (
    `id` CHAR(36) NOT NULL,
    `customerId` CHAR(36) NOT NULL,
    `reference` VARCHAR(42) NOT NULL,
    `idempotencyKey` CHAR(36) NOT NULL,
    `requestHash` CHAR(64) NOT NULL,
    `status` ENUM('pending', 'processing', 'shipped', 'delivered', 'cancelled') NOT NULL DEFAULT 'pending',
    `fullName` VARCHAR(120) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `phone` VARCHAR(32) NOT NULL,
    `address` VARCHAR(500) NOT NULL,
    `city` VARCHAR(120) NOT NULL,
    `state` VARCHAR(120) NOT NULL,
    `instructions` VARCHAR(1000) NOT NULL,
    `subtotal` BIGINT UNSIGNED NOT NULL,
    `total` BIGINT UNSIGNED NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `orders_reference_key`(`reference`),
    INDEX `orders_customerId_createdAt_id_idx`(`customerId`, `createdAt`, `id`),
    UNIQUE INDEX `orders_customerId_idempotencyKey_key`(`customerId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_items` (
    `orderId` CHAR(36) NOT NULL,
    `position` INTEGER UNSIGNED NOT NULL,
    `productId` CHAR(36) NOT NULL,
    `variantId` VARCHAR(32) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `image` VARCHAR(2048) NULL,
    `quantity` INTEGER UNSIGNED NOT NULL,
    `unitPrice` BIGINT UNSIGNED NOT NULL,
    `total` BIGINT UNSIGNED NOT NULL,

    UNIQUE INDEX `order_items_orderId_productId_key`(`orderId`, `productId`),
    PRIMARY KEY (`orderId`, `position`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- Enforce accounting bounds independently of application validation.
ALTER TABLE `orders`
  ADD CONSTRAINT `orders_subtotal_safe` CHECK (`subtotal` <= 9007199254740991),
  ADD CONSTRAINT `orders_total_safe` CHECK (`total` <= 9007199254740991);
ALTER TABLE `order_items`
  ADD CONSTRAINT `order_items_price_safe` CHECK (`unitPrice` <= 9007199254740991),
  ADD CONSTRAINT `order_items_total_safe` CHECK (`total` <= 9007199254740991),
  ADD CONSTRAINT `order_items_quantity_range` CHECK (`quantity` BETWEEN 1 AND 999),
  ADD CONSTRAINT `order_items_total_exact` CHECK (`total` = `unitPrice` * `quantity`);
