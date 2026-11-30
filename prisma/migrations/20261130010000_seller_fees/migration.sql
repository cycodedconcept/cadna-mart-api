-- AlterTable
ALTER TABLE `orders` ADD COLUMN `serviceProtectionFee` BIGINT UNSIGNED NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `order_items` ADD COLUMN `commission` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN `sellerAmount` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN `sellerId` CHAR(36) NULL;

-- AlterTable
ALTER TABLE `sellers` ADD COLUMN `commissionBps` INTEGER UNSIGNED NOT NULL DEFAULT 1000,
    ADD COLUMN `pricingMode` VARCHAR(10) NOT NULL DEFAULT 'included';


ALTER TABLE `sellers`
  ADD CONSTRAINT `sellers_commission_bounds` CHECK (`commissionBps` <= 10000),
  ADD CONSTRAINT `sellers_pricing_mode` CHECK (`pricingMode` IN ('markup', 'included'));
ALTER TABLE `orders`
  ADD CONSTRAINT `orders_protection_fee_safe` CHECK (`serviceProtectionFee` <= 9007199254740991);
ALTER TABLE `order_items`
  ADD CONSTRAINT `order_items_seller_amount_safe` CHECK (`sellerAmount` <= 9007199254740991),
  ADD CONSTRAINT `order_items_commission_safe` CHECK (`commission` <= 9007199254740991);
