-- Additive only. Stop old mail workers before the M12 migration sequence.
-- CreateTable
CREATE TABLE `mail_webhook_events` (
    `eventId` VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    `payloadHash` CHAR(64) NOT NULL,
    `eventType` VARCHAR(32) NOT NULL,
    `providerMessageId` CHAR(36) NOT NULL,
    `eventAt` DATETIME(3) NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `failureCode` VARCHAR(64) NULL,
    `jobId` CHAR(36) NULL,
    `reconciledAt` DATETIME(3) NULL,
    `nextCheckAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `mail_webhook_events_reconciledAt_nextCheckAt_idx`(`reconciledAt`, `nextCheckAt`),
    INDEX `mail_webhook_events_providerMessageId_idx`(`providerMessageId`),
    INDEX `mail_webhook_events_eventType_receivedAt_idx`(`eventType`, `receivedAt`),
    INDEX `mail_webhook_events_jobId_idx`(`jobId`),
    PRIMARY KEY (`eventId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `mail_delivery_evidence` (
    `jobId` CHAR(36) NOT NULL,
    `sentAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `delayedAt` DATETIME(3) NULL,
    `bouncedAt` DATETIME(3) NULL,
    `complainedAt` DATETIME(3) NULL,
    `failedAt` DATETIME(3) NULL,
    `lastEventAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`jobId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `mail_webhook_events` ADD CONSTRAINT `mail_webhook_events_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `mail_jobs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `mail_delivery_evidence` ADD CONSTRAINT `mail_delivery_evidence_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `mail_jobs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
