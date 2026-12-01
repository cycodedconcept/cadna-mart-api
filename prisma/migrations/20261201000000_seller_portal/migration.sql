-- AlterTable
ALTER TABLE `users` ADD COLUMN `sellerId` CHAR(36) NULL,
    MODIFY `role` ENUM('SELLER', 'CUSTOMER', 'SUPER_ADMIN', 'OPERATIONS_LEAD', 'CUSTOMER_CARE') NOT NULL DEFAULT 'CUSTOMER';

-- AlterTable
ALTER TABLE `products` ADD COLUMN `reviewNote` VARCHAR(1000) NULL,
    ADD COLUMN `reviewStatus` ENUM('draft', 'pending', 'approved', 'rejected') NOT NULL DEFAULT 'draft',
    ADD COLUMN `reviewedAt` DATETIME(3) NULL,
    ADD COLUMN `reviewedBy` CHAR(36) NULL,
    ADD COLUMN `version` INTEGER UNSIGNED NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `product_images` ADD COLUMN `uploadId` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `seller_invitations` (
    `tokenHash` CHAR(64) NOT NULL,
    `sellerId` CHAR(36) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `fullName` VARCHAR(120) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `seller_invitations_email_key`(`email`),
    PRIMARY KEY (`tokenHash`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `seller_images` (
    `id` CHAR(36) NOT NULL,
    `sellerId` CHAR(36) NOT NULL,
    `bytes` MEDIUMBLOB NOT NULL,
    `width` INTEGER UNSIGNED NOT NULL,
    `height` INTEGER UNSIGNED NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `seller_images_sellerId_idx`(`sellerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_sellerId_fkey` FOREIGN KEY (`sellerId`) REFERENCES `sellers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_images` ADD CONSTRAINT `product_images_uploadId_fkey` FOREIGN KEY (`uploadId`) REFERENCES `seller_images`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seller_invitations` ADD CONSTRAINT `seller_invitations_sellerId_fkey` FOREIGN KEY (`sellerId`) REFERENCES `sellers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seller_images` ADD CONSTRAINT `seller_images_sellerId_fkey` FOREIGN KEY (`sellerId`) REFERENCES `sellers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Preserve visibility of previously published catalogue products.
UPDATE `products` SET `reviewStatus` = 'approved' WHERE `published` = true;
