-- Hand-written, and the table name's case matters: see
-- 20261126090000_activity_log and docs/architecture.md.

-- CreateTable
CREATE TABLE `PriceBreak` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `minQty` INTEGER NOT NULL,
    `percentOff` INTEGER NOT NULL,

    UNIQUE INDEX `PriceBreak_productId_minQty_key`(`productId`, `minQty`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PriceBreak` ADD CONSTRAINT `PriceBreak_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
